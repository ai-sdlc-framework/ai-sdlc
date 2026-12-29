/**
 * Load the repository routing table from the BASE ref only.
 *
 * `.ai-sdlc/model-routing.yaml` is read with `git show <baseRef>:<path>`,
 * never from the working tree. A pull request therefore cannot route its own
 * review or development to a different model by editing the table in its own
 * diff; the change has to land on the base branch first. Mirrors
 * `steps/reviewer-set.ts`.
 *
 * Every failure (no file, bad YAML, schema violation, candidates on the
 * security reviewer, a model missing from `strength`) falls back to the
 * built-in default table, so a broken table can never silently change which
 * model runs a role.
 *
 * The top-level `codex:` table (RFC-0074) has no default: every failure is
 * reported to the caller. The Claude parse ignores it, so a broken Codex table
 * never changes the Claude lookup.
 *
 * @module routing/load-table
 */

import { execFileSync } from 'node:child_process';
import { validateModelRouting } from '@ai-sdlc/reference';
import * as yaml from '../util/yaml.js';
import { DEFAULT_ROLE_MODELS, SECURITY_REVIEWER_ROLE, type RoutingTable } from './default-table.js';

export const MODEL_ROUTING_PATH = '.ai-sdlc/model-routing.yaml';

/** Read the table text as committed on `baseRef`. Returns null on any failure. */
export function readRoutingTableFromBaseRef(workDir: string, baseRef: string): string | null {
  try {
    return execFileSync('git', ['show', `${baseRef}:${MODEL_ROUTING_PATH}`], {
      cwd: workDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

/**
 * A security-reviewer cell may never be weaker than the built-in default
 * security model. When that model appears in `strength` the cell must be at
 * or above it; otherwise the cell must be the strongest model in the list.
 */
/** Model family of an alias or versioned id, or null for an unknown name. */
function modelFamily(model: string): string | null {
  return /(haiku|sonnet|opus)/.exec(model)?.[1] ?? null;
}

/**
 * Index of the default security model in `strength`. The default is a family
 * alias, so an entry of the same family (the alias itself or a pinned id)
 * counts; the lowest such index is the floor. -1 when none is present.
 */
export function securityFloorIndex(strength: string[]): number {
  const def = DEFAULT_ROLE_MODELS[SECURITY_REVIEWER_ROLE];
  const family = modelFamily(def);
  return strength.findIndex((s) => s === def || (family !== null && modelFamily(s) === family));
}

function securityCellTooWeak(strength: string[], model: string): boolean {
  const floor = securityFloorIndex(strength);
  const required = floor >= 0 ? floor : strength.length - 1;
  return strength.indexOf(model) < required;
}

export type ParseTableResult = { ok: true; table: RoutingTable } | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The document without its Codex table, which the Claude lookup never reads. */
function withoutCodex(doc: unknown): unknown {
  if (!isRecord(doc)) return doc;
  const { codex: _codex, ...claude } = doc;
  return claude;
}

/** Parse and validate table text. Pure; exported for tests. */
export function parseRoutingTable(text: string): ParseTableResult {
  let doc: unknown;
  try {
    doc = yaml.load(text);
  } catch {
    return { ok: false, reason: 'invalid-yaml' };
  }
  const result = validateModelRouting(withoutCodex(doc));
  if (!result.valid) return { ok: false, reason: 'schema-invalid' };

  const spec = (doc as { spec: Record<string, unknown> }).spec;
  const strength = spec.strength as string[];
  const cells = spec.cells as RoutingTable['cells'];
  const known = new Set(strength);

  for (const [role, byClass] of Object.entries(cells)) {
    for (const cell of Object.values(byClass)) {
      if (!known.has(cell.model)) return { ok: false, reason: 'model-not-in-strength' };
      if (role === SECURITY_REVIEWER_ROLE && securityCellTooWeak(strength, cell.model)) {
        return { ok: false, reason: 'security-reviewer-weaker-than-default' };
      }
      if (cell.previousModel !== undefined && !known.has(cell.previousModel)) {
        return { ok: false, reason: 'model-not-in-strength' };
      }
      if (cell.candidates) {
        if (role === SECURITY_REVIEWER_ROLE) {
          return { ok: false, reason: 'security-reviewer-candidates' };
        }
        for (const c of cell.candidates) {
          if (!known.has(c)) return { ok: false, reason: 'model-not-in-strength' };
        }
      }
    }
  }

  return {
    ok: true,
    table: {
      strength,
      exploreShare: typeof spec.exploreShare === 'number' ? spec.exploreShare : 0,
      salt: typeof spec.salt === 'string' ? spec.salt : '',
      ...(spec.harness === 'codex' || spec.harness === 'claude' ? { harness: spec.harness } : {}),
      ...(spec.launch && typeof spec.launch === 'object'
        ? { launch: spec.launch as NonNullable<RoutingTable['launch']> }
        : {}),
      cells,
    },
  };
}

/** The Codex model table (RFC-0074). */
export interface CodexTable {
  /** Codex models, weakest first. */
  strength: string[];
  /** role -> task class (or '*') -> cell. */
  cells: RoutingTable['cells'];
}

export type CodexTableReason =
  | 'no-table'
  | 'invalid-yaml'
  | 'schema-invalid'
  | 'no-codex-table'
  | 'model-not-in-strength'
  | 'security-reviewer-not-strongest'
  | 'security-reviewer-candidates';

export type ParseCodexTableResult =
  { ok: true; table: CodexTable } | { ok: false; reason: CodexTableReason };

/**
 * Parse and validate the Codex table in the file text. The whole file must pass
 * the schema. The security reviewer must use the strongest listed model. Pure.
 */
export function parseCodexTable(text: string): ParseCodexTableResult {
  let doc: unknown;
  try {
    doc = yaml.load(text);
  } catch {
    return { ok: false, reason: 'invalid-yaml' };
  }
  if (!validateModelRouting(doc).valid) return { ok: false, reason: 'schema-invalid' };

  const table = (doc as { codex?: CodexTable }).codex;
  if (table === undefined) return { ok: false, reason: 'no-codex-table' };
  const known = new Set(table.strength);
  const strongest = table.strength[table.strength.length - 1];

  for (const [role, byClass] of Object.entries(table.cells)) {
    for (const cell of Object.values(byClass)) {
      const named = [cell.model, cell.previousModel, ...(cell.candidates ?? [])];
      if (named.some((m) => m !== undefined && !known.has(m))) {
        return { ok: false, reason: 'model-not-in-strength' };
      }
      if (role !== SECURITY_REVIEWER_ROLE) continue;
      if (cell.model !== strongest) {
        return { ok: false, reason: 'security-reviewer-not-strongest' };
      }
      if (cell.candidates) return { ok: false, reason: 'security-reviewer-candidates' };
    }
  }

  return { ok: true, table: { strength: table.strength, cells: table.cells } };
}

export interface LoadTableOptions {
  workDir: string;
  /** Defaults to `origin/main`. */
  baseRef?: string;
  /** Test injection. Must return null (never throw) when the file is absent. */
  readBaseTable?: (workDir: string, baseRef: string) => string | null;
}

export type LoadTableResult =
  { source: 'repo'; table: RoutingTable } | { source: 'default'; reason: string };

/** Load the repo table, or report why the built-in default applies. */
export function loadRoutingTable(opts: LoadTableOptions): LoadTableResult {
  const read = opts.readBaseTable ?? readRoutingTableFromBaseRef;
  let raw: string | null;
  try {
    raw = read(opts.workDir, opts.baseRef ?? 'origin/main');
  } catch {
    raw = null;
  }
  if (raw === null || raw.trim() === '') return { source: 'default', reason: 'no-table' };
  const parsed = parseRoutingTable(raw);
  if (!parsed.ok) return { source: 'default', reason: parsed.reason };
  return { source: 'repo', table: parsed.table };
}

/** Load the Codex table from the base ref. There is no default to fall back to. */
export function loadCodexTable(opts: LoadTableOptions): ParseCodexTableResult {
  const read = opts.readBaseTable ?? readRoutingTableFromBaseRef;
  let raw: string | null;
  try {
    raw = read(opts.workDir, opts.baseRef ?? 'origin/main');
  } catch {
    raw = null;
  }
  if (raw === null || raw.trim() === '') return { ok: false, reason: 'no-table' };
  return parseCodexTable(raw);
}
