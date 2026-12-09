/**
 * Mitigations for an open KPI breach episode (RFC-0063 phase 4, AISDLC-1534).
 *
 * Dispatch alone may take exactly two actions (OQ-1), each appended to the episode with the PRs it
 * touched. Everything else goes to the planner as a request in the episode record. Dispatch never
 * pauses claims (OQ-3): it asks, and the planner may set the existing board hold. Nothing in this
 * module or in the episode tick sets or lifts the hold. This list is separate from the gap
 * watchdog's repair catalogue (AISDLC-1526).
 */
import type {
  Decision,
  KpiAcknowledgedEvent,
  KpiMitigationEvent,
} from '../decisions/decision-record.js';
import { appendDecisionEvent, makeKpiMitigationEvent } from '../decisions/event-log.js';
import { isClosedLifecycle, listDecisions, projectDecision } from '../decisions/projection.js';
import { resolveGateRunId } from '../hierarchy/gate-run.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { KPI_SCOPE } from './episode-view.js';

/** The two actions dispatch may take on its own. A test pins this list. */
export const MITIGATION_ACTIONS = ['reorder-repair-queue', 'rerun-failed-check'] as const;
export type MitigationAction = (typeof MITIGATION_ACTIONS)[number];

/** What dispatch asks of the planner. */
export const PLANNER_REQUESTS = ['split', 'reprioritise', 'pause'] as const;
export type PlannerRequest = (typeof PLANNER_REQUESTS)[number];

const BY = 'operator-dispatch';
const EXTERNAL = 'external-dependency';

export type MitigationResult =
  { ok: true; event: KpiMitigationEvent } | { ok: false; reason: string };

const isAction = (v: string): v is MitigationAction =>
  (MITIGATION_ACTIONS as readonly string[]).includes(v);
const isRequest = (v: string): v is PlannerRequest =>
  (PLANNER_REQUESTS as readonly string[]).includes(v);

const mitigationEvents = (d: Decision): KpiMitigationEvent[] =>
  d.decisionLog.filter((e): e is KpiMitigationEvent => e.type === 'kpi-mitigation');

/** The cause the owner last recorded for the episode, or undefined while it has none. */
export function recordedCause(d: Decision): string | undefined {
  return d.decisionLog
    .filter((e): e is KpiAcknowledgedEvent => e.type === 'kpi-acknowledged')
    .at(-1)?.cause;
}

/** Why the episode cannot take a mitigation, or undefined when it is an open KPI episode. */
function episodeProblem(id: string, d: Decision | null): string | undefined {
  if (d === null) return `decision not found: ${id}`;
  if (!d.metadata.scope.startsWith(KPI_SCOPE)) {
    return `${id} is not a KPI episode (scope ${d.metadata.scope})`;
  }
  if (isClosedLifecycle(d.status.lifecycle))
    return `${id} is closed; mitigations apply to an open episode`;
  return undefined;
}

const prRef = (n: number): string => `#${n}`;
const headRef = (n: number, head: string): string => `#${n}@${head}`;

/** Every `#pr@head` an episode has already re-run, over all episodes. */
function rerunHeads(all: readonly Decision[]): Set<string> {
  const out = new Set<string>();
  for (const d of all) {
    for (const e of mitigationEvents(d)) {
      if (e.kind === 'action' && e.action === 'rerun-failed-check')
        e.prs.forEach((p) => out.add(p));
    }
  }
  return out;
}

export interface ActionInput {
  workDir: string;
  episodeId: string;
  action: string;
  /** PR numbers the action touches. */
  prs: readonly number[];
  /** Required for a re-run: the PR head the failed check ran on. */
  headSha?: string;
  now?: Date;
}

/**
 * Append one action to the episode. Refuses an id outside the closed list, an episode that is
 * closed, a re-run when the cause is an external dependency, and a second re-run on the same head.
 * This records only; {@link rerunFailedCheck} also runs the check again.
 */
