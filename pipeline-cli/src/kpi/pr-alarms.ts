/**
 * Per-PR flow alarms (AISDLC-1594). The aggregate KPIs cannot see one PR wasting a run, so on a
 * tick that read GitHub each open task PR in the cached snapshot (`pr-snapshot.json`) is checked
 * for three conditions, each raised once and recorded as a decision record (scope
 * `kpi-alarm:<cause>`) the way an episode is, so it can be answered or acknowledged. "Once" is
 * held by the fired keys, and by the decision catalog when the state file is lost:
 *
 *  - `late-pr`: older than the `time-to-land` target in `.ai-sdlc/kpi.yaml`. Its body lists what
 *    the board knows happened while the PR was open (AISDLC-1750). It is routed to its owner only
 *    while no listed event explains it (see `isUnexplained`), and the tick answers it `dismiss` once
 *    the PR has merged;
 *  - `push-before-verdict`: the "Review verdict" check is running while the head has no verdict
 *    record on origin and no carry-forward applies, so the check is certain to fail;
 *  - `duplicate-gate-run`: two runs of one workflow on one head sha. Not counted: a finished run
 *    whose only non-skipped job is `Detect Changes` (made while the PR was a draft, DEC-0563), or
 *    whose listed jobs were all skipped, so it did no gate work (DEC-0639).
 *    Not raised: exactly two `pull_request` runs both created within 60 s of a `ready_for_review`
 *    event, the push plus ready-flip pair `ai-sdlc-gate.yml` documents (AISDLC-1462, DEC-0562).
 *    While `gh run list` fails neither check can be made, so the alarm waits for a good read and is
 *    raised unread only after 60 minutes of failures (AISDLC-1892).
 *
 * No gh call is made per PR. The verdict probe is one `git ls-remote` per candidate head. `gh run
 * list`, the jobs of each run and the PR timeline are read only for a head whose rollup already
 * shows two runs of one check, and not again once those runs are cleared.
 * Timers and fired keys are per checkout, in `<board-dir>/kpi-alarms.json`, saved after each
 * decision so a later failure cannot lose the keys already raised (AISDLC-1668).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { requiredTierAt } from '../attestation/independence-policy.js';
import { carryForwardAtTier, headRecordMeetsTier } from '../attestation/verdict-cli.js';
import type { Runner } from '../runtime/exec.js';
import { verdictRefName } from '../attestation/verdict-record.js';
import { resolveTargetBranch } from '../steps/02-compute-branch.js';
import {
  appendDecisionEvent,
  makeDecisionOpenedEvent,
  makeKpiAlarmEventsEvent,
  makeOperatorAnsweredEvent,
  makeRoutingChangedEvent,
  withEventLogLock,
} from '../decisions/event-log.js';
import { ALARM_OPENER, listDecisions } from '../decisions/projection.js';
import {
  defaultRunner,
  nextDecisionIdDurable,
  type DurableOpts,
  type GitRunner,
} from '../decisions/remote-persist.js';
import { persistBoardDecisionLog } from '../hierarchy/decision-sync.js';
import { appendUpkeepNote } from '../hierarchy/tick-log.js';
import {
  BLOCKED_STATES,
  readObservations,
  type FlowPr,
  type Observations,
  type PrObservation,
} from './flow.js';
import {
  boardEventsFor,
  formatEventsSection,
  isUnexplained,
  type BoardEvent,
} from './late-pr-events.js';
import { classifyPr } from './pr-throughput.js';
import { loadKpiTargets } from './targets.js';

export const ALARM_STATE_FILENAME = 'kpi-alarms.json';
export const ALARM_SCOPE_PREFIX = 'kpi-alarm:';
/** A fixed list, so a repeat cause shows as a pattern in the digest. */
export const ALARM_CAUSES = ['late-pr', 'push-before-verdict', 'duplicate-gate-run'] as const;
export type AlarmCause = (typeof ALARM_CAUSES)[number];

