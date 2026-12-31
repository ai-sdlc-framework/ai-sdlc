/**
 * Per-session load ledger (RFC-0053): which entries (id + contentHash) were already
 * injected into a session. Stored at `.ai-sdlc/context/sessions/<session-id>.jsonl`.
 *
 * One row per injection: `{id, contentHash, tokens, at, moment, outcome: 'hits', query?}`; a
 * re-injection of an entry whose hash changed also carries `supersedes: <old hash>`. A query that
 * injected nothing still leaves one load row (AISDLC-1494) with an empty id and contentHash and
 * `outcome` `empty` (written here), or `timeout` / `error` (written by the surfacing hook, because
 * the CLI never returned). A load row without `outcome` predates the field and counts as `hits`. CLAUDE.md and the memory index are
 * pre-marked (`kind: premark`) so no knowledge entry sourced from them is ever re-injected.
 * Appends and rewrites hold a cross-process lock so concurrent hooks cannot corrupt the file.
 */
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { now as clockNow } from '../../clock.js';
import { withFileLock } from '../../estimation/fs-lock.js';
import { loadKey, type QueryHit } from './types.js';

const SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;

/** Files already in every session's context; project-relative. */
export const PREMARKED_FILES = ['CLAUDE.md', '.claude/memory/MEMORY.md'] as const;

/** What a query attempt produced (AISDLC-1494). */
export type QueryOutcome = 'hits' | 'empty' | 'timeout' | 'error';
const NO_HIT_OUTCOMES: ReadonlySet<string> = new Set(['empty', 'timeout', 'error']);

export interface LedgerRow {
  kind?: 'load' | 'premark';
  id: string;
  contentHash: string;
  tokens: number;
  at: string;
  moment: string;
  /** Hash of the earlier version of this entry that this injection supersedes. */
  supersedes?: string;
  /** Project-relative source path (premark rows only). */
  source?: string;
  /** Load rows only; absent on rows written before AISDLC-1494, which count as `hits`. */
  outcome?: QueryOutcome;
  /** The query key that produced this row, when the caller supplied it. */
  query?: string;
}

/** Outcome of a load row; an older row without the field counts as `hits`. */
export function rowOutcome(row: LedgerRow): QueryOutcome {
  return row.outcome ?? 'hits';
}

function ledgerFile(projectRoot: string, sessionId: string): string {
  if (!SESSION_ID_RE.test(sessionId) || sessionId === '.' || sessionId === '..') {
    throw new Error(`invalid session id '${sessionId}' (allowed: letters, digits, '.', '_', '-')`);
  }
  return join(projectRoot, '.ai-sdlc', 'context', 'sessions', `${sessionId}.jsonl`);
}

/** Every well-formed row, including the no-hit query rows (`empty`, `timeout`, `error`). */
export function readLedgerRows(projectRoot: string, sessionId: string): LedgerRow[] {
  const file = ledgerFile(projectRoot, sessionId);
  if (!existsSync(file)) return [];
  const rows: LedgerRow[] = [];
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as LedgerRow;
      if ((rec.id && rec.contentHash) || NO_HIT_OUTCOMES.has(String(rec.outcome))) rows.push(rec);
    } catch {
      // a torn line is ignored; the entry becomes eligible again
    }
  }
  return rows;
}

/** Rows naming a loaded entry (premarks and hits); no-hit query rows are left out. */
export function readLedger(projectRoot: string, sessionId: string): LedgerRow[] {
  return readLedgerRows(projectRoot, sessionId).filter((r) => !!(r.id && r.contentHash));
}

/**
 * Query attempts per outcome. A `hits` attempt writes one row per entry, all sharing `at` and
 * `moment`, so hits are counted per distinct `(at, moment)` pair.
 */
export function outcomeCounts(
  projectRoot: string,
  sessionIds: string[],
): Record<QueryOutcome, number> {
  const counts: Record<QueryOutcome, number> = { hits: 0, empty: 0, timeout: 0, error: 0 };
  for (const s of sessionIds) {
    const hitAttempts = new Set<string>();
    for (const r of readLedgerRows(projectRoot, s)) {
      if (r.kind === 'premark') continue;
      const o = rowOutcome(r);
      if (o === 'hits') hitAttempts.add(`${r.at}\u0000${r.moment}`);
      else counts[o]++;
    }
    counts.hits += hitAttempts.size;
  }
  return counts;
}

export function loadedKeys(projectRoot: string, sessionId: string): Set<string> {
  return new Set(readLedger(projectRoot, sessionId).map((r) => loadKey(r.id, r.contentHash)));
}

