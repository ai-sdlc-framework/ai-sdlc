/**
 * `<boardDir>/starts/<executor>.json`: what the last `executor-start` of a session ended with.
 * A pinned executor (RFC-0059) leaves `waiting` or `finished` there (AISDLC-1689), which is what
 * the dispatch tick reads to wake the first and to down the second.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The stored record; every field is absent after a claim. */
export interface StartRecord {
  at?: string;
  queue?: string;
  /** The pinned task this session could not claim yet. */
  waiting?: string;
  /** The pinned task that was already in `done/`. */
  finished?: string;
}

function startsFile(boardDir: string, name: string): string {
  return path.join(boardDir, 'starts', `${name}.json`);
}

/** The record, or `{}` when there is none or it cannot be read. */
export function readStartRecord(boardDir: string, name: string): StartRecord {
  try {
    const r = JSON.parse(readFileSync(startsFile(boardDir, name), 'utf8')) as unknown;
    return r !== null && typeof r === 'object' ? (r as StartRecord) : {};
  } catch {
    return {};
  }
}

/** Advisory: a write failure must never block a claim. */
export function writeStartRecord(boardDir: string, name: string, record: StartRecord): void {
  try {
    mkdirSync(path.join(boardDir, 'starts'), { recursive: true });
    writeFileSync(startsFile(boardDir, name), JSON.stringify(record));
  } catch {
    // ignore
  }
}

/**
 * AISDLC-1689: of the idle dynamic executors, those whose own task they are waiting for is now in
 * `claimable`. The tick wakes each with an `enqueue` naming that task.
 */
export function waitingExecutors(
  boardDir: string,
  idle: readonly { name: string; taskId?: string }[],
  claimable: ReadonlySet<string>,
): { name: string; taskId: string }[] {
  return idle.flatMap(({ name, taskId }) =>
    taskId !== undefined &&
    claimable.has(taskId) &&
    readStartRecord(boardDir, name).waiting === taskId
      ? [{ name, taskId }]
      : [],
  );
}
