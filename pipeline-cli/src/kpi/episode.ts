/**
 * KPI breach episodes (RFC-0063 phase 2, AISDLC-1532). On a dispatch tick that read GitHub, each
 * KPI with a target in `.ai-sdlc/kpi.yaml` is compared with it. Past target for `breachAfter`
 * opens one decision record with scope `kpi:<name>`; within target for `window` closes it. The
 * record is shared: the tick reads origin/main and the decisions-sync branch before it opens or
 * closes one. An episode only records: nothing reads it to refuse a claim, a merge or a push.
 * A record closed by anything but the tick's recovery (an answer, a supersede, a withdrawal) is
 * followed by a new one only after the KPI has read within target since that closure.
 *
 * Accountability (AISDLC-1533): an opening or reopening yields one `wake` for the dispatch model,
 * which records the cause and mitigations (`cli-decisions kpi-ack`); an episode still without one
 * when its acknowledgement window ends yields one more `wake` and a notice for the operator. A
 * reopen that is the third in 7 days yields a notice too. Each fires once. The tick only reports
 * them: the host prompts the model and sends the notices.
 *
 * Timers are per checkout, in `<board-dir>/kpi-breach.json`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Decision, DecisionEvent } from '../decisions/decision-record.js';
import {
  appendDecisionEvent,
  eventContentHash,
  makeDecisionOpenedEvent,
  makeDecisionWithdrawnEvent,
  makeSupersededEvent,
  readDecisionEvents,
  withEventLogLock,
} from '../decisions/event-log.js';
import { foldDecisionEvents, isClosedLifecycle } from '../decisions/projection.js';
import {
  nextDecisionIdDurable,
  remoteScopedDecisionEvents,
  type DurableOpts,
} from '../decisions/remote-persist.js';
import { persistBoardDecisionLog } from '../hierarchy/decision-sync.js';
import { readHold } from '../hierarchy/hold.js';
import { classifyBlockedState, type FlowPr, type FlowReport } from './flow.js';
import { classifyPr } from './pr-throughput.js';
import { describeLargestStage } from './stages.js';
import {
  BREACH_STATE_FILENAME,
  isAcknowledged,
  isTickRecovery,
  recoveryReasonPrefix,
} from './episode-view.js';
import {
  DEFAULT_ACKNOWLEDGE_WITHIN,
  durationMs,
  loadKpiTargets,
  type KpiTargetName,
  type KpiTargets,
} from './targets.js';

export const KPI_SCOPE_PREFIX = 'kpi:';
export { BREACH_STATE_FILENAME };
/** KPIs that can breach (OQ-6). Landings per day is not a KPI and closed-unmerged never breaches. */
export const BREACHABLE_KPIS = ['time-to-land', 'open-task-prs', 'landing-ratio'] as const;
type BreachableKpi = (typeof BREACHABLE_KPIS)[number];
const SERIES_LENGTH = 48;
const BY = 'operator-dispatch';

export interface KpiEpisodeTickDeps {
  boardDir: string;
  /** Checkout that holds `.ai-sdlc/kpi.yaml` and the decision catalog. */
  workDir: string;
  now: () => Date;
  report: FlowReport;
  /** The all-state PR list the tick read. */
  listed: readonly FlowPr[];
  /**
   * Whether this tick runs in the dispatch host, which can prompt its model. A scheduler tick holds
   * its wakes in the state file, and the next host tick returns them (default true).
   */
  deliverWakes?: boolean;
  /** git/gh runner and environment for the catalog (tests). */
  runner?: DurableOpts['runner'];
  env?: NodeJS.ProcessEnv;
}

/** Reopens in this many days, at this count or more, go to the operator. */
export const REOPEN_ESCALATION_COUNT = 3;
export const REOPEN_ESCALATION_DAYS = 7;

/** What a pending acknowledgement and a wake both carry. */
export interface KpiWakeFacts {
  kpi: KpiTargetName;
  decisionId: string;
  owner: string;
  /** The reading that is past target, and the target. */
  reading: string;
  target: string;
  /** The PRs that drive the breach. */
  prs: string[];
  /** When the acknowledgement window ends (ISO). */
  ackBy: string;
  reopenOf?: string;
}

