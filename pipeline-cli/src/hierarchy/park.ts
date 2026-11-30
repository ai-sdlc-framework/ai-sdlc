/**
 * Operator park of an open task PR (AISDLC-1480).
 *
 * `cli-hierarchy park-pr <n> --reason <text>` sets `parked: { at, reason }` on `landing/<n>.json`;
 * `unpark-pr <n>` clears it. A parked PR leaves the open-PR count (DEC-0373) and the reconciler
 * takes no action on it, but it still counts toward the ceiling (DEC-0396).
 *
 * Operator-only: a hierarchy agent session (planner, dispatch, executor) is refused. That check is
 * a mistake guard on the session environment, like the dispatch-only reenter guard; the CLI cannot
 * authenticate the operator.
 */

import { acquireReconcileLock, releaseReconcileLock } from './open-pr-limit.js';
import { readLanding, writeLanding } from './reconcile.js';

/** Session env vars a hierarchy agent session carries (`up.ts`). */
const AGENT_SESSION_ENV = ['AI_SDLC_HIERARCHY_ROLE', 'AI_SDLC_HIERARCHY_SESSION'] as const;

/**
 * The refusal for a hierarchy agent caller, or undefined for the operator's shell.
 * A mistake guard, not authentication: it reads the caller's environment only.
 */
export function parkCallerRefusal(
  command: string,
  env: Record<string, string | undefined>,
): string | undefined {
  const set = AGENT_SESSION_ENV.find((k) => (env[k] ?? '').trim() !== '');
  if (set === undefined) return undefined;
  const who = env.AI_SDLC_HIERARCHY_SESSION || env.AI_SDLC_HIERARCHY_ROLE;
  return `only the operator may ${command} a PR; this is a hierarchy agent session ('${who}', ${set} is set). Ask the operator to run it from their shell.`;
}

export type ParkResult = { ok: true; pr: number; parked: boolean } | { ok: false; error: string };

/** Set or clear the park on an open task PR's landing record. */
export function setParked(
  boardDir: string,
  pr: number,
  park: { reason: string } | null,
  now: Date,
): ParkResult {
  if (park !== null && park.reason.trim() === '') {
    return { ok: false, error: '--reason <text> is required' };
  }
  if (!acquireReconcileLock(boardDir, now)) {
    return { ok: false, error: 'a reconcile pass holds the lock; retry in a moment' };
  }
  try {
    const r = readLanding(boardDir, pr);
    if (!r) return { ok: false, error: `no landing record for PR #${pr}` };
    if (r.kind !== 'task') {
      return { ok: false, error: `PR #${pr} is a ${r.kind} PR; only a task PR can be parked` };
    }
    if (r.landed) return { ok: false, error: `PR #${pr} has landed` };
    if (r.closedUnlanded) return { ok: false, error: `PR #${pr} is closed` };
    if (park === null) {
      const { parked: _drop, ...rest } = r;
      writeLanding(boardDir, rest);
      return { ok: true, pr, parked: false };
    }
    writeLanding(boardDir, { ...r, parked: { at: now.toISOString(), reason: park.reason.trim() } });
    return { ok: true, pr, parked: true };
  } finally {
    releaseReconcileLock(boardDir);
  }
}