export const VERDICT_CHECK_NAME = 'Review verdict (code PRs)';
const BY = ALARM_OPENER;
const DEFAULT_OWNER = 'operator-dispatch';
/** Fired keys older than this are forgotten, so the state file stays small. */
const FIRED_RETENTION_MS = 30 * 86_400_000;
/** How close to a `ready_for_review` event both runs of the documented pair are created. */
const READY_FLIP_WINDOW_MS = 60_000;
const DRAFT_ONLY_JOB = 'Detect Changes';
/** How long the run list may stay unreadable before a duplicate alarm is raised without it. */
const UNREAD_WAIT_MS = 60 * 60_000;

export type HeadVerdictProbe = 'present' | 'carried' | 'missing' | 'tier-short' | 'unknown';

export interface WorkflowRun {
  id: string;
  event: string;
  workflowName?: string;
  createdAt?: string;
  status?: string;
}

export interface RunJob {
  name: string;
  conclusion?: string;
}

export interface PrAlarmDeps {
  boardDir: string;
  /** Checkout that holds `.ai-sdlc/kpi.yaml` and the decision catalog. */
  workDir: string;
  now: () => Date;
  runner?: GitRunner;
  env?: NodeJS.ProcessEnv;
  /** Whether a head has a verdict record or a carried one (tests); default probes origin. */
  headVerdict?: (sha: string, pr: number) => HeadVerdictProbe | Promise<HeadVerdictProbe>;
  /** Runs of any workflow on a sha (tests); default is one `gh run list`. */
  listRuns?: (sha: string) => WorkflowRun[] | undefined;
  /** Jobs of one run (tests); default is one `gh run view`. */
  listJobs?: (runId: string) => RunJob[] | undefined;
  /** Times of the PR's `ready_for_review` events (tests); default reads the timeline. */
  readyFlips?: (pr: number) => string[] | undefined;
  /** The push that produced a head, when the manifest or event log can tell. */
  pushSource?: (pr: number, sha: string) => string | undefined;
  /** The all-state PR list the tick read; without it no alarm is closed. */
  listed?: readonly FlowPr[];
  /** When the machine booted (tests); default is now minus the uptime. */
  bootTime?: () => Date;
}

export interface PrAlarm {
  key: string;
  cause: AlarmCause;
  pr: number;
  decisionId: string;
  owner: string;
  text: string;
  /** False for a late PR the board events explain: a log entry, not a request for an answer. */
  routed: boolean;
}

export interface PrAlarmResult {
  alarms: PrAlarm[];
  /** Late-pr records answered `dismiss` because their PR merged. */
  closed: { pr: number; decisionId: string; text: string }[];
  /** Earlier log entries routed to their owner this tick. */
  routed: { pr: number; decisionId: string; owner: string; text: string }[];
}

interface AlarmState {
  /** Alarm key to the time it fired. */
  fired: Record<string, string>;
  /** Duplicate key to the run ids found to be no waste, so they are not read again. */
  cleared: Record<string, { ids: string; at: string }>;
  /** Duplicate key to the first failed read of its run list since the last good one. */
  unread: Record<string, string>;
}

interface RollupCheck {
  name?: string;
  workflowName?: string;
  status?: string;
  detailsUrl?: string;
}

const isTask = (p: FlowPr): boolean => classifyPr(p.headRefName) === 'task';

function readState(boardDir: string): AlarmState {
  try {
    const s = JSON.parse(readFileSync(path.join(boardDir, ALARM_STATE_FILENAME), 'utf-8'));
    return { fired: s.fired ?? {}, cleared: s.cleared ?? {}, unread: s.unread ?? {} };
  } catch {
    return { fired: {}, cleared: {}, unread: {} };
  }
}

function writeState(boardDir: string, state: AlarmState): void {
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(path.join(boardDir, ALARM_STATE_FILENAME), JSON.stringify(state) + '\n');
}

