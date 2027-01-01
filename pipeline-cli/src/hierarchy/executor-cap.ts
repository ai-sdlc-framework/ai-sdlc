/**
 * The ephemeral-executor spawn cap (RFC-0059, AISDLC-1076): `min(executors.max, board ceiling, pacer allowance, load headroom)`.
 *
 * Load headroom follows the idle CPU of the last 5 minutes (AISDLC-1808, DEC-0696).
 *
 * `executors.max` comes from the environment (`AI_SDLC_EXECUTORS_MAX`), else `<board>/config.json`
 * `{ "executors": { "max": N } }`, else {@link DEFAULT_EXECUTORS_MAX}. The pacer allowance reads the
 * weekly pace of AISDLC-1072: over the line means 0, inside the hysteresis band (neither clearly
 * ahead nor clearly behind) means 1, clearly behind the line means no limit.
 *
 * Inside the band one extra slot exists for a repair of an open pull request (AISDLC-1997,
 * DEC-0801). `cap` counts it only while it is in use, so every reader of `cap` stays correct
 * for new work.
 */

import { existsSync, readFileSync } from 'node:fs';

import { EXECUTOR_LIMIT_FILENAME } from '../kpi/late-pr-events.js';
import { budgetStatus, type BudgetStatus } from './budget.js';
import { describeIdleCpu, MIN_IDLE_PERCENT, readIdleCpu, type IdleCpu } from './cpu-idle.js';
import { noteInterval } from './interval-log.js';
import { MIN_AVAILABLE_BYTES } from './preflight.js';
import { repairSlotOf, type RepairSlot } from './repair-slot.js';
import { readScaleCeiling } from './scale.js';
import { configPath } from './thresholds.js';
import type { ResourceSnapshot } from './types.js';

export const DEFAULT_EXECUTORS_MAX = 3;

/** The configured ceiling and where it was set: env, then config file, then the default. */
export function resolveExecutorsMaxSource(
  boardDir: string,
  env: Record<string, string | undefined> = {},
): { max: number; source: 'env' | 'file' | 'code' } {
  const fromEnv = Number(env.AI_SDLC_EXECUTORS_MAX);
  if (env.AI_SDLC_EXECUTORS_MAX !== undefined && Number.isInteger(fromEnv) && fromEnv > 0)
    return { max: fromEnv, source: 'env' };
  try {
    if (existsSync(configPath(boardDir))) {
      const doc = JSON.parse(readFileSync(configPath(boardDir), 'utf-8')) as {
        executors?: { max?: unknown };
      };
      const m = doc.executors?.max;
      if (typeof m === 'number' && Number.isInteger(m) && m > 0) return { max: m, source: 'file' };
    }
  } catch {
    /* malformed config: default */
  }
  return { max: DEFAULT_EXECUTORS_MAX, source: 'code' };
}

export function resolveExecutorsMax(
  boardDir: string,
  env: Record<string, string | undefined> = {},
): number {
  return resolveExecutorsMaxSource(boardDir, env).max;
}

/** Executors the pacer allows: 0 over the line, 1 inside the band, Infinity when clearly behind. */
export function pacerAllowance(budget: BudgetStatus | undefined): number {
  if (!budget || budget.overridden) return Number.POSITIVE_INFINITY;
  const paces = [budget.sevenDay, budget.fiveHour].filter((p) => p !== undefined);
  if (paces.some((p) => p.ahead > p.margin)) return 0;
  if (paces.some((p) => p.ahead >= -p.margin)) return 1;
  return Number.POSITIVE_INFINITY;
}

export interface ExecutorCap {
  max: number;
  /** The runtime board ceiling (AISDLC-1083); undefined when none is set. */
  ceiling?: number;
  allowance: number;
  /** Total executors the machine load leaves room for; Infinity when it was not measured. */
  headroom: number;
  /** The idle CPU the headroom used; absent when the machine was not measured. */
  idle?: IdleCpu;
  cap: number;
  /** The extra repair slot; absent unless the pacer allows one and the machine has room for two. */
  repairSlot?: RepairSlot;
  /** The input that set the cap (the first of the four holding the minimum). */
  winner: 'executors.max' | 'board ceiling' | 'pacer allowance' | 'load headroom';
}

