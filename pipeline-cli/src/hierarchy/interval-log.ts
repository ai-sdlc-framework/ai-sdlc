/**
 * A small on-disk log of the intervals a board condition held (AISDLC-1750): main red, executor
 * limit 0. The files only say what is true now, so the alarm that asks what happened while a PR was
 * open needs the changes recorded as they are seen. Writes happen only on a change.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface Interval {
  from: string;
  /** Absent while the condition still holds. */
  to?: string;
  reason?: string;
}

/** Older closed intervals are dropped beyond this many. */
const KEEP = 100;

function readDoc(file: string): Record<string, unknown> {
  try {
    const doc: unknown = JSON.parse(readFileSync(file, 'utf-8'));
    return doc !== null && typeof doc === 'object' ? (doc as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function readIntervals(boardDir: string, file: string): Interval[] {
  const list = readDoc(path.join(boardDir, file)).intervals;
  return Array.isArray(list) ? (list as Interval[]).filter((i) => typeof i?.from === 'string') : [];
}

/** Open an interval when the condition starts, close it when it ends; other keys are kept. */
export function noteInterval(
  boardDir: string,
  file: string,
  active: boolean,
  at: Date,
  reason?: string,
): void {
  const intervals = readIntervals(boardDir, file);
  const last = intervals.at(-1);
  const open = last !== undefined && last.to === undefined;
  if (active === open) return;
  if (active) intervals.push({ from: at.toISOString(), ...(reason ? { reason } : {}) });
  else last!.to = at.toISOString();
  const target = path.join(boardDir, file);
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(
    target,
    JSON.stringify({ ...readDoc(target), intervals: intervals.slice(-KEEP) }) + '\n',
    'utf-8',
  );
}
