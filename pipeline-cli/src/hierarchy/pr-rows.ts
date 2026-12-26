/**
 * Per-PR decision rows (AISDLC-1095): lane, action, reason, owner, age.
 *
 * The reconcile scheduler appends one row per open PR per run to
 * `<board>/log/reconcile.log` and copies the same fields onto each row of
 * `pr-snapshot.json`; `cli-hierarchy status` prints the table from the landing records.
 */

import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import {
  ciRoundsOf,
  DEFAULT_MAX_CI_ROUNDS,
  listLanding,
  recordLastActionAt,
  type LandingRecord,
} from './reconcile.js';
import { readRefusalReason } from './pr-snapshot.js';

/** One open PR's decision, as logged, snapshotted and printed. */
export interface PrRow {
  pr: number;
  lane: string;
  action: string;
  reason: string;
  owner: string;
  lastActionAt?: string;
}

export const reconcileLogPath = (boardDir: string): string =>
  path.join(boardDir, 'log', 'reconcile.log');

/** Size cap of `reconcile.log`; one rotated `reconcile.log.1` of the same size is kept. */
export const RECONCILE_LOG_MAX_BYTES = 10 * 1024 * 1024;

/**
 * AISDLC-1644: copy the newest `maxBytes` of an over-cap log to `reconcile.log.1` and truncate it.
 * Truncating in place keeps the scheduler's O_APPEND stdout and stderr descriptor valid.
 */
export function rotateReconcileLog(
  boardDir: string,
  maxBytes: number = RECONCILE_LOG_MAX_BYTES,
): boolean {
  const file = reconcileLogPath(boardDir);
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return false;
  }
  if (size <= maxBytes) return false;
  const tail = Buffer.alloc(maxBytes);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, tail, 0, maxBytes, size - maxBytes);
  } finally {
    closeSync(fd);
  }
  writeFileSync(`${file}.1`, tail);
  truncateSync(file, 0);
  return true;
}

/** Why the record sits in its state: the failing line, ruling or note, else the state. */
export function rowReason(r: LandingRecord): string {
  return (r.failingLine ?? r.ruling ?? r.note ?? r.state).replace(/\s+/g, ' ').trim();
}

export function rowFromRecord(r: LandingRecord): PrRow {
  const at = recordLastActionAt(r);
  return {
    pr: r.pr,
    lane: r.kind,
    action: r.actionFailed ? `${r.action} (failed x${r.failedAttempts ?? 1})` : r.action,
    reason: rowReason(r),
    owner: r.owner,
    ...(at === undefined ? {} : { lastActionAt: at }),
  };
}

/** One row per PR number in `open`; a PR with no record (the release PR) is reported only. */
export function rowsForOpen(boardDir: string, open: readonly number[]): PrRow[] {
  const byPr = new Map(listLanding(boardDir).map((r) => [r.pr, r]));
  return open.map((pr) => {
    const rec = byPr.get(pr);
    return rec
      ? rowFromRecord(rec)
      : { pr, lane: 'release', action: 'report', reason: 'not acted on', owner: 'operator' };
  });
}

export function formatRow(row: PrRow): string {
  return `#${row.pr} lane=${row.lane} action=${row.action} owner=${row.owner} reason=${row.reason}${
    row.lastActionAt ? ` lastActionAt=${row.lastActionAt}` : ''
  }`;
}

/** Append one row per PR to the reconcile log. */
export function appendReconcileLog(boardDir: string, rows: readonly PrRow[], now: Date): void {
  rotateReconcileLog(boardDir);
  if (rows.length === 0) return;
  const file = reconcileLogPath(boardDir);
  mkdirSync(path.dirname(file), { recursive: true });
  const ts = now.toISOString();
  appendFileSync(file, rows.map((r) => `${ts} ${formatRow(r)}\n`).join(''), 'utf-8');
}

/** Copy lane, action, reason, owner and lastActionAt onto the stored snapshot's PR rows. */
export function annotateSnapshot(boardDir: string, rows: readonly PrRow[]): void {
  const file = path.join(boardDir, 'pr-snapshot.json');
  let snap: { prs?: Record<string, unknown>[] };
  try {
    snap = JSON.parse(readFileSync(file, 'utf-8')) as typeof snap;
  } catch {
    return;
  }
  if (!Array.isArray(snap.prs)) return;
  const byPr = new Map(rows.map((r) => [r.pr, r]));
  for (const p of snap.prs) {
    const row = byPr.get(Number(p['number']));
    if (!row) continue;
    p['lane'] = row.lane;
    p['action'] = row.action;
    p['reason'] = row.reason;
    p['owner'] = row.owner;
    if (row.lastActionAt !== undefined) p['lastActionAt'] = row.lastActionAt;
  }
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(snap) + '\n', 'utf-8');
  renameSync(tmp, file);
}

/** Age such as `5m`, `2h10m` or `3d`. */
function age(at: string | undefined, nowMs: number): string {
  const ms = nowMs - Date.parse(at ?? '');
  if (!Number.isFinite(ms) || ms < 0) return '?';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min}m`;
  return min < 1440 ? `${Math.floor(min / 60)}h${min % 60}m` : `${Math.floor(min / 1440)}d`;
}

/** The status table over the open landing records. Empty when there are none. */
export function formatPrTable(
  boardDir: string,
  nowMs: number,
  maxCiRounds = DEFAULT_MAX_CI_ROUNDS,
  records: ReturnType<typeof listLanding> = listLanding(boardDir),
): string[] {
  const open = records.filter((r) => !r.landed && !r.closedUnlanded);
  if (open.length === 0) return [];
  return [
    'open PRs:',
    ...open.map((r) => {
      const row = rowFromRecord(r);
      const rounds = r.kind === 'task' ? ciRoundsOf(r) : 0;
      const ci = rounds > 0 ? ` ci-round ${Math.min(rounds, maxCiRounds)}/${maxCiRounds}` : '';
      const refused = readRefusalReason(boardDir, row.pr);
      const refusal = refused ? `, merge refused: ${refused.replace(/\s+/g, ' ').trim()}` : '';
      return `  #${row.pr} lane ${row.lane}, action ${row.action}, reason ${row.reason}, owner ${row.owner}${ci}${refusal}, age ${age(row.lastActionAt, nowMs)}`;
    }),
  ];
}