function snapshotPrs(boardDir: string): FlowPr[] {
  try {
    const snap = JSON.parse(readFileSync(path.join(boardDir, 'pr-snapshot.json'), 'utf-8'));
    return Array.isArray(snap.prs) ? (snap.prs as FlowPr[]) : [];
  } catch {
    return [];
  }
}

const rollupOf = (p: FlowPr): RollupCheck[] =>
  Array.isArray(p.statusCheckRollup) ? (p.statusCheckRollup as RollupCheck[]) : [];

const runIdOf = (c: RollupCheck): string | undefined =>
  /\/actions\/runs\/(\d+)/.exec(c.detailsUrl ?? '')?.[1];

const running = (c: RollupCheck): boolean => c.status !== undefined && c.status !== 'COMPLETED';

const fmtHours = (h: number): string => `${Math.round(h * 100) / 100}h`;

/** Seconds in each blocked state, from the observation of the PR (empty when unobserved). */
export function blockedTimes(o: PrObservation | undefined): string {
  if (!o) return 'no per-state time observed';
  return BLOCKED_STATES.map((s) => `${s} ${fmtHours(o.seconds[s] / 3600)}`).join(', ');
}

/** Origin has the verdict ref, or an earlier verdict carries forward; the default probe. */
function defaultHeadVerdict(
  deps: PrAlarmDeps,
): (sha: string, pr: number) => Promise<HeadVerdictProbe> {
  const run = deps.runner ?? defaultRunner;
  return async (sha, pr) => {
    const cwd = deps.workDir;
    const ls = run('git', ['ls-remote', 'origin', verdictRefName(sha)], { cwd, env: deps.env });
    if (ls.status !== 0) return 'unknown';
    const asyncRunner: Runner = async (cmd, args, o) => {
      const r = run(cmd, args, { cwd: o?.cwd ?? cwd, env: deps.env });
      return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
    };
    const target = `origin/${resolveTargetBranch(cwd)}`;
    // AISDLC-1933.1: a record below the base policy's tier is not a review.
    const requiredTier = () => requiredTierAt(asyncRunner, cwd, target);
    if (ls.stdout.trim()) {
      const tier = await requiredTier();
      if (tier === null) return 'unknown';
      return (await headRecordMeetsTier(asyncRunner, cwd, sha, tier)) ? 'present' : 'tier-short';
    }
    // The carry-forward replay needs the head's commits and the merge-base with the target.
    const fetched = run('git', ['fetch', 'origin', `refs/pull/${pr}/head`], { cwd, env: deps.env });
    if (fetched.status !== 0) return 'unknown';
    const base = run('git', ['merge-base', target, sha], { cwd, env: deps.env });
    if (base.status !== 0 || !base.stdout.trim()) return 'unknown';
    const carried = await carryForwardAtTier(
      asyncRunner,
      cwd,
      base.stdout.trim(),
      pr,
      // An unreadable policy is read as `none` here: a head with no record at all still alarms.
      (await requiredTier()) ?? 'none',
      sha,
    );
    return carried ? 'carried' : 'missing';
  };
}

function defaultListRuns(deps: PrAlarmDeps): (sha: string) => WorkflowRun[] | undefined {
  const run = deps.runner ?? defaultRunner;
  return (sha) => {
    const r = run(
      'gh',
      [
        'run',
        'list',
        '--commit',
        sha,
        '--limit',
        '50',
        '--json',
        'databaseId,event,workflowName,createdAt,status',
      ],
      { cwd: deps.workDir, env: deps.env },
    );
    if (r.status !== 0) return undefined;
    try {
      return (JSON.parse(r.stdout) as (Omit<WorkflowRun, 'id'> & { databaseId: number })[]).map(
        ({ databaseId, ...x }) => ({ ...x, id: String(databaseId) }),
      );
    } catch {
      return undefined;
    }
  };
}