/** One prompt for the dispatch model: the only events that wake it. */
export interface KpiWake extends KpiWakeFacts {
  kind: 'opened' | 'reopened' | 'unacknowledged';
}

/** One message for the operator channel; `key` is stable per episode and reason. */
export interface KpiNotice {
  key: string;
  text: string;
}

export interface KpiEpisodeTickResult {
  /** Prompts for the dispatch model this tick; see {@link KpiWake}. */
  wakes: KpiWake[];
  /** Messages for the operator channel this tick (AISDLC-1528). */
  notices: KpiNotice[];
  /** Closing notices for the planner (AISDLC-1534); one per closed episode. */
  plannerNotices: KpiNotice[];
  opened: { kpi: KpiTargetName; decisionId: string; reopenOf?: string }[];
  closed: { kpi: KpiTargetName; decisionId: string; recoveryHours: number }[];
  duplicates: { kpi: KpiTargetName; decisionId: string; duplicateOf: string }[];
  /** An invalid targets file, set only when the error changed. */
  configError?: string;
}

interface KpiState {
  pastSince?: string;
  withinSince?: string;
  /** Newest within-target reading; kept when the KPI goes past target again. */
  lastWithinAt?: string;
  /** One reading per UTC hour, newest last. */
  series: { at: string; value: string }[];
}

interface BreachState {
  configError?: string;
  /** Episodes this checkout opened that have no acknowledgement yet, by decision id. */
  pending?: Record<string, KpiWakeFacts>;
  /** Wakes a scheduler tick produced, for the next host tick. */
  queuedWakes?: KpiWake[];
  kpis: Partial<Record<BreachableKpi, KpiState>>;
}

interface Reading {
  /** Undefined when there is no data: neither timer moves. */
  past?: boolean;
  value: string;
}

const f2 = (n: number): number => Math.round(n * 100) / 100;

function read(kpi: BreachableKpi, targets: KpiTargets, r: FlowReport): Reading | undefined {
  if (kpi === 'time-to-land') {
    const t = targets[kpi];
    if (!t) return undefined;
    const v = r.timeToLand.p90Hours;
    if (v === null) return { value: 'no landed PRs' };
    return { past: v > t.target, value: `p90 ${f2(v)}h` };
  }
  if (kpi === 'open-task-prs') {
    const t = targets[kpi];
    if (!t) return undefined;
    const { count, oldestAgeHours } = r.openTaskPrs;
    return {
      past: count > t.target.count || (oldestAgeHours ?? 0) > t.target.oldestAgeHours,
      value: `${count} open, oldest ${f2(oldestAgeHours ?? 0)}h`,
    };
  }
  const t = targets[kpi];
  if (!t) return undefined;
  const { landed, opened } = r.landingRatio;
  if (opened === 0) return { value: `${landed}/0` };
  return {
    past: landed / opened < t.target,
    value: `${landed}/${opened} = ${f2(landed / opened)}`,
  };
}

/** The PRs that drive a breach: the oldest open task PRs and, for time to land, the slowest landed. */
export function drivingPrs(
  kpi: KpiTargetName,
  openPrs: readonly FlowPr[],
  listed: readonly FlowPr[],
  now: Date,
): string[] {
  const task = (p: FlowPr): boolean => classifyPr(p.headRefName) === 'task';
  const hoursBetween = (from: string, to: number): number =>
    f2((to - Date.parse(from)) / 3_600_000);
  const out = openPrs
    .filter(task)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(0, 5)
    .map(
      (p) =>
        `open #${p.number} ${p.headRefName}: ${classifyBlockedState(p) ?? 'DRAFT'}, age ${hoursBetween(p.createdAt, now.getTime())}h`,
    );
  if (kpi === 'time-to-land') {
    const since = now.getTime() - 7 * 86_400_000;
    out.push(
      ...listed
        .filter((p) => task(p) && p.mergedAt && Date.parse(p.mergedAt) >= since)
        .map((p) => ({ p, h: hoursBetween(p.createdAt, Date.parse(p.mergedAt!)) }))
        .sort((a, b) => b.h - a.h)
        .slice(0, 5)
        .map(({ p, h }) => `landed #${p.number} ${p.headRefName}: took ${h}h`),
    );
  }
  return out;
}

