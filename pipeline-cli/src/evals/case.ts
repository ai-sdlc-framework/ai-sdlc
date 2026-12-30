/**
 * The eval case format (RFC-0055): `evals/cases/<case-id>/` holding `task.md`, `case.yaml` and
 * an optional `fixtures/`.
 *
 * @module evals/case
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { SCHEMAS } from '@ai-sdlc/reference';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { dump, load } from 'js-yaml';

import { parseTaskFrontmatter } from '../backlog/reader.js';
import { matchesPath } from './paths.js';

export const CASE_TAGS = ['golden', 'mined', 'incident', 'quarantined'] as const;
export type CaseTag = (typeof CASE_TAGS)[number];

export interface CaseExpect {
  filesWithin?: string[];
  maxFiles?: number;
  acceptanceCriteria?: 'all';
  firstPassApproved?: boolean;
  maxIterations?: number;
  judgment?: { question: string; kind: 'yes-no' }[];
}

export interface CaseSpec {
  id: string;
  origin: { taskId?: string; verdict?: string; incident?: string };
  baseSha: string;
  paths: string[];
  tags: CaseTag[];
  budgetUsd: number;
  expect: CaseExpect;
}

export interface EvalCase extends CaseSpec {
  dir: string;
  /** The frozen task file. */
  taskMarkdown: string;
  /** `references` of the frozen task. */
  references: string[];
}

type Validator = ReturnType<InstanceType<typeof Ajv2020>['compile']>;
let validator: Validator | undefined;

/** `field: reason` for every schema violation; empty when the document is a valid case. */
export function validateCaseSpec(doc: unknown): string[] {
  validator ??= new Ajv2020({ allErrors: true, strict: false }).compile(
    SCHEMAS['eval-case.v1.schema.json']!,
  );
  if (validator(doc)) return [];
  return (validator.errors ?? []).map((e) => {
    const params = e.params as { missingProperty?: string; additionalProperty?: string };
    const leaf = params.missingProperty ?? params.additionalProperty;
    const at = e.instancePath.slice(1).split('/').filter(Boolean);
    const field = [...at, ...(leaf ? [leaf] : [])].join('.') || '(root)';
    return `${field}: ${e.message ?? 'invalid'}`;
  });
}

/** Load and validate one case directory. Throws with the offending field name. */
export function loadCase(dir: string): EvalCase {
  const name = path.basename(dir);
  const fail = (why: string): never => {
    throw new Error(`eval case ${name}: ${why}`);
  };
  const yamlPath = path.join(dir, 'case.yaml');
  const taskPath = path.join(dir, 'task.md');
  if (!existsSync(yamlPath)) fail('case.yaml is missing');
  if (!existsSync(taskPath)) fail('task.md is missing');
  let doc: unknown;
  try {
    doc = load(readFileSync(yamlPath, 'utf8'));
  } catch (err) {
    fail(`case.yaml is not valid YAML: ${(err as Error).message}`);
  }
  const errors = validateCaseSpec(doc);
  if (errors.length) fail(`invalid case.yaml: ${errors.join('; ')}`);
  const spec = doc as CaseSpec;
  if (spec.id !== name) fail(`invalid case.yaml: id: must equal the directory name '${name}'`);
  const taskMarkdown = readFileSync(taskPath, 'utf8');
  const refs = parseTaskFrontmatter(taskMarkdown)?.references;
  return {
    ...spec,
    dir,
    taskMarkdown,
    references: Array.isArray(refs) ? refs.filter((r): r is string => typeof r === 'string') : [],
  };
}

/** Every case under `casesDir`, sorted by id. A missing directory holds no cases. */
export function loadCases(casesDir: string): EvalCase[] {
  if (!existsSync(casesDir)) return [];
  return readdirSync(casesDir)
    .filter((n) => statSync(path.join(casesDir, n)).isDirectory())
    .sort()
    .map((n) => loadCase(path.join(casesDir, n)));
}

/** Cases whose `paths` match any of the changed paths. */
export function selectSubset(cases: readonly EvalCase[], changed: readonly string[]): EvalCase[] {
  return cases.filter((c) => c.paths.some((p) => changed.some((f) => matchesPath(f, p))));
}

/** A flow list, or a block list that may hold blank and comment lines between its items. */
const TAGS_RE =
  /^tags:[ \t]*(?:\[[^\]]*\][^\n]*|(?:#[^\n]*)?(?:(?:\n[ \t\r]*(?:#[^\n]*)?)*\n[ \t]*-[^\n]*)+)/m;

function holdsTags(yaml: string, tags: readonly CaseTag[]): boolean {
  try {
    return String((load(yaml) as Partial<CaseSpec>).tags) === String(tags);
  } catch {
    return false;
  }
}

/** Add the `quarantined` tag to a case's `case.yaml`, leaving the other lines as written. */
export function tagQuarantined(c: EvalCase): void {
  if (c.tags.includes('quarantined')) return;
  const file = path.join(c.dir, 'case.yaml');
  const raw = readFileSync(file, 'utf8');
  const tags: CaseTag[] = [...c.tags, 'quarantined'];
  const inPlace = raw.replace(TAGS_RE, `tags: [${tags.join(', ')}]`);
  // Any form the pattern cannot edit is rewritten whole rather than left broken.
  writeFileSync(
    file,
    holdsTags(inPlace, tags) ? inPlace : dump({ ...(load(raw) as object), tags }),
  );
  c.tags = tags;
}
