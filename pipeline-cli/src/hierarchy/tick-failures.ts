/**
 * One open record for "ticks are failing" (AISDLC-1577).
 *
 * Consecutive failed ticks update `<board>/tick-failures.json`; the third in a row opens one escalation file
 * (`escalations/TICK-<ms>.json`), later failures update it in place (count, first and last failure, last cause).
 * The first successful tick marks it answered (`.answered` marker) with the recovery reason; fewer than three
 * failures before a success leave no file. Every successful tick also closes older unanswered `TICK-*` files
 * (AISDLC-1711).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { lastTickLine } from './tick-log.js';

export const TICK_ESCALATION_THRESHOLD = 3;
const STATE_FILE = 'tick-failures.json';
const STDOUT_TAIL = 2000;

export interface TickFailureCause {
  /** One line naming the failure. */
  message: string;
  /** The tick's full stderr. */
  stderr: string;
  /** Last 2,000 characters of stdout. */
  stdoutTail: string;
  /** The stdout line the JSON parse failed on, when the run exited 0 without a result. */
  parseFailedLine?: string;
  /** The step that was running, from the tick log. */
  step?: string;
  durationSec?: string;
  ended?: string;
}

interface FailureState {
  count: number;
  firstAt: string;
  lastAt: string;
  lastCause: TickFailureCause;
  file?: string;
}

const statePath = (boardDir: string): string => path.join(boardDir, STATE_FILE);

function readState(boardDir: string): FailureState | undefined {
  try {
    return JSON.parse(readFileSync(statePath(boardDir), 'utf-8')) as FailureState;
  } catch {
    return undefined;
  }
}

/** Trim a raw cause to the sizes the record keeps. */
export function boundCause(c: TickFailureCause): TickFailureCause {
  return { ...c, stdoutTail: c.stdoutTail.slice(-STDOUT_TAIL) };
}

function recordBody(s: FailureState): Record<string, unknown> {
  return {
    schemaVersion: 'v1',
    taskId: 'TICK',
    message: `dispatch ticks are failing: ${s.count} in a row since ${s.firstAt}, last at ${s.lastAt}: ${s.lastCause.message.slice(0, 300)}`,
    createdAt: s.firstAt,
    failureRecord: null,
    logTail: [],
    prCheckSummary: [],
    tickFailures: { count: s.count, firstAt: s.firstAt, lastAt: s.lastAt, lastCause: s.lastCause },
  };
}

export function recordTickFailure(
  boardDir: string,
  cause: TickFailureCause,
  now: Date,
): { count: number; opened: boolean; file?: string } {
  const at = now.toISOString();
  const prev = readState(boardDir);
  const state: FailureState = {
    count: (prev?.count ?? 0) + 1,
    firstAt: prev?.firstAt ?? at,
    lastAt: at,
    lastCause: boundCause(cause),
    ...(prev?.file ? { file: prev.file } : {}),
  };
  let opened = false;
  if (!state.file && state.count >= TICK_ESCALATION_THRESHOLD) {
    const dir = path.join(boardDir, 'escalations');
    mkdirSync(dir, { recursive: true });
    state.file = path.join(dir, `TICK-${now.getTime()}.json`);
    opened = true;
  }
  if (state.file)
    writeFileSync(state.file, JSON.stringify(recordBody(state), null, 2) + '\n', 'utf-8');
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(statePath(boardDir), JSON.stringify(state) + '\n', 'utf-8');
  return { count: state.count, opened, ...(state.file ? { file: state.file } : {}) };
}

const answeredMarker = (file: string): string => `${file.slice(0, -'.json'.length)}.answered`;

/**
 * Mark every unanswered `TICK-<ms>.json` written up to `now` answered. Files are never deleted.
 * Answered files pile up, so the marker is checked before the file is read.
 */
function answerTickFiles(boardDir: string, now: Date): number {
  const dir = path.join(boardDir, 'escalations');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  const present = new Set(names);
  let closed = 0;
  for (const n of names) {
    const m = /^TICK-(\d+)\.json$/.exec(n);
    if (!m || Number(m[1]) > now.getTime()) continue;
    if (present.has(`${n.slice(0, -'.json'.length)}.answered`)) continue;
    let body: { answeredAt?: unknown } = {};
    try {
      body = JSON.parse(readFileSync(path.join(dir, n), 'utf-8')) as typeof body;
    } catch {
      // an unreadable file is still a tick file
    }
    if (body.answeredAt) continue;
    writeFileSync(
      answeredMarker(path.join(dir, n)),
      `ticks recovered: a later tick succeeded (closed ${now.toISOString()})\n`,
      'utf-8',
    );
    closed++;
  }
  return closed;
}

/** A successful tick: close the open record and older tick files, forget the streak. */
export function recordTickRecovered(
  boardDir: string,
  now: Date,
): { failures: number; closed?: string; staleClosed?: number } {
  const s = readState(boardDir);
  const stale = (): { staleClosed?: number } => {
    const n = answerTickFiles(boardDir, now);
    return n > 0 ? { staleClosed: n } : {};
  };
  if (!s) return { failures: 0, ...stale() };
  let closed: string | undefined;
  if (s.file && existsSync(s.file)) {
    writeFileSync(
      answeredMarker(s.file),
      `ticks recovered at ${now.toISOString()} after ${s.count} failures\n`,
      'utf-8',
    );
    closed = s.file;
  }
  rmSync(statePath(boardDir), { force: true });
  return { failures: s.count, ...(closed ? { closed } : {}), ...stale() };
}

/**
 * Manual pass: mark every unanswered `TICK-*.json` answered, only when the latest tick succeeded.
 * Files are never deleted.
 */
export function closeStaleTickFiles(
  boardDir: string,
  now: Date,
): { closed: number; skipped?: string } {
  const last = lastTickLine(boardDir);
  if (!last || last.event !== 'tick' || last.exitCode !== 0) {
    return { closed: 0, skipped: 'the latest tick did not succeed' };
  }
  return { closed: answerTickFiles(boardDir, now) };
}