function defaultListJobs(deps: PrAlarmDeps): (runId: string) => RunJob[] | undefined {
  const run = deps.runner ?? defaultRunner;
  return (runId) => {
    const r = run('gh', ['run', 'view', runId, '--json', 'jobs'], {
      cwd: deps.workDir,
      env: deps.env,
    });
    if (r.status !== 0) return undefined;
    try {
      const { jobs } = JSON.parse(r.stdout) as { jobs?: RunJob[] };
      return Array.isArray(jobs) ? jobs : undefined;
    } catch {
      return undefined;
    }
  };
}

function defaultReadyFlips(deps: PrAlarmDeps): (pr: number) => string[] | undefined {
  const run = deps.runner ?? defaultRunner;
  return (pr) => {
    const r = run(
      'gh',
      [
        'api',
        `repos/{owner}/{repo}/issues/${pr}/timeline`,
        '--paginate',
        '--jq',
        '.[] | select(.event == "ready_for_review") | .created_at',
      ],
      { cwd: deps.workDir, env: deps.env },
    );
    return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : undefined;
  };
}

interface DuplicateVerdict {
  /** `clear` is no waste; `wait` is a run too young to tell from a draft run; `unread` is no run list. */
  verdict: 'alarm' | 'clear' | 'wait' | 'unread';
  detail: string;
}

/** Whether the runs of one workflow on one head repeat gate work, and each run for the body. */
function judgeDuplicate(deps: PrAlarmDeps, pr: number, sha: string, ids: string[]) {
  const runs = (deps.listRuns ?? defaultListRuns(deps))(sha);
  if (!runs) {
    const detail = `${ids.length} runs: ${ids.map((id) => `run ${id}`).join('; ')}. Event and action not read: \`gh run list\` failed`;
    return { verdict: 'unread', detail } satisfies DuplicateVerdict;
  }
  const listJobs = deps.listJobs ?? defaultListJobs(deps);
  const found = ids.map((id) => {
    const run = runs.find((x) => x.id === id);
    const jobs = listJobs(id);
    const ran = jobs?.filter((j) => j.conclusion !== 'skipped');
    const onlyDetect = ran?.length === 1 && ran[0].name === DRAFT_ONLY_JOB;
    const allSkipped = !!jobs?.length && ran?.length === 0;
    // A run still going has not listed the jobs that wait on detect.
    const finished = run?.status === undefined || run.status === 'completed';
    return {
      id,
      run,
      jobsRead: jobs !== undefined,
      draft: onlyDetect && finished,
      skipped: allSkipped && finished,
      young: onlyDetect && !finished,
    };
  });
  const counted = found.filter((f) => !f.draft && !f.skipped);
  if (counted.length < 2) return { verdict: 'clear', detail: '' } satisfies DuplicateVerdict;
  if (counted.some((f) => f.young)) {
    return { verdict: 'wait', detail: '' } satisfies DuplicateVerdict;
  }
  const flips = (deps.readyFlips ?? defaultReadyFlips(deps))(pr);
  const near = (createdAt: string | undefined, flip: string): boolean =>
    Math.abs(Date.parse(createdAt ?? '') - Date.parse(flip)) <= READY_FLIP_WINDOW_MS;
  const pair = counted.length === 2 && counted.every((f) => f.run?.event === 'pull_request');
  if (pair && flips?.some((t) => counted.every((f) => near(f.run?.createdAt, t)))) {
    return { verdict: 'clear', detail: '' } satisfies DuplicateVerdict;
  }
  // GitHub does not record the action of a run; the ready flip is what can be told about it.
  const actionOf = (run: WorkflowRun): string => {
    if (run.event !== 'pull_request') return 'none';
    if (!flips) return 'not read, the PR timeline was unreadable';
    return flips.some((t) => near(run.createdAt, t))
      ? 'ready_for_review or synchronize, next to a ready flip'
      : 'opened, synchronize or reopened, no ready flip within 60s';
  };
  const named = found.map((f) => {
    if (!f.run) return `run ${f.id} (event and action not read: not in \`gh run list\`)`;
    const notes = [
      `event ${f.run.event}`,
      `action ${actionOf(f.run)}`,
      ...(f.run.createdAt ? [`created ${f.run.createdAt}`] : []),
      ...(f.draft ? ['draft run, not counted'] : []),
      ...(f.skipped ? ['all jobs skipped, not counted'] : []),
      ...(f.jobsRead ? [] : ['jobs unreadable']),
    ];
    return `run ${f.id} (${notes.join('; ')})`;
  });
  const detail = `${counted.length} runs: ${named.join(', ')}`;
  return { verdict: 'alarm', detail } satisfies DuplicateVerdict;
}