function snapshotPrs(boardDir: string, listed: readonly FlowPr[]): readonly FlowPr[] {
  try {
    const snap = JSON.parse(readFileSync(path.join(boardDir, 'pr-snapshot.json'), 'utf-8'));
    if (Array.isArray(snap.prs)) return snap.prs as FlowPr[];
  } catch {
    /* fall back to the listed PRs */
  }
  return listed.filter((p) => p.state === 'OPEN');
}

function readState(boardDir: string): BreachState {
  try {
    const s = JSON.parse(readFileSync(path.join(boardDir, BREACH_STATE_FILENAME), 'utf-8'));
    return { ...s, kpis: s.kpis ?? {} } as BreachState;
  } catch {
    return { kpis: {} };
  }
}

function writeState(boardDir: string, state: BreachState): void {
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(path.join(boardDir, BREACH_STATE_FILENAME), JSON.stringify(state) + '\n');
}

/**
 * Local events plus the remote ones. Where both open the same id, the remote opening wins: the
 * local one lost the race for that number and was never pushed.
 */
function mergedDecisions(workDir: string, remote: readonly DecisionEvent[]): Decision[] {
  const hash = (e: DecisionEvent): string => eventContentHash(JSON.stringify(e));
  const remoteHashes = new Set(remote.map(hash));
  const remoteOpened = new Set(
    remote.filter((e) => e.type === 'decision-opened').map((e) => e.decisionId),
  );
  const local = readDecisionEvents({ workDir }).events.filter(
    (e) =>
      !remoteHashes.has(hash(e)) &&
      !(e.type === 'decision-opened' && remoteOpened.has(e.decisionId)),
  );
  return [...foldDecisionEvents([...remote, ...local]).values()];
}

const byAge = (a: Decision, b: Decision): number =>
  a.metadata.created.localeCompare(b.metadata.created) ||
  a.metadata.id.localeCompare(b.metadata.id);

/** Open episodes of one KPI, oldest first. */
function openEpisodes(all: readonly Decision[], kpi: KpiTargetName): Decision[] {
  return all
    .filter(
      (d) =>
        d.metadata.scope === `${KPI_SCOPE_PREFIX}${kpi}` && !isClosedLifecycle(d.status.lifecycle),
    )
    .sort(byAge);
}

const CLOSING_EVENTS: readonly DecisionEvent['type'][] = [
  'operator-answered',
  'overridden',
  'auto-expired',
  'superseded',
  'decision-withdrawn',
];

const closedAt = (d: Decision): number =>
  Date.parse(d.decisionLog.find((e) => CLOSING_EVENTS.includes(e.type))?.ts ?? d.metadata.updated);

/** The most recently closed episode of one KPI. Duplicates of another episode do not count. */
function lastClosedEpisode(all: readonly Decision[], kpi: KpiTargetName): Decision | undefined {
  const episodes = all.filter((d) => d.metadata.scope === `${KPI_SCOPE_PREFIX}${kpi}`);
  const ids = new Set(episodes.map((d) => d.metadata.id));
  return episodes
    .filter((d) => isClosedLifecycle(d.status.lifecycle) && !ids.has(d.status.supersededBy ?? ''))
    .sort((a, b) => closedAt(a) - closedAt(b) || byAge(a, b))
    .at(-1);
}

/** Whether a breach after `previous` is a new one, not the breach that record was opened for. */
function recoveredSince(previous: Decision, state: KpiState): boolean {
  // The tick closes as recovered only after a full window within target, on any checkout.
  if (isTickRecovery(previous)) return true;
  return state.lastWithinAt !== undefined && Date.parse(state.lastWithinAt) >= closedAt(previous);
}

