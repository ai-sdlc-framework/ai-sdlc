/**
 * Idle CPU for the executor cap (AISDLC-1808, DEC-0696): readings of the summed `os.cpus()`
 * times, stored on the dispatch board. Idle percent over a window is the idle difference divided
 * by the total difference. Only the dispatch tick writes; `status`, `limits` and the watchdog read.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { CpuTimes } from './types.js';

export const CPU_READINGS_FILENAME = 'cpu-readings.json';
export const IDLE_WINDOW_MS = 5 * 60_000;
/** Readings further apart than this do not form one window: two active tick intervals. */
export const MAX_READING_GAP_MS = 10 * 60_000;
export const MIN_IDLE_PERCENT = 15;

export interface CpuReading extends CpuTimes {
  /** Epoch milliseconds. */
  at: number;
}

export interface IdleCpu {
  /** Average idle percent over the window; null when no full window is measured. */
  percent: number | null;
  /** While a window is being filled: when it will be full (epoch milliseconds). */
  fullAt?: number;
}

export function systemCpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

const valid = (r: unknown): r is CpuReading => {
  const x = r as Partial<CpuReading> | null;
  return [x?.at, x?.idle, x?.total].every((n) => typeof n === 'number' && Number.isFinite(n));
};

function readReadings(boardDir: string): CpuReading[] {
  try {
    const v = JSON.parse(readFileSync(path.join(boardDir, CPU_READINGS_FILENAME), 'utf-8')) as {
      readings?: unknown;
    };
    return Array.isArray(v.readings) && v.readings.every(valid) ? v.readings : [];
  } catch {
    return [];
  }
}

function writeReadings(boardDir: string, readings: CpuReading[]): void {
  mkdirSync(boardDir, { recursive: true });
  const target = path.join(boardDir, CPU_READINGS_FILENAME);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify({ readings }) + '\n', 'utf-8');
  renameSync(tmp, target);
}

/** True when `next` continues the window that ends at `last`. */
const follows = (last: CpuReading, next: CpuReading): boolean =>
  next.at >= last.at &&
  next.at - last.at <= MAX_READING_GAP_MS &&
  next.total >= last.total &&
  next.idle >= last.idle;

/**
 * Add one reading. A gap or counters that went backwards start a new window. Only the newest
 * reading at least one window old is kept as the baseline. No times: nothing is written.
 */
export function recordCpuReading(boardDir: string, now: Date, times: CpuTimes | undefined): void {
  if (!times) return;
  const next: CpuReading = { at: now.getTime(), idle: times.idle, total: times.total };
  if (!valid(next)) return;
  const old = readReadings(boardDir);
  const last = old.at(-1);
  const kept = last && follows(last, next) ? old.filter((r) => r.at < next.at) : [];
  const base = kept.filter((r) => r.at <= next.at - IDLE_WINDOW_MS).length - 1;
  writeReadings(boardDir, [...kept.slice(Math.max(0, base)), next]);
}

/** Begin the window again at an executor start, so each start is measured before the next. */
export function restartCpuWindow(boardDir: string, now: Date, times: CpuTimes | undefined): void {
  writeReadings(boardDir, []);
  recordCpuReading(boardDir, now, times);
}

/** The idle CPU of the last window. Never throws: a missing or broken reading measures nothing. */
export function readIdleCpu(boardDir: string, nowMs: number): IdleCpu {
  const readings = readReadings(boardDir);
  const last = readings.at(-1);
  if (!last || nowMs - last.at > MAX_READING_GAP_MS) return { percent: null };
  const base = readings.filter((r) => r.at <= last.at - IDLE_WINDOW_MS).at(-1);
  if (!base) return { percent: null, fullAt: (readings[0] as CpuReading).at + IDLE_WINDOW_MS };
  const total = last.total - base.total;
  const idle = last.idle - base.idle;
  if (!(total > 0) || idle < 0 || idle > total) return { percent: null };
  return { percent: (idle / total) * 100 };
}

/** The words `status`, the limits list and the watchdog use for the idle CPU and its limit. */
export function describeIdleCpu(idle: IdleCpu): string {
  const measured =
    idle.percent === null
      ? 'idle CPU not measured over 5 min yet'
      : `idle CPU ${idle.percent.toFixed(1)}% over 5 min`;
  return `${measured}, ${MIN_IDLE_PERCENT}% needed`;
}