/**
 * `min(max, ceiling, allowance, headroom)`, never below one while the pacer allowance and the
 * load headroom are above zero.
 */
export function computeCap(
  max: number,
  allowance: number,
  ceiling: number = Number.POSITIVE_INFINITY,
  headroom: number = Number.POSITIVE_INFINITY,
): number {
  if (allowance <= 0 || headroom <= 0) return 0;
  return Math.max(1, Math.min(max, ceiling, allowance, headroom));
}

/**
 * Executors the machine has room for in total: 0 when memory is under 4 GiB, else the running
 * count, plus one when the CPU was at least {@link MIN_IDLE_PERCENT} percent idle over the last
 * window. Infinity without a snapshot.
 */
export function loadHeadroom(
  snapshot: ResourceSnapshot | undefined,
  live: number,
  idle: IdleCpu = { percent: null },
): number {
  if (!snapshot) return Number.POSITIVE_INFINITY;
  if (snapshot.availableBytes !== null && snapshot.availableBytes < MIN_AVAILABLE_BYTES) return 0;
  return idle.percent !== null && idle.percent >= MIN_IDLE_PERCENT ? live + 1 : live;
}

export interface CapInputs {
  /** Machine snapshot for the load headroom; absent means no load limit. */
  resources?: ResourceSnapshot;
  /** Live dynamic executors, which the load headroom counts. */
  live?: number;
}

export function executorCap(
  boardDir: string,
  nowMs: number,
  env: Record<string, string | undefined> = {},
  budget?: BudgetStatus,
  inputs: CapInputs = {},
): ExecutorCap {
  const max = resolveExecutorsMax(boardDir, env);
  const ceiling = readScaleCeiling(boardDir)?.max;
  let b = budget;
  if (!b) {
    try {
      b = budgetStatus(boardDir, nowMs);
    } catch {
      /* unreadable usage: no pacer limit */
    }
  }
  const allowance = pacerAllowance(b);
  const idle = inputs.resources ? readIdleCpu(boardDir, nowMs) : undefined;
  const headroom = loadHeadroom(inputs.resources, inputs.live ?? 0, idle);
  const base = computeCap(max, allowance, ceiling, headroom);
  const room = Math.min(max, ceiling ?? Number.POSITIVE_INFINITY, headroom);
  const repairSlot = repairSlotOf(boardDir, allowance, room);
  const cap = repairSlot?.taskId === undefined ? base : base + 1;
  const named: [ExecutorCap['winner'], number][] = [
    ['executors.max', max],
    ['board ceiling', ceiling ?? Number.POSITIVE_INFINITY],
    ['pacer allowance', allowance],
    ['load headroom', headroom],
  ];
  const winner = (named.find(([, v]) => v <= 0) ?? named.find(([, v]) => v <= base) ?? named[0])[0];
  return {
    max,
    ...(ceiling === undefined ? {} : { ceiling }),
    allowance,
    headroom,
    ...(idle ? { idle } : {}),
    cap,
    winner,
    ...(repairSlot ? { repairSlot } : {}),
  };
}

/** Record when the limit reaches 0 and why, and when it lifts (AISDLC-1750). */
export function noteExecutorLimit(boardDir: string, c: ExecutorCap, at: Date): void {
  try {
    noteInterval(boardDir, EXECUTOR_LIMIT_FILENAME, c.cap === 0, at, `limited by ${c.winner}`);
  } catch {
    /* a failed record must not stop the spawn step */
  }
}

/** The `EXECUTOR CAP` line of `status`: the cap, all four inputs and the winner. */
export function formatExecutorCap(c: ExecutorCap): string {
  const show = (n: number): string => (Number.isFinite(n) ? String(n) : 'unlimited');
  return `EXECUTOR CAP ${c.cap} (executors.max ${c.max}, board ceiling ${c.ceiling ?? 'none'}, pacer allowance ${show(c.allowance)}, load headroom ${show(c.headroom)}${c.idle ? `, ${describeIdleCpu(c.idle)}` : ''}; limited by ${c.winner}${c.repairSlot?.taskId ? `; extra repair slot: ${c.repairSlot.taskId}` : ''})`;
}