function openRecord(
  deps: KpiEpisodeTickDeps,
  kpi: BreachableKpi,
  targets: KpiTargets,
  state: KpiState,
  previous: Decision | undefined,
  remote: readonly DecisionEvent[],
): { id: string; prs: string[] } | undefined {
  const { workDir, runner, env } = deps;
  const target = targets[kpi]!;
  const now = deps.now();
  const prs = drivingPrs(kpi, snapshotPrs(deps.boardDir, deps.listed), deps.listed, now);
  const body = [
    `KPI ${kpi} has been past its target since ${state.pastSince} (breachAfter ${target.breachAfter}).`,
    `Target: ${JSON.stringify(target.target)}; owner ${target.owner}; closes after ${target.window} within target.`,
    ...(previous ? [`Reopen of ${previous.metadata.id}.`] : []),
    `Series: ${state.series.map((s) => `${s.at} ${s.value}`).join('; ')}.`,
    ...(kpi === 'time-to-land' && deps.report.timeToLand.stages
      ? [describeLargestStage(deps.report.timeToLand.stages)]
      : []),
    `Driving PRs: ${prs.length ? prs.join('; ') : 'none'}.`,
  ].join('\n');
  // Allocate and append under one lock so two ticks cannot open two records.
  return withEventLogLock({ workDir }, () => {
    if (openEpisodes(mergedDecisions(workDir, remote), kpi).length > 0) return undefined;
    const id = nextDecisionIdDurable({ workDir, runner, env });
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId: id,
        source: 'ad-hoc',
        scope: `${KPI_SCOPE_PREFIX}${kpi}`,
        summary: `KPI ${kpi} past target: ${state.series.at(-1)?.value}${previous ? ' (reopened)' : ''}`,
        body,
        reversible: true,
        options: [
          { id: 'mitigate', description: 'The owner records a cause and a mitigation' },
          { id: 'recovered', description: 'The KPI is back within target' },
        ],
        ...(previous ? { contextRef: previous.metadata.id } : {}),
        recommendedOptionId: 'mitigate',
        recommendationReason:
          'The KPI is past its target, so the owner records a cause and a mitigation.',
        escalation: { route: 'operational', taskId: `${KPI_SCOPE_PREFIX}${kpi}`, parked: false },
        by: BY,
        now,
      }),
      { workDir },
    );
    return { id, prs };
  });
}