interface Candidate {
  key: string;
  cause: AlarmCause;
  pr: number;
  summary: string;
  body: string;
  /** A catalog decision of this cause whose summary starts so is this alarm. */
  summaryPrefix: string;
  /** False when the board events explain the alarm; absent is routed. */
  routed?: boolean;
}

const bootTimeOf = (deps: PrAlarmDeps): Date =>
  deps.bootTime?.() ?? new Date(deps.now().getTime() - os.uptime() * 1000);

const eventsOf = (deps: PrAlarmDeps, p: FlowPr, until: Date): BoardEvent[] =>
  boardEventsFor({
    boardDir: deps.boardDir,
    branch: p.headRefName,
    openedAt: p.createdAt,
    until,
    bootTime: bootTimeOf(deps),
  });

/**
 * Duplicate runs of a workflow on a head, from the rollup: one entry per workflow that has a check
 * with two run ids, holding the run ids of all such checks.
 */
function duplicateRuns(p: FlowPr): { workflow: string; ids: string[] }[] {
  const byCheck = new Map<string, Set<string>>();
  for (const c of rollupOf(p)) {
    const id = runIdOf(c);
    if (!id) continue;
    const k = `${c.workflowName ?? ''}\u0000${c.name ?? ''}`;
    (byCheck.get(k) ?? byCheck.set(k, new Set()).get(k)!).add(id);
  }
  const byWorkflow = new Map<string, Set<string>>();
  for (const [k, ids] of byCheck) {
    if (ids.size < 2) continue;
    const workflow = k.split('\u0000')[0] || k.split('\u0000')[1];
    const all = byWorkflow.get(workflow) ?? new Set<string>();
    byWorkflow.set(workflow, new Set([...all, ...ids]));
  }
  return [...byWorkflow].map(([workflow, ids]) => ({ workflow, ids: [...ids] }));
}

