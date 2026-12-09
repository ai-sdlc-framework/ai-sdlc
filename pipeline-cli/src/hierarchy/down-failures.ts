/**
 * AISDLC-1543: consecutive failed teardowns of a dynamic executor. The tick records a failed
 * `down` here and clears it on a success; `status` prints the error and the tick tells the planner
 * once, on the second consecutive failure, so a refusal is never retried silently forever.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Failure count that sends the planner notice (exactly once per streak). */
export const DOWN_FAILURE_NOTICE_AT = 2;

/** One executor's streak of failed downs. */
export interface DownFailure {
  count: number;
  reason: string;
}

const FILE = 'down-failures.json';

/** Every recorded streak by executor name; empty when none or unreadable. */
export function readDownFailures(boardDir: string): Record<string, DownFailure> {
  try {
    const p = path.join(boardDir, FILE);
    if (!existsSync(p)) return {};
    const raw = JSON.parse(readFileSync(p, 'utf-8')) as unknown;
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, DownFailure> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const f = v as Partial<DownFailure> | null;
      if (f && typeof f.count === 'number' && typeof f.reason === 'string') {
        out[k] = { count: f.count, reason: f.reason };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function write(boardDir: string, all: Record<string, DownFailure>): void {
  try {
    mkdirSync(boardDir, { recursive: true });
    const p = path.join(boardDir, FILE);
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(all, null, 2));
    renameSync(tmp, p);
  } catch {
    /* a bookkeeping failure must not stop the tick */
  }
}

/** Record one failed down; returns the new streak. */
export function recordDownFailure(boardDir: string, name: string, reason: string): DownFailure {
  const all = readDownFailures(boardDir);
  const next = { count: (all[name]?.count ?? 0) + 1, reason };
  all[name] = next;
  write(boardDir, all);
  return next;
}

/** Forget a streak after a successful down. */
export function clearDownFailure(boardDir: string, name: string): void {
  const all = readDownFailures(boardDir);
  if (!(name in all)) return;
  delete all[name];
  write(boardDir, all);
}
