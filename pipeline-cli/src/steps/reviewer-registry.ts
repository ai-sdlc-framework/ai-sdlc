/**
 * Added reviewers a project declares in `.ai-sdlc/reviewers.yaml` (RFC-0038 section 4.1).
 *
 * The loader returns either every entry or every fault (DEC-0666): only an absent file
 * gives an empty list. With a `ref` the file and each agent definition come from that
 * git commit, never the working tree; without one they come from the checkout.
 *
 * @module steps/reviewer-registry
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, posix } from 'node:path';
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import { SCHEMAS } from '@ai-sdlc/reference';
import { load } from 'js-yaml';
import { normalizeReviewerRole } from '../attestation/reviews-ledger.js';
import { STAGED_REVIEWER_NAME } from '../attestation/staged-review.js';
import { REVIEW_FANOUT_CAP } from '../workflow/graph.js';
import { THREE_REVIEWER_SET } from './reviewer-set.js';

export const REVIEWERS_CONFIG_PATH = '.ai-sdlc/reviewers.yaml';

/** Added reviewers the fan-out cap leaves room for, advisory ones included (DEC-0665). */
export const ADDED_REVIEWER_LIMIT = REVIEW_FANOUT_CAP - THREE_REVIEWER_SET.length;

/** An added id must not start with one of these: `normalizeReviewerRole` matches by prefix. */
const RESERVED_PREFIXES: readonly string[] = [
  ...THREE_REVIEWER_SET,
  'correctness-reviewer',
  STAGED_REVIEWER_NAME,
  'review-planner',
  'review-executor',
  'review-synthesizer',
];

const UNBUILT_FIELDS: readonly string[] = ['classifierKey', 'fanOutWeight'];

export interface AddedReviewer {
  id: string;
  agentDefinition: string;
  description: string;
  gating: boolean;
  /** Text of the agent definition, read from the same source as the config. */
  definition: string;
}

export type ReviewerRegistryResult =
  { ok: true; reviewers: AddedReviewer[] } | { ok: false; errors: string[] };

export interface LoadReviewerRegistryOpts {
  /** Repository root. */
  workDir: string;
  /** Git ref to read from. Omit to read the checkout. */
  ref?: string;
}

type FileRead = { kind: 'ok'; text: string } | { kind: 'missing' } | { kind: 'fault'; why: string };
type Reader = (path: string) => FileRead;

function errorText(err: unknown): string {
  const stderr = String((err as { stderr?: unknown }).stderr ?? '').trim();
  return stderr || (err as Error).message;
}

function git(workDir: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: workDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
}

/** Reads from one commit. Walks the tree so that "absent" is never guessed from an error. */
function commitReader(workDir: string, commit: string): Reader {
  return (path) => {
    try {
      const parts = path.split('/');
      for (let i = 0; i < parts.length; i++) {
        const prefix = parts.slice(0, i + 1).join('/');
        const entry = git(workDir, ['ls-tree', '-z', '--full-tree', commit, '--', prefix]);
        if (entry === '') return { kind: 'missing' };
        const mode = entry.slice(0, entry.indexOf(' '));
        const last = i === parts.length - 1;
        if (last ? !mode.startsWith('100') : mode !== '040000') {
          return { kind: 'fault', why: `'${prefix}' is not a plain file or directory` };
        }
      }
      return { kind: 'ok', text: git(workDir, ['show', `${commit}:${path}`]) };
    } catch (err) {
      return { kind: 'fault', why: `git error: ${errorText(err)}` };
    }
  };
}

function checkoutReader(workDir: string): Reader {
  return (path) => {
    try {
      const full = join(workDir, path);
      lstatSync(full);
      // A symbolic link may leave the repository, and git would not follow it.
      if (realpathSync.native(full) !== join(realpathSync.native(workDir), path)) {
        return { kind: 'fault', why: `'${path}' is a symbolic link or differs in letter case` };
      }
      if (!lstatSync(full).isFile()) return { kind: 'fault', why: `'${path}' is not a file` };
      return { kind: 'ok', text: readFileSync(full, 'utf8') };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'missing' };
      return { kind: 'fault', why: errorText(err) };
    }
  };
}

/**
 * The normalised repository-relative path, or `null` when it leaves the repository or ends in
 * `/`: git would list a directory's children for such a path.
 */