async function candidates(
  deps: PrAlarmDeps,
  prs: readonly FlowPr[],
  obs: Observations | undefined,
  state: AlarmState,
  lateAfterHours: number | undefined,
): Promise<Candidate[]> {
  const now = deps.now();
  const out: Candidate[] = [];
  const headVerdict = deps.headVerdict ?? defaultHeadVerdict(deps);
  for (const p of prs) {
    if (p.number === undefined || !isTask(p)) continue;
    const sha = p.headRefOid ?? '';
    const o = obs?.prs[String(p.number)];
    const ageH = (now.getTime() - Date.parse(p.createdAt)) / 3_600_000;
    if (
      lateAfterHours !== undefined &&
      ageH > lateAfterHours &&
      !state.fired[`late-pr/${p.number}`]
    ) {
      const events = eventsOf(deps, p, now);
      out.push({
        routed: isUnexplained(events, now, lateAfterHours),
        key: `late-pr/${p.number}`,
        cause: 'late-pr',
        pr: p.number,
        summary: `PR #${p.number} is open ${fmtHours(ageH)}, past the time-to-land target ${lateAfterHours}h`,
        summaryPrefix: `PR #${p.number} is open `,
        body: `PR #${p.number} (${p.headRefName}) opened ${p.createdAt}; age ${fmtHours(ageH)}, time-to-land target ${lateAfterHours}h.\nTime in each blocked state: ${blockedTimes(o)}.\n${formatEventsSection(events, p.isDraft === true)}`,
      });
    }
    if (!sha || p.isDraft) continue;
    const verdictCheck = rollupOf(p).find((c) => c.name === VERDICT_CHECK_NAME && running(c));
    const vKey = `push-before-verdict/${p.number}/${sha}`;
    const probe = verdictCheck && !state.fired[vKey] ? await headVerdict(sha, p.number) : undefined;
    if (verdictCheck && (probe === 'missing' || probe === 'tier-short')) {
      const why =
        probe === 'missing'
          ? `refs/ai-sdlc/verdicts/${sha} does not exist on origin and no earlier verdict carries forward`
          : `the record at refs/ai-sdlc/verdicts/${sha} is below the required independence tier`;
      const source = deps.pushSource?.(p.number, sha) ?? 'unknown';
      const summary = `PR #${p.number} head ${sha.slice(0, 9)} was pushed before it had a review verdict; the "Review verdict" check will fail`;
      out.push({
        key: vKey,
        cause: 'push-before-verdict',
        pr: p.number,
        summary,
        summaryPrefix: summary,
        body: `PR #${p.number} (${p.headRefName}) head ${sha}: the "${VERDICT_CHECK_NAME}" check is ${verdictCheck.status}, ${why}.\nPush that caused it: ${source}.`,
      });
    }
    for (const d of duplicateRuns(p)) {
      const dKey = `duplicate-gate-run/${p.number}/${sha}/${d.workflow}`;
      const ids = [...d.ids].sort().join(',');
      if (state.fired[dKey] || state.cleared[dKey]?.ids === ids) continue;
      const { verdict, detail } = judgeDuplicate(deps, p.number, sha, d.ids);
      if (verdict === 'unread') {
        const since = (state.unread[dKey] ??= now.toISOString());
        if (now.getTime() - Date.parse(since) < UNREAD_WAIT_MS) continue;
      } else {
        delete state.unread[dKey];
        if (verdict === 'clear') state.cleared[dKey] = { ids, at: now.toISOString() };
        if (verdict !== 'alarm') continue;
      }
      const summary = `PR #${p.number} ran ${d.workflow} twice on head ${sha.slice(0, 9)}`;
      out.push({
        key: dKey,
        cause: 'duplicate-gate-run',
        pr: p.number,
        summary,
        summaryPrefix: summary,
        body: `PR #${p.number} (${p.headRefName}) head ${sha}: workflow ${d.workflow} has ${detail}.`,
      });
    }
  }
  return out;
}

/** Whether the catalog holds this alarm's decision, in any lifecycle. */
function inCatalog(workDir: string, c: Candidate): boolean {
  const scope = `${ALARM_SCOPE_PREFIX}${c.cause}`;
  return listDecisions({ workDir }).decisions.some(
    (d) => d.metadata.scope === scope && d.spec.summary.startsWith(c.summaryPrefix),
  );
}

/**
 * Every open late-pr record (AISDLC-1750): answered `dismiss` once its PR has merged, else routed to
 * its owner once, when the board events no longer explain it. The merge record is the evidence.
 */
