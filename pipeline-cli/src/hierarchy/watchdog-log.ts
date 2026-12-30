/**
 * `watchdog.jsonl` (AISDLC-1931): a run reads it once, only its end, and the run trims it at a limit.
 * The repair and restart records that a later run still looks up survive the trim.
 */

import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export const WATCHDOG_LOG_FILE = 'watchdog.jsonl';
/** The log is trimmed once it is larger than this; no reader looks further back. */
export const WATCHDOG_LOG_LIMIT_BYTES = 4 * 1024 * 1024;
/** How much of the end of the log a trim keeps, besides the older records still looked up. */
export const WATCHDOG_LOG_KEEP_BYTES = 2 * 1024 * 1024;
/** A repair or restart record this young survives a trim. */
const RECORD_KEEP_MS = 24 * 60 * 60_000;
/** Attempts kept per repair and item: the failures in a row that stop a repair. */
const ATTEMPTS_KEPT = 3;

/** A run over this long is slow (RFC-0064 OQ-1). */
export const SLOW_RUN_MS = 5_000;
/** The number of latest runs `status` judges. */
export const SLOW_RUN_SAMPLE = 20;

interface Tail {
  ino: number;
  /** Bytes of the file already read, up to the end of the last whole line. */
  offset: number;
  lines: string[];
}

/** What this process has read, so a second lookup reads only what was appended since. */
const tails = new Map<string, Tail>();

/** The whole lines in the last {@link WATCHDOG_LOG_LIMIT_BYTES} of the log, oldest first. */
export function watchdogLogLines(boardDir: string): readonly string[] {
  const file = path.join(boardDir, WATCHDOG_LOG_FILE);
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const { ino, size } = fstatSync(fd);
    let tail = tails.get(file);
    if (!tail || tail.ino !== ino || size < tail.offset) {
      tail = { ino, offset: Math.max(0, size - WATCHDOG_LOG_LIMIT_BYTES), lines: [] };
      tails.set(file, tail);
    }
    if (size > tail.offset) {
      const buf = Buffer.alloc(size - tail.offset);
      const read = buf.subarray(0, readSync(fd, buf, 0, buf.length, tail.offset));
      const end = read.lastIndexOf(0x0a) + 1;
      if (end > 0) {
        for (const line of read.toString('utf8', 0, end - 1).split('\n')) tail.lines.push(line);
        tail.offset += end;
      }
    }
    return tail.lines;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

interface KeptRecord {
  at?: string;
  repair?: string;
  item?: string;
  component?: string;
  result?: string;
}

/**
 * The older lines a later lookup still needs: per repair and item the last attempts that are young or
 * whose item is still pending, and per component its records since it last recovered or within a day.
 */
function recordsToKeep(
  lines: readonly string[],
  now: Date,
  pendingItems: ReadonlySet<string>,
): Set<number> {
  const keep = new Set<number>();
  const attempts = new Map<string, number>();
  const recovered = new Set<string>();
  const seen = new Set<string>();
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    const isRepair = line.includes('"repairAttempt"');
    if (!isRepair && !line.includes('"componentRestart"')) continue;
    const doc = parse(line);
    const r = (isRepair ? doc?.['repairAttempt'] : doc?.['componentRestart']) as KeptRecord;
    if (!r) continue;
    const young = now.getTime() - Date.parse(r.at ?? '') < RECORD_KEEP_MS;
    if (isRepair) {
      // A skip neither counts nor resets the failures in a row.
      if (r.result === 'skipped' || !(young || pendingItems.has(r.item ?? ''))) continue;
      const key = `${r.repair}/${r.item}`;
      const n = attempts.get(key) ?? 0;
      if (n >= ATTEMPTS_KEPT) continue;
      attempts.set(key, n + 1);
      keep.add(i);
    } else {
      const component = r.component ?? '';
      if (young || !recovered.has(component) || !seen.has(component)) keep.add(i);
      seen.add(component);
      if (r.result === 'recovered') recovered.add(component);
    }
  }
  return keep;
}

/** Trim the log when it is past its limit. The caller holds the run lock. */
export function trimWatchdogLog(
  boardDir: string,
  now: Date,
  pendingItems: ReadonlySet<string>,
): void {
  const file = path.join(boardDir, WATCHDOG_LOG_FILE);
  try {
    if (statSync(file).size <= WATCHDOG_LOG_LIMIT_BYTES) return;
  } catch {
    return;
  }
  const lines = watchdogLogLines(boardDir);
  let from = lines.length;
  for (let bytes = 0; from > 0; from--) {
    bytes += Buffer.byteLength(lines[from - 1]!) + 1;
    if (bytes > WATCHDOG_LOG_KEEP_BYTES) break;
  }
  const older = lines.slice(0, from);
  const keep = recordsToKeep(older, now, pendingItems);
  const out = [...older.filter((_, i) => keep.has(i)), ...lines.slice(from)];
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, out.map((l) => `${l}\n`).join(''), 'utf8');
  renameSync(tmp, file);
  tails.delete(file);
}

export interface SlowRuns {
  slow: number;
  runs: number;
  medianMs: number;
}

/** Set when most of the latest runs took over {@link SLOW_RUN_MS}. */
export function slowRuns(boardDir: string): SlowRuns | undefined {
  const lines = watchdogLogLines(boardDir);
  const durations: number[] = [];
  for (let i = lines.length - 1; i >= 0 && durations.length < SLOW_RUN_SAMPLE; i--) {
    if (!lines[i]!.includes('"durationMs"')) continue;
    const ms = parse(lines[i]!)?.['durationMs'];
    if (typeof ms === 'number') durations.push(ms);
  }
  const slow = durations.filter((ms) => ms > SLOW_RUN_MS).length;
  if (slow * 2 <= durations.length) return undefined;
  durations.sort((a, b) => a - b);
  return { slow, runs: durations.length, medianMs: durations[Math.floor(durations.length / 2)]! };
}