export function recordMitigationAction(input: ActionInput): MitigationResult {
  const { workDir, episodeId, action } = input;
  if (!isAction(action)) {
    return {
      ok: false,
      reason: `unknown action ${action}; allowed: ${MITIGATION_ACTIONS.join(', ')}`,
    };
  }
  const d = projectDecision(episodeId, { workDir });
  const problem = episodeProblem(episodeId, d);
  if (problem) return { ok: false, reason: problem };
  if (input.prs.length === 0) return { ok: false, reason: 'at least one PR is required' };
  let prs = input.prs.map(prRef);
  if (action === 'rerun-failed-check') {
    if (recordedCause(d!) === EXTERNAL) {
      return {
        ok: false,
        reason: `${episodeId} has the cause ${EXTERNAL}; a failed check is not re-run for a dependency limit`,
      };
    }
    if (!input.headSha || input.prs.length !== 1) {
      return { ok: false, reason: 'a re-run names exactly one PR and its head sha' };
    }
    const ref = headRef(input.prs[0] as number, input.headSha);
    if (rerunHeads(listDecisions({ workDir }).decisions).has(ref)) {
      return {
        ok: false,
        reason: `${ref} was already re-run once; a second failure on the same head is not re-run`,
      };
    }
    prs = [ref];
  }
  const event = makeKpiMitigationEvent({
    decisionId: episodeId,
    kind: 'action',
    action,
    prs,
    by: BY,
    ...(input.now ? { now: input.now } : {}),
  });
  appendDecisionEvent(event, { workDir });
  return { ok: true, event };
}

/**
 * Re-run the failed required check of one PR head, once. The head is recorded on the episode
 * before the run starts, so a failed `gh` call never frees a second attempt. No wait, no spacing.
 */
export function rerunFailedCheck(
  input: Omit<ActionInput, 'action' | 'prs'> & { pr: number; headSha: string },
  run: CommandRunner,
  cwd: string,
): MitigationResult {
  const runId = resolveGateRunId(run, cwd, input.headSha);
  if (runId === undefined) return { ok: false, reason: `no gate run found for ${input.headSha}` };
  const recorded = recordMitigationAction({
    ...input,
    action: 'rerun-failed-check',
    prs: [input.pr],
  });
  if (!recorded.ok) return recorded;
  const r = run('gh', ['run', 'rerun', runId, '--failed'], { cwd });
  if (r.status !== 0) {
    return {
      ok: false,
      reason: `gh run rerun failed (the head stays recorded): ${(r.stderr ?? '').trim()}`,
    };
  }
  return recorded;
}

export interface RequestInput {
  workDir: string;
  episodeId: string;
  kind: string;
  text: string;
  prs?: readonly number[];
  now?: Date;
}

/** Append a request for the planner to the episode. A pause is refused for an external dependency. */
export function recordPlannerRequest(input: RequestInput): MitigationResult {
  const { workDir, episodeId, kind } = input;
  if (!isRequest(kind)) {
    return {
      ok: false,
      reason: `unknown request ${kind}; allowed: ${PLANNER_REQUESTS.join(', ')}`,
    };
  }
  const d = projectDecision(episodeId, { workDir });
  const problem = episodeProblem(episodeId, d);
  if (problem) return { ok: false, reason: problem };
  if (input.text.trim() === '') return { ok: false, reason: 'the request needs text' };
  if (kind === 'pause' && recordedCause(d!) === EXTERNAL) {
    return {
      ok: false,
      reason: `${episodeId} has the cause ${EXTERNAL}; a pause is not requested for a dependency limit`,
    };
  }
  const event = makeKpiMitigationEvent({
    decisionId: episodeId,
    kind: 'request',
    action: kind,
    prs: (input.prs ?? []).map(prRef),
    text: input.text.trim(),
    by: BY,
    ...(input.now ? { now: input.now } : {}),
  });
  appendDecisionEvent(event, { workDir });
  return { ok: true, event };
}