/** Run once per tick that read GitHub. The caller contains its failures. */
export function runKpiEpisodeTick(deps: KpiEpisodeTickDeps): KpiEpisodeTickResult {
  const result: KpiEpisodeTickResult = {
    wakes: [],
    notices: [],
    plannerNotices: [],
    opened: [],
    closed: [],
    duplicates: [],
  };
  const load = loadKpiTargets(deps.workDir);
  if (load.status === 'absent') return result;
  const state = readState(deps.boardDir);
  if (load.status === 'invalid') {
    if (state.configError !== load.error) result.configError = load.error;
    writeState(deps.boardDir, { ...state, configError: load.error });
    return result;
  }
  delete state.configError;
  const { targets } = load;
  const now = deps.now();
  const nowIso = now.toISOString();
  const elapsed = (since: string): number => now.getTime() - Date.parse(since);

  const due: { kpi: BreachableKpi; kpiState: KpiState; past: boolean }[] = [];
  for (const kpi of BREACHABLE_KPIS) {
    const reading = read(kpi, targets, deps.report);
    if (!reading) continue;
    const s: KpiState = state.kpis[kpi] ?? { series: [] };
    state.kpis[kpi] = s;
    const hour = nowIso.slice(0, 13);
    s.series = [
      ...s.series.filter((x) => !x.at.startsWith(hour)),
      { at: nowIso, value: reading.value },
    ].slice(-SERIES_LENGTH);
    if (reading.past === undefined) continue;
    if (reading.past) {
      delete s.withinSince;
      s.pastSince ??= nowIso;
      if (elapsed(s.pastSince) >= durationMs(targets[kpi]!.breachAfter)) {
        due.push({ kpi, kpiState: s, past: true });
      }
    } else {
      delete s.pastSince;
      s.withinSince ??= nowIso;
      s.lastWithinAt = nowIso;
      if (elapsed(s.withinSince) >= durationMs(targets[kpi]!.window)) {
        due.push({ kpi, kpiState: s, past: false });
      }
    }
  }
  if (due.length === 0) {
    checkAcknowledgements(deps, state, result);
    return finish(deps, state, result);
  }

  const { workDir, runner, env } = deps;
  const remote = remoteScopedDecisionEvents({ workDir, runner, env }, KPI_SCOPE_PREFIX);
  // Without the remote view an open episode could be missed; the next tick tries again.
  if (!remote.ok) return finish(deps, state, result);
  const all = mergedDecisions(workDir, remote.events);

  for (const kpi of BREACHABLE_KPIS) {
    const [oldest, ...newer] = openEpisodes(all, kpi);
    for (const dup of newer) {
      appendDecisionEvent(
        makeSupersededEvent({
          decisionId: dup.metadata.id,
          supersededBy: oldest.metadata.id,
          reason: `duplicate of ${oldest.metadata.id}: one open episode per KPI`,
          by: BY,
          now,
        }),
        { workDir },
      );
      result.duplicates.push({
        kpi,
        decisionId: dup.metadata.id,
        duplicateOf: oldest.metadata.id,
      });
    }
  }

  for (const { kpi, kpiState, past } of due) {
    const oldest = openEpisodes(all, kpi).at(0);
    if (past) {
      if (oldest) continue;
      const previous = lastClosedEpisode(all, kpi);
      if (previous && !recoveredSince(previous, kpiState)) continue;
      const opened = openRecord(deps, kpi, targets, kpiState, previous, remote.events);
      if (opened) {
        const decisionId = opened.id;
        result.opened.push({
          kpi,
          decisionId,
          ...(previous ? { reopenOf: previous.metadata.id } : {}),
        });
        const target = targets[kpi]!;
        const facts: KpiWakeFacts = {
          kpi,
          decisionId,
          owner: target.owner,
          reading: kpiState.series.at(-1)?.value ?? 'unknown',
          target: JSON.stringify(target.target),
          prs: opened.prs,
          ackBy: new Date(
            now.getTime() + durationMs(target.acknowledgeWithin ?? DEFAULT_ACKNOWLEDGE_WITHIN),
          ).toISOString(),
          ...(previous ? { reopenOf: previous.metadata.id } : {}),
        };
        result.wakes.push({ kind: previous ? 'reopened' : 'opened', ...facts });
        (state.pending ??= {})[decisionId] = facts;
        if (previous) {
          const since = now.getTime() - REOPEN_ESCALATION_DAYS * 86_400_000;
          const reopens =
            1 +
            all.filter(
              (d) =>
                d.metadata.scope === `${KPI_SCOPE_PREFIX}${kpi}` &&
                d.spec.contextRef !== undefined &&
                Date.parse(d.metadata.created) >= since,
            ).length;
          if (reopens >= REOPEN_ESCALATION_COUNT) {
            result.notices.push({
              key: `kpi-reopen/${decisionId}`,
              text: `KPI ${kpi} episode ${decisionId} reopened ${reopens} times in ${REOPEN_ESCALATION_DAYS} days (owner ${target.owner}); reading ${facts.reading}, target ${facts.target}`,
            });
          }
        }
      }
      continue;
    }
    if (!oldest) continue;
    // A record opened by another checkout after this one saw recovery waits a window of its own.
    const opened = Date.parse(oldest.metadata.created);
    const from = Math.max(Date.parse(kpiState.withinSince!), opened);
    if (now.getTime() - from < durationMs(targets[kpi]!.window)) continue;
    const recoveryHours = f2((from - opened) / 3_600_000);
    appendDecisionEvent(
      makeDecisionWithdrawnEvent({
        decisionId: oldest.metadata.id,
        reason: `${recoveryReasonPrefix(kpi)}${new Date(from).toISOString()}, ${recoveryHours}h after the episode opened; within target for ${targets[kpi]!.window} (closed ${nowIso}).`,
        by: BY,
        now,
      }),
      { workDir },
    );
    result.closed.push({ kpi, decisionId: oldest.metadata.id, recoveryHours });
    // AISDLC-1534: the tick never lifts the hold; it tells the planner when one still names the episode.
    const hold = readHold(deps.boardDir);
    const named = hold?.reason.includes(oldest.metadata.id) === true;
    result.plannerNotices.push({
      key: `kpi-closed/${oldest.metadata.id}`,
      text: `KPI ${kpi} episode ${oldest.metadata.id} closed, recovered after ${recoveryHours}h.${
        named
          ? ` The board hold "${hold!.reason}" (set by ${hold!.by}) names this episode and is still set; lift it with cli-hierarchy resume if it is no longer needed.`
          : ''
      }`,
    });
  }
  if (result.opened.length + result.closed.length + result.duplicates.length > 0) {
    persistBoardDecisionLog({ workDir, runner, env, boardDir: deps.boardDir });
  }
  checkAcknowledgements(deps, state, result);
  return finish(deps, state, result);
}