function settleLatePrAlarms(
  deps: PrAlarmDeps,
  owner: string,
  targetHours: number | undefined,
  result: PrAlarmResult,
): void {
  const { workDir } = deps;
  const scope = `${ALARM_SCOPE_PREFIX}late-pr`;
  const openRecords = () =>
    listDecisions({ workDir }).decisions.filter(
      (d) => d.metadata.scope === scope && d.status.lifecycle === 'open',
    );
  // Merged per PR: the listed entry wins, but it carries no `isDraft`, so the snapshot keeps it.
  const byNumber = new Map(snapshotPrs(deps.boardDir).map((p) => [p.number, p]));
  for (const p of deps.listed ?? []) byNumber.set(p.number, { ...byNumber.get(p.number), ...p });
  for (const record of openRecords()) {
    const decisionId = record.metadata.id;
    const pr = Number(/^PR #(\d+) /.exec(record.spec.summary)?.[1]);
    const p = byNumber.get(pr);
    if (!p) continue;
    try {
      withEventLogLock({ workDir }, () => {
        // Another tick may have settled it while this one waited for the lock.
        const current = openRecords().find((d) => d.metadata.id === decisionId);
        if (!current) return;
        const now = deps.now();
        if (p.mergedAt) {
          const events = eventsOf(deps, p, new Date(p.mergedAt));
          const ageH = (Date.parse(p.mergedAt) - Date.parse(p.createdAt)) / 3_600_000;
          const kinds = [...new Set(events.map((e) => e.kind))].join(', ') || 'none listed';
          const text = `PR #${pr} merged at ${p.mergedAt}, ${fmtHours(ageH)} after it opened; board events: ${kinds}.`;
          appendDecisionEvent(
            makeKpiAlarmEventsEvent({ decisionId, events, closing: true, by: BY, now }),
            { workDir },
          );
          appendDecisionEvent(
            makeOperatorAnsweredEvent({
              decisionId,
              chosenOptionId: 'dismiss',
              rationale: text,
              contextRef: `pr:${pr}`,
              by: BY,
              now,
            }),
            { workDir },
          );
          result.closed.push({ pr, decisionId, text });
          return;
        }
        const closed = p.state === 'CLOSED';
        if (closed || targetHours === undefined || current.status.escalationTier) return;
        const events = eventsOf(deps, p, now);
        if (!isUnexplained(events, now, targetHours)) return;
        const tier = owner === 'planner' ? 'design' : 'operational';
        const reason = events.length
          ? `PR #${pr} is still open ${targetHours}h after the last listed board event ended`
          : `PR #${pr} is open and no board event explains it`;
        appendDecisionEvent(
          makeKpiAlarmEventsEvent({
            decisionId,
            events,
            draft: p.isDraft === true,
            by: BY,
            now,
          }),
          { workDir },
        );
        appendDecisionEvent(
          makeRoutingChangedEvent({
            decisionId,
            fromTier: tier,
            toTier: tier,
            reason,
            by: BY,
            now,
          }),
          { workDir },
        );
        result.routed.push({ pr, decisionId, owner, text: reason });
      });
    } catch (err) {
      appendUpkeepNote(
        deps.boardDir,
        `[kpi-alarms] ${decisionId} not settled: ${(err as Error).message}`,
        deps.now(),
      );
    }
  }
}

/** Run once per tick that read GitHub. The caller contains its failures. */
export async function runPrAlarmTick(deps: PrAlarmDeps): Promise<PrAlarmResult> {
  const result: PrAlarmResult = { alarms: [], closed: [], routed: [] };
  const load = loadKpiTargets(deps.workDir);
  const target = load.status === 'ok' ? load.targets['time-to-land'] : undefined;
  const owner = target?.owner ?? DEFAULT_OWNER;
  const state = readState(deps.boardDir);
  const stateRead = JSON.stringify(state);
  const now = deps.now();
  const raw = await candidates(
    deps,
    snapshotPrs(deps.boardDir),
    readObservations(deps.boardDir),
    state,
    target?.target,
  );
  // One decision per key per tick.
  const found = [...new Map(raw.map((c) => [c.key, c])).values()].filter(
    (c) => !state.fired[c.key],
  );
  const { workDir, runner, env } = deps;
  const durable: DurableOpts = { workDir, runner, env };
  for (const c of found) {
    try {
      // Catalog check and append under one lock, so two ticks cannot both open the key.
      const id = withEventLogLock({ workDir }, () => {
        if (inCatalog(workDir, c)) return undefined;
        const decisionId = nextDecisionIdDurable(durable);
        appendDecisionEvent(
          makeDecisionOpenedEvent({
            decisionId,
            source: 'ad-hoc',
            scope: `${ALARM_SCOPE_PREFIX}${c.cause}`,
            summary: c.summary,
            body: `${c.body}\nowner ${owner};`,
            reversible: true,
            options: [
              { id: 'mitigate', description: 'The owner records a cause and a mitigation' },
              { id: 'dismiss', description: 'The condition is expected or already resolved' },
            ],
            recommendedOptionId: 'mitigate',
            recommendationReason:
              'An alarm that fired needs a recorded cause before it can be dismissed.',
            ...(c.routed === false
              ? {}
              : {
                  escalation: {
                    route: 'operational' as const,
                    taskId: `${ALARM_SCOPE_PREFIX}${c.cause}`,
                    parked: false,
                  },
                }),
            by: BY,
            now,
          }),
          { workDir },
        );
        return decisionId;
      });
      state.fired[c.key] = now.toISOString();
      writeState(deps.boardDir, state);
      if (id === undefined) continue;
      result.alarms.push({
        key: c.key,
        cause: c.cause,
        pr: c.pr,
        decisionId: id,
        owner,
        text: c.summary,
        routed: c.routed !== false,
      });
    } catch (err) {
      // The key stays unfired, so the next tick tries again.
      appendUpkeepNote(
        deps.boardDir,
        `[kpi-alarms] ${c.key} not raised: ${(err as Error).message}`,
        now,
      );
    }
  }
  const cutoff = now.getTime() - FIRED_RETENTION_MS;
  for (const [k, at] of Object.entries(state.fired)) {
    if (Date.parse(at) < cutoff) delete state.fired[k];
  }
  for (const [k, c] of Object.entries(state.cleared)) {
    if (Date.parse(c.at) < cutoff) delete state.cleared[k];
  }
  for (const [k, since] of Object.entries(state.unread)) {
    if (Date.parse(since) < cutoff) delete state.unread[k];
  }
  if (JSON.stringify(state) !== stateRead) writeState(deps.boardDir, state);
  settleLatePrAlarms(deps, owner, target?.target, result);
  if (result.alarms.length + result.closed.length + result.routed.length > 0) {
    persistBoardDecisionLog({ ...durable, boardDir: deps.boardDir });
  }
  return result;
}

/** Progress lines for the tick: one per alarm, and the per-cause counts. */
export function formatPrAlarms(r: PrAlarmResult): string[] {
  const lines = r.alarms.map((a) =>
    a.routed
      ? `kpi alarm ${a.cause}: ${a.text} (${a.decisionId}, owner ${a.owner})`
      : `kpi alarm ${a.cause}: ${a.text} (${a.decisionId}, logged; board events explain it, no answer needed)`,
  );
  if (r.alarms.length > 0) {
    lines.push(
      `kpi alarms by cause: ${formatCauseCounts(countCauses(r.alarms.map((a) => a.cause)))}`,
    );
  }
  return [
    ...lines,
    ...r.closed.map((c) => `kpi alarm late-pr closed: ${c.text} (${c.decisionId} dismissed)`),
    ...r.routed.map(
      (x) => `kpi alarm late-pr unexplained: ${x.text} (${x.decisionId}, owner ${x.owner})`,
    ),
  ];
}

export function countCauses(causes: readonly string[]): Record<AlarmCause, number> {
  const out = { 'late-pr': 0, 'push-before-verdict': 0, 'duplicate-gate-run': 0 };
  for (const c of causes) if (c in out) out[c as AlarmCause] += 1;
  return out;
}

export const formatCauseCounts = (c: Record<AlarmCause, number>): string =>
  ALARM_CAUSES.map((k) => `${k} ${c[k]}`).join(', ');