function repositoryPath(raw: string): string | null {
  if (raw.includes('\\') || raw.includes('\0') || /^([A-Za-z]:|\/)/.test(raw)) return null;
  const path = posix.normalize(raw);
  const first = path.split('/')[0];
  if (path.endsWith('/')) return null;
  return first === '..' || first === '.' || first.toLowerCase() === '.git' ? null : path;
}

function schemaFault(error: ErrorObject): string {
  const at = error.instancePath || '/';
  if (error.keyword === 'additionalProperties') {
    const field = String(error.params.additionalProperty);
    const unbuilt = UNBUILT_FIELDS.includes(field) ? ' (it is not built)' : '';
    return `${at}: unknown field '${field}'${unbuilt}`;
  }
  return `${at}: ${error.message}`;
}

function validateSchema(document: unknown): string[] {
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(
    SCHEMAS['reviewers.schema.json'],
  );
  return validate(document) ? [] : (validate.errors ?? []).map(schemaFault);
}

export function loadReviewerRegistry(opts: LoadReviewerRegistryOpts): ReviewerRegistryResult {
  const fail = (...errors: string[]): ReviewerRegistryResult => ({ ok: false, errors });

  let read: Reader;
  if (opts.ref === undefined) {
    read = checkoutReader(opts.workDir);
  } else {
    let commit: string;
    try {
      commit = git(opts.workDir, [
        'rev-parse',
        '--verify',
        '--end-of-options',
        `${opts.ref}^{commit}`,
      ]).trim();
    } catch (err) {
      return fail(`cannot read git ref '${opts.ref}': ${errorText(err)}`);
    }
    read = commitReader(opts.workDir, commit);
  }

  const file = read(REVIEWERS_CONFIG_PATH);
  if (file.kind === 'missing') return { ok: true, reviewers: [] };
  if (file.kind === 'fault') return fail(`${REVIEWERS_CONFIG_PATH}: ${file.why}`);

  let document: unknown;
  try {
    document = load(file.text);
  } catch (err) {
    return fail(`${REVIEWERS_CONFIG_PATH}: parse error: ${(err as Error).message}`);
  }

  const errors = validateSchema(document);
  const list = (document as { adopterReviewers?: unknown } | null | undefined)?.adopterReviewers;
  const entries = Array.isArray(list) ? (list as unknown[]) : [];
  if (entries.length > ADDED_REVIEWER_LIMIT) {
    errors.push(
      `${entries.length} added reviewers declared; at most ${ADDED_REVIEWER_LIMIT} fits ` +
        `the review fan-out cap of ${REVIEW_FANOUT_CAP}`,
    );
  }

  const seen = new Set<string>();
  const reviewers: AddedReviewer[] = [];
  for (const raw of entries) {
    const entry = (raw ?? {}) as Partial<Record<keyof AddedReviewer, unknown>>;
    const { id, agentDefinition } = entry;
    if (typeof id === 'string') {
      if (seen.has(id)) errors.push(`duplicate id '${id}'`);
      seen.add(id);
      if (
        normalizeReviewerRole(id) !== null ||
        RESERVED_PREFIXES.some((name) => id.startsWith(name))
      ) {
        errors.push(`id '${id}' is reserved for a built-in or staged reviewer`);
      }
    }
    if (typeof agentDefinition !== 'string' || agentDefinition === '') continue;
    const path = repositoryPath(agentDefinition);
    if (path === null) {
      errors.push(`agentDefinition '${agentDefinition}' is not a file path inside the repository`);
      continue;
    }
    const definition = read(path);
    if (definition.kind === 'missing') {
      errors.push(`agentDefinition '${agentDefinition}' does not exist`);
    } else if (definition.kind === 'fault') {
      errors.push(`agentDefinition '${agentDefinition}': ${definition.why}`);
    } else if (definition.text.trim() === '') {
      errors.push(`agentDefinition '${agentDefinition}' is empty`);
    } else {
      reviewers.push({
        id: String(id),
        agentDefinition: path,
        description: String(entry.description),
        gating: entry.gating !== false,
        definition: definition.text,
      });
    }
  }
  return errors.length > 0 ? fail(...errors) : { ok: true, reviewers };
}