/** The request lines still to reach the planner, with their episode and request event. */
export function pendingPlannerRequests(
  decisions: readonly Decision[],
): { decisionId: string; request: KpiMitigationEvent }[] {
  const out: { decisionId: string; request: KpiMitigationEvent }[] = [];
  for (const d of decisions) {
    if (!d.metadata.scope.startsWith(KPI_SCOPE) || isClosedLifecycle(d.status.lifecycle)) continue;
    const events = mitigationEvents(d);
    const delivered = new Set(events.filter((e) => e.kind === 'delivered').map((e) => e.requestTs));
    for (const request of events) {
      if (request.kind === 'request' && !delivered.has(request.ts)) {
        out.push({ decisionId: d.metadata.id, request });
      }
    }
  }
  return out;
}

/** The planner message for one request. A pause names the hold the planner may set. */
export function plannerRequestText(decisionId: string, r: KpiMitigationEvent): string {
  const prs = r.prs.length ? ` (PRs ${r.prs.join(', ')})` : '';
  const head = `KPI episode ${decisionId}: dispatch asks the planner to ${r.action}${prs}: ${r.text ?? ''}`;
  return r.action === 'pause'
    ? `${head}. If you agree, set the board hold yourself with the episode id in the reason: cli-hierarchy hold --reason "${decisionId}: <why>". Dispatch does not pause claims.`
    : head;
}

/**
 * Send each pending request to the planner once. A request is marked delivered only after the
 * notifier returned; a notifier that throws leaves it pending for the next tick.
 */
export function deliverPlannerRequests(opts: {
  workDir: string;
  notify: (text: string) => void;
  now?: Date;
}): { delivered: string[]; failed: string[] } {
  const result = { delivered: [] as string[], failed: [] as string[] };
  for (const { decisionId, request } of pendingPlannerRequests(
    listDecisions({ workDir: opts.workDir }).decisions,
  )) {
    const label = `${decisionId} ${request.action}`;
    try {
      opts.notify(plannerRequestText(decisionId, request));
    } catch {
      result.failed.push(label);
      continue;
    }
    appendDecisionEvent(
      makeKpiMitigationEvent({
        decisionId,
        kind: 'delivered',
        action: request.action,
        requestTs: request.ts,
        by: BY,
        ...(opts.now ? { now: opts.now } : {}),
      }),
      { workDir: opts.workDir },
    );
    result.delivered.push(label);
  }
  return result;
}

/** PR numbers to repair first while episodes are open: the reorder action's PRs, oldest first. */
export function repairFirstPrs(decisions: readonly Decision[]): number[] {
  const out = new Set<number>();
  for (const d of decisions) {
    if (!d.metadata.scope.startsWith(KPI_SCOPE) || isClosedLifecycle(d.status.lifecycle)) continue;
    for (const e of mitigationEvents(d)) {
      if (e.kind !== 'action' || e.action !== 'reorder-repair-queue') continue;
      for (const p of e.prs) {
        const n = Number.parseInt(/^#(\d+)/.exec(p)?.[1] ?? '', 10);
        if (Number.isFinite(n)) out.add(n);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** Facts with the listed PRs first (in that order); the rest keep their order. */
export function orderRepairFirst<T extends { prNumber: number }>(
  facts: readonly T[],
  first: readonly number[] | undefined,
): readonly T[] {
  if (!first || first.length === 0) return facts;
  const rank = new Map(first.map((n, i) => [n, i]));
  const front = facts
    .filter((f) => rank.has(f.prNumber))
    .sort((a, b) => (rank.get(a.prNumber) as number) - (rank.get(b.prNumber) as number));
  return [...front, ...facts.filter((f) => !rank.has(f.prNumber))];
}

/** {@link repairFirstPrs} over the checkout's decision log; empty when it cannot be read. */
export function openEpisodeRepairFirst(workDir: string): number[] {
  try {
    return repairFirstPrs(listDecisions({ workDir }).decisions);
  } catch {
    return [];
  }
}
