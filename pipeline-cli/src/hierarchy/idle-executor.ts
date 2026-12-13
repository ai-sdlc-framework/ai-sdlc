/**
 * Whether an executor may be sent `enqueue` (and so `/ai-sdlc:executor`) on a dispatch tick
 * (AISDLC-1592). A pane the host reports idle while a long `next-step` runs is not idle: the
 * executor refuses a second start ("this session already holds <task>") and the operator reads the
 * repeat as dispatch re-sending the task. Dispatch skips an executor with a live `next-step` under
 * it or a claim heartbeat fresher than {@link FRESH_HEARTBEAT_MS}.
 *
 * Code path: the tick's `idleExecutors` list in `cli/hierarchy.ts`, consumed by `wakeIdleExecutors`
 * in `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts`.
 *
 * @module hierarchy/idle-executor
 */

import type { InflightItem } from './inflight.js';

/** A claim heartbeat younger than this means a step is running (next-step beats every 30 s). */
export const FRESH_HEARTBEAT_MS = 2 * 60_000;

export interface IdleExecutorProbes {
  /** True when the named executor has a live `next-step` process under its pane. */
  hasLiveNextStep: (name: string) => boolean;
  now: () => Date;
}

/** True when the executor holds a live claim: a running `next-step` or a fresh heartbeat. */
export function executorLooksBusy(
  name: string,
  inflight: InflightItem[],
  probes: IdleExecutorProbes,
): boolean {
  try {
    if (probes.hasLiveNextStep(name)) return true;
  } catch {
    // an unreadable probe never blocks a wake on its own
  }
  const nowMs = probes.now().getTime();
  return inflight.some((i) => {
    if (i.workerId !== name || i.phase === 'done' || i.phase === 'aborted') return false;
    const at = i.lastHeartbeat ? Date.parse(i.lastHeartbeat) : Number.NaN;
    return Number.isFinite(at) && nowMs - at < FRESH_HEARTBEAT_MS;
  });
}