/** Hand the wakes to a host tick, or queue them from a scheduler tick; save the state. */
function finish(
  deps: KpiEpisodeTickDeps,
  state: BreachState,
  result: KpiEpisodeTickResult,
): KpiEpisodeTickResult {
  if (deps.deliverWakes === false) {
    state.queuedWakes = [...(state.queuedWakes ?? []), ...result.wakes];
    result.wakes = [];
  } else if (state.queuedWakes?.length) {
    result.wakes = [...state.queuedWakes, ...result.wakes];
    delete state.queuedWakes;
  }
  writeState(deps.boardDir, state);
  return result;
}

/**
 * An episode this checkout opened whose window has ended: if it is still open and has no
 * acknowledgement, wake the model once more and notice the operator, once. The pending entry is
 * dropped either way, so nothing fires twice. The remote catalog is read only when one is due.
 */
function checkAcknowledgements(
  deps: KpiEpisodeTickDeps,
  state: BreachState,
  result: KpiEpisodeTickResult,
): void {
  const pending = state.pending ?? {};
  const nowMs = deps.now().getTime();
  const ended = Object.entries(pending).filter(([, p]) => Date.parse(p.ackBy) <= nowMs);
  if (ended.length === 0) return;
  const { workDir, runner, env } = deps;
  const remote = remoteScopedDecisionEvents({ workDir, runner, env }, KPI_SCOPE_PREFIX);
  // Without the remote view an acknowledgement could be missed; the next tick tries again.
  if (!remote.ok) return;
  const all = mergedDecisions(workDir, remote.events);
  for (const [id, p] of ended) {
    delete pending[id];
    const d = all.find((x) => x.metadata.id === id);
    if (!d || isClosedLifecycle(d.status.lifecycle) || isAcknowledged(d)) continue;
    result.wakes.push({ kind: 'unacknowledged', ...p });
    result.notices.push({
      key: `kpi-unacknowledged/${id}`,
      text: `KPI ${p.kpi} episode ${id} has no recorded cause or mitigation; the acknowledgement window ended ${p.ackBy} (owner ${p.owner}); reading ${p.reading}, target ${p.target}`,
    });
  }
}

/** Progress lines for the tick. */
export function formatKpiEpisodes(r: KpiEpisodeTickResult): string[] {
  return [
    ...(r.configError ? [`kpi targets invalid, no episode evaluated: ${r.configError}`] : []),
    ...r.opened.map(
      (o) =>
        `kpi ${o.kpi}: episode ${o.decisionId} opened${o.reopenOf ? ` (reopen of ${o.reopenOf})` : ''}`,
    ),
    ...r.closed.map(
      (c) => `kpi ${c.kpi}: episode ${c.decisionId} closed, recovered after ${c.recoveryHours}h`,
    ),
    ...r.wakes.map((w) => `kpi ${w.kpi}: model woken for ${w.decisionId} (${w.kind})`),
    ...r.notices.map((n) => `kpi: operator notified (${n.key})`),
    ...r.duplicates.map(
      (d) => `kpi ${d.kpi}: ${d.decisionId} closed as a duplicate of ${d.duplicateOf}`,
    ),
  ];
}