/** Project-relative sources pre-marked as loaded in this session. */
export function loadedSources(projectRoot: string, sessionId: string): Set<string> {
  const out = new Set<string>();
  for (const r of readLedger(projectRoot, sessionId)) if (r.source) out.add(r.source);
  return out;
}

function premarkRows(projectRoot: string, now: Date): LedgerRow[] {
  const rows: LedgerRow[] = [];
  for (const rel of PREMARKED_FILES) {
    const abs = join(projectRoot, rel);
    if (!existsSync(abs)) continue;
    rows.push({
      kind: 'premark',
      id: rel,
      contentHash: createHash('sha256').update(readFileSync(abs)).digest('hex').slice(0, 16),
      tokens: 0,
      at: now.toISOString(),
      moment: 'premark',
      source: rel,
    });
  }
  return rows;
}

const serialize = (rows: LedgerRow[]): string =>
  rows.length === 0 ? '' : `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

function locked<T>(file: string, fn: () => T): T {
  mkdirSync(join(file, '..'), { recursive: true });
  return withFileLock(file, fn);
}

function rewrite(file: string, rows: LedgerRow[]): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, serialize(rows));
  renameSync(tmp, file);
}

/** Create the ledger with the pre-marked rows when the session has none yet. */
export function ensureLedger(projectRoot: string, sessionId: string, now: Date = clockNow()): void {
  const file = ledgerFile(projectRoot, sessionId);
  if (existsSync(file)) return;
  locked(file, () => {
    if (!existsSync(file)) rewrite(file, premarkRows(projectRoot, now));
  });
}

/** `/clear`: drop everything loaded; only the pre-marked entries remain. */
export function resetLedger(projectRoot: string, sessionId: string, now: Date = clockNow()): void {
  const file = ledgerFile(projectRoot, sessionId);
  locked(file, () => rewrite(file, premarkRows(projectRoot, now)));
}

/** Rows the surfacing hook wrote for a withheld injection; they name no entry. */
function skipRows(file: string): LedgerRow[] {
  if (!existsSync(file)) return [];
  const rows: LedgerRow[] = [];
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    try {
      const rec = JSON.parse(line) as { kind?: string };
      if (rec.kind === 'skip') rows.push(rec as unknown as LedgerRow);
    } catch {
      // blank or torn line
    }
  }
  return rows;
}

/**
 * After a compaction: keep the rows whose entry survives in the summary, drop the rest so they are
 * eligible again. Pre-marked rows always stay, and so do the surfacing hook's `skip` rows.
 */
export function compactLedger(
  projectRoot: string,
  sessionId: string,
  survives: (row: LedgerRow) => boolean,
  now: Date = clockNow(),
): { kept: number; dropped: number } {
  const file = ledgerFile(projectRoot, sessionId);
  return locked(file, () => {
    const all = readLedgerRows(projectRoot, sessionId).filter((r) => r.kind !== 'premark');
    // No-hit query rows name no entry: they stay as history and are not counted.
    const misses = all.filter((r) => !(r.id && r.contentHash));
    const rows = all.filter((r) => r.id && r.contentHash);
    const kept = rows.filter(survives);
    rewrite(file, [...premarkRows(projectRoot, now), ...skipRows(file), ...misses, ...kept]);
    return { kept: kept.length, dropped: rows.length - kept.length };
  });
}

/**
 * Append one load row per hit. Zero hits still append one row with `outcome: 'empty'` so a
 * query that found nothing is told apart from one that never ran (AISDLC-1494).
 */
export function recordLoaded(
  projectRoot: string,
  sessionId: string,
  hits: QueryHit[],
  opts: { moment?: string; now?: Date; query?: string } = {},
): void {
  const file = ledgerFile(projectRoot, sessionId);
  const at = (opts.now ?? clockNow()).toISOString();
  const moment = opts.moment ?? 'query';
  const query = opts.query !== undefined ? { query: opts.query } : {};
  locked(file, () => {
    if (hits.length === 0) {
      const row: LedgerRow = {
        kind: 'load',
        id: '',
        contentHash: '',
        tokens: 0,
        at,
        moment,
        outcome: 'empty',
        ...query,
      };
      appendFileSync(file, serialize([row]));
      return;
    }
    const latest = new Map<string, string>();
    for (const r of readLedger(projectRoot, sessionId)) latest.set(r.id, r.contentHash);
    const rows = hits.map((h): LedgerRow => {
      const prior = latest.get(h.id);
      return {
        kind: 'load',
        id: h.id,
        contentHash: h.contentHash,
        tokens: h.tokens,
        at,
        moment,
        ...(prior && prior !== h.contentHash ? { supersedes: prior } : {}),
        outcome: 'hits',
        ...query,
      };
    });
    appendFileSync(file, serialize(rows));
  });
}
