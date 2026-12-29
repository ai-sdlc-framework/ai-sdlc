/**
 * One check for every settings file the app shows (AISDLC-1822).
 *
 * {@link CONFIG_FILE_CHECKS} says which check belongs to which name in `CONFIG_FILE_NAMES`. A file is
 * reported valid only when the schema or loader that the runtime uses accepts its text. A loader that
 * falls back to defaults on bad input is not a check, so such a file is `not-checkable`.
 *
 * The text is parsed with the YAML core schema and never executed; nothing is read or written.
 */

import { parseCodexTable, parseRoutingTable } from '@ai-sdlc/pipeline-cli/routing-table';
import {
  validate,
  validateModelRouting,
  validateTrustedReviewers,
  type ValidationResult,
} from '@ai-sdlc/reference';
import { LineCounter, parseDocument, type Document } from 'yaml';
import type { CONFIG_FILE_NAMES } from './config-files.js';

type ConfigFileName = (typeof CONFIG_FILE_NAMES)[number];

export interface ConfigTextError {
  /** JSON pointer into the document; absent when the error is about the text itself. */
  path?: string;
  message: string;
  /** 1-based line in the text, when one is known. */
  line?: number;
}

export type ConfigTextResult =
  | { status: 'valid' }
  | { status: 'invalid'; errors: ConfigTextError[] }
  /** The file belongs to the migration and is not edited by hand. */
  | { status: 'read-only' }
  /** No check exists for this file. It is not known to be valid. */
  | { status: 'not-checkable' };

export type ConfigFileCheck =
  | { type: 'schema'; run: (data: unknown) => ValidationResult<unknown> }
  | { type: 'loader'; run: (data: unknown, text: string) => ConfigTextError[] }
  | { type: 'read-only' }
  | { type: 'none' };

/** Schema first, for error paths; then the loader, which holds rules the schema cannot express. */
function checkModelRouting(data: unknown, text: string): ConfigTextError[] {
  const schema = validateModelRouting(data);
  if (!schema.valid) return schema.errors ?? [];
  const table = parseRoutingTable(text);
  if (!table.ok) return [{ message: `the routing table loader refuses it: ${table.reason}` }];
  const codex = parseCodexTable(text);
  return codex.ok || codex.reason === 'no-codex-table'
    ? []
    : [{ message: `the Codex table loader refuses it: ${codex.reason}` }];
}

/**
 * The rule of `parsePatchCoverageConfig` in `scripts/check-pr-patch-coverage.mjs`, which this package
 * cannot import; a test holds the two to the same answers.
 */
function checkPatchCoverage(_data: unknown, text: string): ConfigTextError[] {
  const keys = new Set(
    [...text.matchAll(/^(target|tolerance):\s*(\d+(?:\.\d+)?)\s*(?:#.*)?$/gm)].map((m) => m[1]),
  );
  return keys.size === 2
    ? []
    : [{ message: 'patch-coverage config must define numeric target and tolerance' }];
}

export const CONFIG_FILE_CHECKS: Readonly<Record<ConfigFileName, ConfigFileCheck>> = {
  'agent-role.yaml': { type: 'schema', run: (d) => validate('AgentRole', d) },
  'autonomy-policy.yaml': { type: 'schema', run: (d) => validate('AutonomyPolicy', d) },
  'capabilities.yaml': { type: 'schema', run: (d) => validate('CapabilitiesConfig', d) },
  'config-version.yaml': { type: 'read-only' },
  'dor-config.yaml': { type: 'schema', run: (d) => validate('DorConfig', d) },
  'gates.yaml': { type: 'none' },
  'judgment-config.yaml': { type: 'schema', run: (d) => validate('JudgmentConfig', d) },
  'lifecycle-approvers.yaml': { type: 'none' },
  'model-routing.yaml': { type: 'loader', run: checkModelRouting },
  'patch-coverage.yaml': { type: 'loader', run: checkPatchCoverage },
  'pipeline.yaml': { type: 'schema', run: (d) => validate('Pipeline', d) },
  'pr-lifecycle.yaml': { type: 'none' },
  'quality-gate.yaml': { type: 'schema', run: (d) => validate('QualityGate', d) },
  'review-config.yaml': { type: 'none' },
  'trusted-reviewers.yaml': { type: 'schema', run: (d) => validateTrustedReviewers(d) },
};

/** The line of the node at a JSON pointer, or of its nearest ancestor that has one. */
function lineOf(doc: Document, lines: LineCounter, pointer: string): number | undefined {
  const keys = pointer
    .split('/')
    .filter(Boolean)
    .map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  for (;;) {
    const node = (keys.length ? doc.getIn(keys, true) : doc.contents) as
      { range?: [number, number, number] } | null | undefined;
    if (node?.range) return lines.linePos(node.range[0]).line;
    if (!keys.length) return undefined;
    keys.pop();
  }
}

const firstLine = (message: string): string => message.split('\n')[0]!.replace(/:$/, '');

/** Checks the text of one settings file, named as in `CONFIG_FILE_NAMES`. */
export function validateConfigText(name: string, text: string): ConfigTextResult {
  const check = Object.hasOwn(CONFIG_FILE_CHECKS, name)
    ? CONFIG_FILE_CHECKS[name as ConfigFileName]
    : undefined;
  if (!check) return { status: 'not-checkable' };
  if (check.type === 'read-only') return { status: 'read-only' };

  // Text that is not YAML is refused for every editable file, with or without a check.
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: true });
  const problems = [...doc.errors, ...doc.warnings];
  if (problems.length) {
    return {
      status: 'invalid',
      errors: problems.map((e) => ({ message: firstLine(e.message), line: e.linePos?.[0].line })),
    };
  }

  let data: unknown;
  try {
    data = doc.toJS();
  } catch (err) {
    // An unresolved alias, or more alias expansion than the parser allows.
    return { status: 'invalid', errors: [{ message: firstLine((err as Error).message) }] };
  }
  if (check.type === 'none') return { status: 'not-checkable' };

  const found: ConfigTextError[] =
    check.type === 'loader' ? check.run(data, text) : (check.run(data).errors ?? []);
  if (!found.length) return { status: 'valid' };
  return {
    status: 'invalid',
    errors: found.map(({ path, message }) =>
      path === undefined
        ? { message }
        : { path, message, line: lineOf(doc as Document, lineCounter, path) },
    ),
  };
}
