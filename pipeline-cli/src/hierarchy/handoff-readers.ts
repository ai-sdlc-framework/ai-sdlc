/**
 * Marker readers of the hand-off table (RFC-0064, AISDLC-1523). Each reader takes the board and the clock
 * and returns what is pending in one hand-off, with the time it became pending (null when the marker does
 * not record one; the run then carries the first-seen time from the previous report). Pure reads: no
 * reader creates a directory, writes a file, sends a message or starts a process, so a run changes the
 * board only through the report files.
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { describeMetric, isCrossed, readDiskReport } from './disk-report.js';
import path from 'node:path';

import { budgetStatus } from './budget.js';
import { parseBrief } from './brief-format.js';
import { readLoopState } from './dispatch-loop.js';
import {
  controlConfigDir,
  controlServiceJobInstalled,
  readServiceState,
  serviceStateFilePath,
  SERVICE_STALE_MS,
} from './control-registry.js';
import { VERSION_BEHIND_MS, readUpdateState, versionGap } from './self-update-state.js';
import { HOST_WARNINGS_FILE, hostWarningDetail, readOpenHostWarnings } from './host-warnings.js';
import { readPermissionBlocked } from './permission-blocked.js';
import { executorCap, pacerAllowance } from './executor-cap.js';
import { hostTickStale } from './host-liveness.js';
import { judgmentLiveness } from './judgment-liveness.js';
import { readHold } from './hold.js';
import { holdIsFuture } from './hold-until.js';
import { listLanding, type LandingRecord } from './reconcile.js';
import type { ResourceSnapshot } from './types.js';
import { isFilingBranch } from './filing-branches.js';
import { isValidTaskId } from './validate.js';
import { lastErrors } from '../telemetry/task-errors.js';
import {
  checkEligibility,
  DEFAULT_HEARTBEAT_STALE_MS,
  isOnBoard,
  loadEligibilityContext,
  readInflightManifest,
} from '../dispatch/board.js';
import { readRoster } from './roster.js';
import type { PrLifecycleConfig } from './pr-lifecycle-config.js';
import { SWEEP_STATUS_FILE } from '../steps/00-sweep.js';
import { tierEnteredAt } from '../decisions/escalation-chain.js';
import { listDecisions } from '../decisions/projection.js';
import { isClassCScope } from '../decisions/escalation-precheck.js';
import { decisionLedgerRel } from '../decisions/evidence-ledger.js';
import { readResearchRecord } from '../decisions/research-request.js';
import { unreadTierNotices } from '../decisions/tier-notices.js';
import { readSessionRegistry } from './registry.js';
import { parseReviewerSetModeYaml } from '../steps/reviewer-set.js';
import { STAGED_RUN_DIR, type StagedDispatchRecord } from '../review-staged/run-store.js';
import { readRosterChecked } from './roster.js';

/** One thing waiting in a hand-off. */
export interface PendingItem {
  id: string;
  /** When it became pending (ISO); null when the marker does not say. */
  since: string | null;
  detail?: string;
}

/** What a reader may look at. */
export interface WatchdogContext {
  boardDir: string;
  now: Date;
  /** The repository the board belongs to, when known (`<root>/.ai-sdlc/dispatch`). */
  repoRoot?: string;
  config: PrLifecycleConfig;
  /** Machine load, without starting a process. */
  resources: () => ResourceSnapshot;
  isAlive: (pid: number) => boolean;
  env: Record<string, string | undefined>;
}

/** The cap input the report names, and the account usage state. */
export function capAndUsage(ctx: WatchdogContext): {
  cap: ReturnType<typeof executorCap>;
  usage: string;
  load: ResourceSnapshot;
  queued: number;
  inflight: number;
} {
  const load = ctx.resources();
  const inflight = listIds(ctx.boardDir, 'inflight').length;
  let budget: ReturnType<typeof budgetStatus>;
  try {
    budget = budgetStatus(ctx.boardDir, ctx.now.getTime());
  } catch {
    budget = undefined;
  }
  const cap = executorCap(ctx.boardDir, ctx.now.getTime(), ctx.env, budget, {
    resources: load,
    live: inflight,
  });
  const allowance = pacerAllowance(budget);
  const usage = !budget
    ? 'unknown'
    : budget.overridden
      ? 'overridden'
      : allowance <= 0
        ? 'over pace'
        : allowance === 1
          ? 'near pace'
          : 'under pace';
  return { cap, usage, load, queued: listIds(ctx.boardDir, 'queue').length, inflight };
}

const MANIFEST = '.dispatch.json';

function names(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function listIds(boardDir: string, sub: 'queue' | 'inflight'): string[] {
  return names(path.join(boardDir, sub))
    .filter((f) => f.endsWith(MANIFEST) && !f.startsWith('CANARY-'))
    .map((f) => f.slice(0, -MANIFEST.length));
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

function mtimeIso(file: string): string | null {
  try {
    return new Date(statSync(file).mtimeMs).toISOString();
  } catch {
    return null;
  }
}

interface VerdictFile {
  taskId?: string;
  outcome?: string;
  cause?: string;
  completedAt?: string;
}

interface BoardVerdict {
  taskId: string;
  sub: 'done' | 'failed';
  file: string;
  since: string | null;
  verdict: VerdictFile;
}

/** Every verdict file in `done/` and `failed/`, with the time it was written. */
function verdictFiles(boardDir: string): BoardVerdict[] {
  const out: BoardVerdict[] = [];
  for (const sub of ['done', 'failed'] as const) {
    for (const f of names(path.join(boardDir, sub))) {
      const m = /^(.+?)\.(verdict|diagnostic)\.json$/.exec(f);
      if (!m || !isValidTaskId(m[1]!) || m[1]!.startsWith('CANARY-')) continue;
      const file = path.join(boardDir, sub, f);
      const verdict = readJson<VerdictFile>(file) ?? {};
      const at = verdict.completedAt && Number.isFinite(Date.parse(verdict.completedAt));
      out.push({
        taskId: m[1]!,
        sub,
        file,
        since: at ? (verdict.completedAt as string) : mtimeIso(file),
        verdict,
      });
    }
  }
  return out;
}

interface EscalationFile {
  taskId?: string;
  message?: string;
  createdAt?: string;
  lastSeenAt?: string;
  answeredAt?: string;
  failureRecord?: Record<string, unknown> | null;
}

interface OpenEscalationEntry {
  name: string;
  taskId: string;
  since: string | null;
  body: EscalationFile;
}

function timeOf(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
}

/**
 * #3646: the time of the failed attempt an escalation reports, or undefined when the file is not a
 * failure report. Only escalations whose message names the task's failure count: a question that
 * carries an earlier failure record as background must stay open. A successful, delivered, done,
 * iterate-needed or blocked recorded outcome is not a failed attempt. The recorded failure time is
 * preferred; the file's creation time is the fallback for older records.
 */
function failedAttemptAt(body: EscalationFile, taskId: string): number | undefined {
  const message = body.message;
  if (typeof message !== 'string' || !message.startsWith(`${taskId} failed (`)) return undefined;
  const record = body.failureRecord;
  if (!record || typeof record !== 'object' || Array.isArray(record)) return undefined;
  if (typeof record.taskId === 'string' && record.taskId !== taskId) return undefined;
  const outcome = record.outcome;
  if (
    outcome === 'success' ||
    outcome === 'delivered' ||
    outcome === 'done' ||
    outcome === 'iterate-needed' ||
    outcome === 'blocked'
  ) {
    return undefined;
  }
  return timeOf(record.completedAt) ?? timeOf(body.createdAt);
}

/** The latest successful verdict for a task completed strictly after `afterMs`. */
function successfulRetry(
  boardDir: string,
  taskId: string,
  afterMs: number,
): { completedAt: string; at: number; file: string } | undefined {
  if (!isValidTaskId(taskId.toUpperCase())) return undefined;
  const file = path.join('done', `${taskId}.verdict.json`);
  const verdict = readJson<VerdictFile>(path.join(boardDir, file));
  if (!verdict || verdict.outcome !== 'success') return undefined;
  if (verdict.taskId !== undefined && verdict.taskId !== taskId) return undefined;
  const at = timeOf(verdict.completedAt);
  if (at === undefined || at <= afterMs) return undefined;
  return { completedAt: verdict.completedAt as string, at, file };
}

/** Whether another failed attempt for the task sits between this failure and its retry's success. */
function interveningFailure(
  boardDir: string,
  entries: OpenEscalationEntry[],
  entry: OpenEscalationEntry,
  failureAt: number,
  successAt: number,
): boolean {
  const dir = path.join(boardDir, 'escalations');
  const seen = new Set<string>();
  const consider = (name: string, body: EscalationFile, otherTaskId: string): boolean => {
    if (name === entry.name) return false;
    seen.add(name);
    if (otherTaskId !== entry.taskId) return false;
    const at = failedAttemptAt(body, otherTaskId);
    return at !== undefined && at > failureAt && at < successAt;
  };
  for (const other of entries) {
    if (consider(other.name, other.body, other.taskId)) return true;
  }
  // Answered escalations still record failures that happened before a retry.
  for (const f of names(dir)) {
    if (seen.has(f) || f === entry.name || f.startsWith('.')) continue;
    if (!f.endsWith('.json') || !f.startsWith(`${entry.taskId}-`)) continue;
    const body = readJson<EscalationFile>(path.join(dir, f)) ?? {};
    if (consider(f, body, body.taskId ?? f.replace(/-\d+\.json$/, ''))) return true;
  }
  for (const suffix of ['.verdict.json', '.diagnostic.json']) {
    const record = readJson<VerdictFile>(path.join(boardDir, 'failed', `${entry.taskId}${suffix}`));
    const at = timeOf(record?.completedAt);
    if (at !== undefined && at > failureAt && at < successAt) return true;
  }
  return false;
}

/**
 * #3646: a failed attempt is superseded only by a later successful retry for that task with no
 * other failed attempt in between. The success must be strictly after the latest time the
 * escalation was seen (`lastSeenAt` when a repeat was folded into it, else `createdAt`). The retry
 * need not be merged or completed on main; the task id and timestamps are checked together with
 * the specific failure record.
 */
function retryResolution(
  boardDir: string,
  entries: OpenEscalationEntry[],
  entry: OpenEscalationEntry,
): { completedAt: string; file: string } | undefined {
  const failureAt = failedAttemptAt(entry.body, entry.taskId);
  if (failureAt === undefined) return undefined;
  const created = timeOf(entry.body.createdAt) ?? Number.NEGATIVE_INFINITY;
  const lastSeen = timeOf(entry.body.lastSeenAt) ?? Number.NEGATIVE_INFINITY;
  const seen = Math.max(created, lastSeen);
  const afterMs = seen > failureAt ? seen : failureAt;
  const retry = successfulRetry(boardDir, entry.taskId, afterMs);
  if (!retry) return undefined;
  if (interveningFailure(boardDir, entries, entry, failureAt, retry.at)) return undefined;
  return retry;
}

/** Unanswered escalation files: no `answeredAt` and no `<name>.answered` marker beside them. */
function openEscalations(
  boardDir: string,
  root?: string,
  markAnswered = false,
): { name: string; taskId: string; since: string | null }[] {
  const dir = path.join(boardDir, 'escalations');
  const all = names(dir);
  const present = new Set(all);
  const entries: OpenEscalationEntry[] = [];
  const answer = (name: string, reason: string): void => {
    if (!markAnswered) return;
    try {
      writeFileSync(path.join(dir, `${name.slice(0, -'.json'.length)}.answered`), reason, 'utf-8');
    } catch {
      // read-only board: the file is still not reported
    }
  };
  for (const f of all.filter((n) => n.endsWith('.json') && !n.startsWith('.'))) {
    // AISDLC-1697: the marker is checked first; answered files pile up and reading them is slow.
    if (present.has(`${f.slice(0, -'.json'.length)}.answered`)) continue;
    const body = readJson<EscalationFile>(path.join(dir, f)) ?? {};
    if (body.answeredAt) continue;
    const taskId = body.taskId ?? f.replace(/-\d+\.json$/, '');
    if (root && isValidTaskId(taskId.toUpperCase()) && completedOnDisk(root, taskId)) {
      // AISDLC-1551: the task is completed on main, so the escalation is moot; record why.
      answer(f, `task ${taskId} is completed on main (backlog/completed)\n`);
      continue;
    }
    const at = body.createdAt && Number.isFinite(Date.parse(body.createdAt));
    entries.push({
      name: f,
      taskId,
      since: at ? (body.createdAt as string) : mtimeIso(path.join(dir, f)),
      body,
    });
  }
  const out: { name: string; taskId: string; since: string | null }[] = [];
  for (const entry of entries) {
    const retry = retryResolution(boardDir, entries, entry);
    if (retry) {
      // #3646: preserve the escalation file; record why it is superseded beside it.
      answer(
        entry.name,
        `task ${entry.taskId} failed attempt resolved by successful retry at ${retry.completedAt} (${retry.file})\n`,
      );
      continue;
    }
    out.push({ name: entry.name, taskId: entry.taskId, since: entry.since });
  }
  return out;
}

/** Brief to queue: a brief names tasks that are not on the board. */
export function readBriefToQueue(ctx: WatchdogContext): PendingItem[] {
  const dir = path.join(ctx.boardDir, 'briefs');
  const out: PendingItem[] = [];
  for (const f of names(dir).filter((n) => n.endsWith('.md'))) {
    const file = path.join(dir, f);
    const ids = parseBrief(readFileSync(file, 'utf8'))
      .entries.map((e) => e.task)
      .filter(isValidTaskId);
    const missing = ids.filter((id) => !isOnBoard(ctx.boardDir, id));
    if (missing.length > 0) {
      out.push({ id: f, since: mtimeIso(file), detail: `not on the board: ${missing.join(', ')}` });
    }
  }
  return out;
}

interface ClaimableManifest {
  taskId: string;
  dispatchedAt?: string;
  noClaimBefore?: string;
  after?: string[];
  blockedBy?: string;
  ruling?: { until?: string };
  sequenceGroup?: string;
  fixesPr?: number;
}

/** Queued manifests a claim could take now: past `noClaimBefore` and passing the eligibility rules. */
function claimableQueue(ctx: WatchdogContext): Array<{ id: string; m: ClaimableManifest }> {
  const eligibility = loadEligibilityContext(ctx.boardDir);
  const out: Array<{ id: string; m: ClaimableManifest }> = [];
  for (const id of listIds(ctx.boardDir, 'queue')) {
    const m = readJson<ClaimableManifest>(path.join(ctx.boardDir, 'queue', `${id}${MANIFEST}`));
    if (!m) continue;
    if (m.noClaimBefore && Date.parse(m.noClaimBefore) > ctx.now.getTime()) continue;
    // `checkEligibility` takes the whole manifest; the fields above are the ones its rules read.
    if (!checkEligibility(m as Parameters<typeof checkEligibility>[0], eligibility).eligible) {
      continue;
    }
    out.push({ id, m });
  }
  return out;
}

/** Queue to claim: eligible queued work, cap left, nothing claimed it. */
export function readQueueToClaim(ctx: WatchdogContext): PendingItem[] {
  const { cap, inflight } = capAndUsage(ctx);
  if (cap.cap <= inflight) return [];
  return claimableQueue(ctx).map(({ id, m }) => {
    const at = m.dispatchedAt && Number.isFinite(Date.parse(m.dispatchedAt));
    return {
      id,
      since: at
        ? (m.dispatchedAt as string)
        : mtimeIso(path.join(ctx.boardDir, 'queue', `${id}${MANIFEST}`)),
      detail: `cap ${cap.cap}, ${inflight} claimed`,
    };
  });
}

interface HeartbeatFile {
  pid?: number;
  lastHeartbeat?: string;
  workerId?: string;
}

/**
 * The detail of a silent claim that records no pid: `no heartbeat` (the one that is repaired) only
 * when the roster has no session of the claiming worker's name, or its pid is dead. A rostered
 * executor writes no heartbeat during a long verify run, so silence alone is not death
 * (AISDLC-1666). A roster that cannot be read proves nothing, so it is only reported.
 */
function silentClaimDetail(ctx: WatchdogContext, id: string, workerId?: string): string {
  let pid: number | undefined;
  try {
    const name = workerId ?? readInflightManifest(ctx.boardDir, id)?.workerId;
    const session = readRoster(ctx.boardDir).sessions.find(
      (s) => s.name === name || s.tmuxSession === name,
    );
    if (!session) return 'no heartbeat';
    pid = session.pid;
  } catch {
    return 'no heartbeat, executor unknown: the roster or claim is unreadable';
  }
  // pid 0 is a placeholder, not a process
  return pid > 0 && !ctx.isAlive(pid)
    ? `executor pid ${pid} is gone`
    : 'no heartbeat, executor alive';
}

/** Claim to verdict: a silent claim, one with a dead executor, or one whose verdict is written. */
export function readClaimToVerdict(ctx: WatchdogContext): PendingItem[] {
  const verdicts = verdictFiles(ctx.boardDir);
  const out: PendingItem[] = [];
  for (const id of listIds(ctx.boardDir, 'inflight')) {
    const written = verdicts.find((v) => v.taskId === id && v.verdict.outcome !== 'iterate-needed');
    if (written) {
      out.push({ id, since: written.since, detail: `verdict already in ${written.sub}/` });
      continue;
    }
    const stateFile = path.join(ctx.boardDir, 'inflight', `${id}.state.json`);
    const hb = readJson<HeartbeatFile>(stateFile);
    if (!hb) continue;
    const last = hb.lastHeartbeat ?? mtimeIso(stateFile);
    const lastMs = last ? Date.parse(last) : Number.NaN;
    if (typeof hb.pid === 'number' && !ctx.isAlive(hb.pid)) {
      out.push({ id, since: last ?? null, detail: `executor pid ${hb.pid} is gone` });
    } else if (ctx.now.getTime() - lastMs > DEFAULT_HEARTBEAT_STALE_MS) {
      const detail =
        hb.pid === undefined
          ? silentClaimDetail(ctx, id, hb.workerId)
          : 'no heartbeat, executor alive';
      out.push({ id, since: last ?? null, detail });
    }
  }
  return out;
}

/** Failed verdicts the retry-or-escalation row takes: requeueable, or escalated and unanswered. */
function failedHandled(ctx: WatchdogContext): PendingItem[] {
  const out: PendingItem[] = [];
  const open = openEscalations(ctx.boardDir, ctx.repoRoot);
  for (const v of verdictFiles(ctx.boardDir)) {
    if (v.sub !== 'failed' || !v.file.endsWith('.verdict.json')) continue;
    const esc = open.find((e) => e.taskId === v.taskId);
    if (esc) {
      out.push({ id: v.taskId, since: esc.since, detail: `escalated, unanswered (${esc.name})` });
    } else if (existsSync(path.join(ctx.boardDir, 'failed', `${v.taskId}.manifest.json`))) {
      out.push({
        id: v.taskId,
        since: v.since,
        detail: `requeueable (${v.verdict.cause ?? 'failed'})`,
      });
    }
  }
  return out;
}

/** Verdict to dispatch: a verdict still on the board that the host has not consumed. */
export function readVerdictToDispatch(ctx: WatchdogContext): PendingItem[] {
  const taken = new Set(failedHandled(ctx).map((i) => i.id));
  // The host records a consumed verdict as `<state>:<task>:<completedAt>`; done/ and failed/
  // keep the file as an archive, so a handled verdict is not pending.
  const handled = new Set(readLoopState(ctx.boardDir).handled);
  return (
    verdictFiles(ctx.boardDir)
      .filter((v) => !handled.has(`${v.sub}:${v.taskId}:${v.verdict.completedAt}`))
      .filter((v) => !(v.sub === 'failed' && taken.has(v.taskId)))
      // an iterate-needed verdict waits for the resume signal, not for dispatch
      .filter((v) => v.verdict.outcome !== 'iterate-needed')
      .map((v) => ({
        id: `${v.sub}/${v.taskId}`,
        since: v.since,
        detail: v.verdict.outcome ?? 'verdict',
      }))
  );
}

/** Failed tasks per run whose last error is quoted: the number `status --json` lists. */
const QUOTED_ITEMS = 10;

/** Failed verdict to retry or escalation, with the task's last error (AISDLC-1695). */
export function readFailedVerdict(ctx: WatchdogContext): PendingItem[] {
  const items = failedHandled(ctx);
  if (!ctx.repoRoot || items.length === 0) return items;
  const quoted = items.slice(0, QUOTED_ITEMS);
  const times = quoted.map((i) => Date.parse(i.since ?? '')).filter(Number.isFinite);
  const errors = lastErrors(
    quoted.map((i) => i.id),
    {
      boardDir: ctx.boardDir,
      repoRoot: ctx.repoRoot,
      env: ctx.env,
      failedSinceMs: times.length > 0 ? Math.min(...times) : ctx.now.getTime(),
      count: 1,
    },
  );
  return items.map((i) => {
    const [line] = errors.get(i.id) ?? [];
    return line ? { ...i, detail: `${i.detail}; last error: ${line}` } : i;
  });
}

const hasPr = (r: LandingRecord): boolean =>
  r.landed === undefined && r.closedUnlanded === undefined && r.state !== 'merged';

function landingSince(r: LandingRecord): string | null {
  const last = r.history.at(-1)?.ts;
  return r.lastActionAt ?? last ?? null;
}

/** AISDLC-1529: a PR held by label, which waits for a person rather than for the merge path. */
const isLabelHeld = (r: LandingRecord): boolean => r.action === 'held';

/** PR to merge: an open PR (not held for the planner) with no progress. */
export function readPrToMerge(ctx: WatchdogContext): PendingItem[] {
  return listLanding(ctx.boardDir)
    .filter(
      (r) => hasPr(r) && r.action !== 'route-to-planner' && r.action !== 'none' && !isLabelHeld(r),
    )
    .map((r) => ({ id: `pr-${r.pr}`, since: landingSince(r), detail: `${r.state}: ${r.action}` }));
}

/** AISDLC-1679: the merged PR that already carries a routed PR's change, for its current head. */
const landedElsewhere = (r: LandingRecord) =>
  r.action === 'route-to-planner' && r.onMain?.headSha === r.headSha ? r.onMain?.by : undefined;

/**
 * PR held for planner: a landing record routed to the planner, or a PR held by label. A hold with
 * a date ahead is expected to wait and is not pending; a hold with no date counts as expired, and
 * one past its date is pending from that date (AISDLC-1529). A routed PR whose change is already
 * on main holds no work and is not pending (AISDLC-1679).
 */
export function readPrHeld(ctx: WatchdogContext): PendingItem[] {
  return listLanding(ctx.boardDir)
    .filter((r) => hasPr(r) && (r.action === 'route-to-planner' || isLabelHeld(r)))
    .filter((r) => !holdIsFuture(r.holdUntil, ctx.now.getTime()) && !landedElsewhere(r))
    .map((r) => {
      const expired = isLabelHeld(r) && r.holdUntil !== undefined;
      return {
        id: `pr-${r.pr}`,
        since: expired ? r.holdUntil! : landingSince(r),
        detail: expired ? `hold expired ${r.holdUntil}` : (r.note ?? r.ruling ?? r.state),
      };
    });
}

/** Every held PR for the report: held by a ruling, an authority hold or a planner route. */
export function heldPrs(
  ctx: WatchdogContext,
): { pr: number; taskId: string | null; reason: string; holdDate: string | null }[] {
  return listLanding(ctx.boardDir)
    .filter(
      (r) =>
        hasPr(r) && (r.action === 'route-to-planner' || r.action === 'held' || r.authorityHold),
    )
    .map((r) => {
      const by = landedElsewhere(r);
      return {
        pr: r.pr,
        taskId: r.taskId ?? null,
        reason: by
          ? `every changed file is already on main through #${by.pr} (${by.mergeCommit.slice(0, 12)}); it can be closed by hand`
          : (r.authorityHold?.reason ?? r.ruling ?? r.note ?? r.action),
        holdDate: r.holdUntil ?? null,
      };
    });
}

/** AISDLC-1551: completed files are named in lower case (`aisdlc-940 - x.md`); compare without case. */
function completedOnDisk(root: string, taskId: string): boolean {
  const prefix = `${taskId} - `.toLowerCase();
  return names(path.join(root, 'backlog', 'completed')).some((f) =>
    f.toLowerCase().startsWith(prefix),
  );
}

/** Decision and RFC ids name records, not tasks: no task file ever exists for them. */
const NON_TASK_ID_RE = /^(DEC|RFC)-/i;

/**
 * Merge to landed: a merged task PR whose task file is not under `backlog/completed/` on main.
 * Not counted: decision or RFC ids, filing/update/close PRs, tasks completed on main (any case).
 */
export function readMergeToLanded(ctx: WatchdogContext): PendingItem[] {
  const root = ctx.repoRoot;
  if (!root) return [];
  return (
    listLanding(ctx.boardDir)
      .filter((r) => (r.state === 'merged' || r.landed !== undefined) && r.taskId)
      .filter((r) => isValidTaskId(r.taskId!) && !NON_TASK_ID_RE.test(r.taskId!))
      // a PR that files, updates or closes a task does not land it
      .filter((r) => r.kind === 'task' && !isFilingBranch(r.headBranch))
      .filter((r) => !completedOnDisk(root, r.taskId!))
      .map((r) => ({
        id: `pr-${r.pr}`,
        since: r.landed ?? landingSince(r),
        detail: `${r.taskId} is not completed on main`,
      }))
  );
}

/** Control line: a message request written (sent) with no delivery reply beside it. */
export function readControlLine(ctx: WatchdogContext): PendingItem[] {
  const dir = path.join(ctx.boardDir, 'message-requests');
  const all = names(dir);
  const out: PendingItem[] = [];
  for (const f of all.filter((n) => n.endsWith('.json'))) {
    const id = f.slice(0, -'.json'.length);
    if (all.includes(`${id}.delivered`) || all.includes(`${id}.retried`)) continue;
    const r = readJson<{ to?: string; at?: string }>(path.join(dir, f));
    const at = r?.at && Number.isFinite(Date.parse(r.at));
    out.push({
      id,
      since: at ? (r?.at as string) : mtimeIso(path.join(dir, f)),
      detail: `to ${r?.to ?? 'unknown'}, no reply`,
    });
  }
  return out;
}

/** Escalation to answer. */
export function readEscalationToAnswer(ctx: WatchdogContext): PendingItem[] {
  // AISDLC-1551: the one reader that writes: it marks escalations of completed tasks answered.
  return openEscalations(ctx.boardDir, ctx.repoRoot, true).map((e) => ({
    id: e.name,
    since: e.since,
    detail: e.taskId,
  }));
}

/**
 * Decision at the operator tier (AISDLC-1567): one item per open decision whose current routing tier is
 * the operator, whether it got there by a timebox promotion or a manual route. The operator has no
 * session, so nothing else tells them. Item id is the decision id, detail its summary; the time is when
 * it reached the tier. Reads the event log of the repository only.
 */
export function readDecisionAtOperator(ctx: WatchdogContext): PendingItem[] {
  if (!ctx.repoRoot) return [];
  return listDecisions({ workDir: ctx.repoRoot })
    .decisions.filter(
      (d) => d.status.lifecycle === 'open' && d.status.escalationTier === 'operator',
    )
    .map((d) => ({
      id: d.metadata.id,
      since: tierEnteredAt(d),
      detail: d.spec.summary,
    }));
}

/**
 * Decision to research (AISDLC-1754): an open decision the planner answers (the planner tier, or no
 * tier and a task scope) with no research run and no evidence ledger. A class-(c) scope waits on a
 * person and is left out. The time is when it reached the tier.
 */
export function readDecisionToResearch(ctx: WatchdogContext): PendingItem[] {
  const root = ctx.repoRoot;
  if (!root) return [];
  const research = { projectRoot: root, boardDir: ctx.boardDir };
  return listDecisions({ workDir: root })
    .decisions.filter((d) => {
      const tier = d.status.escalationTier;
      return (
        d.status.lifecycle === 'open' &&
        (tier === 'design' || (!tier && d.metadata.scope.startsWith('task:'))) &&
        !isClassCScope(d.metadata.scope) &&
        readResearchRecord(research, d.metadata.id)?.status !== 'running' &&
        !existsSync(path.join(root, decisionLedgerRel(d.metadata.id)))
      );
    })
    .map((d) => {
      const { scope } = d.metadata;
      const task = scope.startsWith('task:')
        ? scope.slice('task:'.length)
        : d.spec.escalation?.taskId;
      return {
        id: d.metadata.id,
        since: tierEnteredAt(d),
        detail: `scope ${scope}${task ? `; blocks task ${task}` : ''}`,
      };
    });
}

/** Worktree to removal: the last sweep still counts eligible worktrees. First seen comes from the previous report. */
export function readWorktreeToRemoval(ctx: WatchdogContext): PendingItem[] {
  if (!ctx.repoRoot) return [];
  const r = readJson<{ eligible?: number; at?: string }>(
    path.join(ctx.repoRoot, SWEEP_STATUS_FILE),
  );
  if (!r || !(typeof r.eligible === 'number' && r.eligible > 0)) return [];
  return [{ id: 'worktree-sweep', since: null, detail: `${r.eligible} eligible and not removed` }];
}

/**
 * AISDLC-1753: the roster's planner pid is dead while another session holds the name, or notices
 * wait unread. Names both sessions.
 */
function plannerSessionGap(ctx: WatchdogContext): PendingItem | null {
  let planner;
  try {
    planner = readRosterChecked(ctx.boardDir).roster.sessions.find(
      (e) => e.role === 'planner' && e.status === 'running',
    );
  } catch {
    return null;
  }
  if (!planner || !(planner.pid > 0) || ctx.isAlive(planner.pid)) return null;
  const home = ctx.env['HOME'];
  const configDir = ctx.env['CLAUDE_CONFIG_DIR'] ?? (home ? path.join(home, '.claude') : undefined);
  const { name, pid } = planner;
  const others = configDir
    ? readSessionRegistry(path.join(configDir, 'sessions')).filter(
        (s) => s.name === name && s.pid !== pid && ctx.isAlive(s.pid),
      )
    : [];
  const unread = unreadTierNotices(ctx.boardDir, 'design');
  if (others.length === 0 && unread.length === 0) return null;
  const holder = others.length
    ? `session ${name} pid ${others.map((s) => s.pid).join(', ')} holds the name`
    : `no live session is registered as ${name}`;
  return {
    id: 'planner-session',
    since: unread[0]?.at ?? null,
    detail: `roster planner ${name} pid ${pid} is dead; ${holder}; ${unread.length} unread notice(s)`,
  };
}

/** Component liveness: host tick, scheduler pid, webhook, judgment records, executor cap, control service. */
export function readComponentLiveness(ctx: WatchdogContext): PendingItem[] {
  const out: PendingItem[] = [];
  const lastTick = readLoopState(ctx.boardDir).lastTickAt;
  if (lastTick && Number.isFinite(Date.parse(lastTick)) && hostTickStale(ctx.boardDir, ctx.now)) {
    out.push({ id: 'host-tick', since: lastTick, detail: 'the host has not ticked' });
  }

  const sched = readJson<{ pid?: number }>(path.join(ctx.boardDir, 'reconcile-scheduler.json'));
  if (typeof sched?.pid === 'number' && !ctx.isAlive(sched.pid)) {
    out.push({
      id: 'scheduler',
      since: mtimeIso(path.join(ctx.boardDir, 'reconcile-scheduler.json')),
      detail: `scheduler pid ${sched.pid} is dead`,
    });
  }

  const planner = plannerSessionGap(ctx);
  if (planner) out.push(planner);

  for (const [name, since] of Object.entries(readPermissionBlocked(ctx.boardDir))) {
    out.push({
      id: `permission-prompt:${name}`,
      since,
      detail: `${name} is blocked on a permission prompt; no human answers an executor pane`,
    });
  }

  const hook = readJson<{ class?: string; since?: string }>(
    path.join(ctx.boardDir, 'webhook-health.json'),
  );
  if ((hook?.class === 'degraded' || hook?.class === 'down') && hook.since) {
    out.push({ id: 'webhook', since: hook.since, detail: `webhook ${hook.class}` });
  }

  const artifacts =
    ctx.env['ARTIFACTS_DIR'] ?? path.join(path.dirname(path.resolve(ctx.boardDir)), 'artifacts');
  const j = judgmentLiveness(artifacts, ctx.now);
  if (j.state === 'down' && j.since !== null) {
    out.push({ id: 'judgment', since: j.since, detail: `judgment down: ${j.reason}` });
  }

  const { cap, queued, inflight } = capAndUsage(ctx);
  // A held board, a queue that waits on dependencies, or a filled ceiling would not run more at a
  // higher cap: no report.
  const slots = Math.min(cap.max, cap.ceiling ?? Number.POSITIVE_INFINITY);
  if (cap.cap === 0 && queued > 0 && inflight < slots && readHold(ctx.boardDir) === null) {
    const claimable = claimableQueue(ctx).length;
    if (claimable > 0) {
      out.push({
        id: 'executor-cap',
        since: null,
        detail: `cap 0 with ${claimable} claimable of ${queued} queued (limited by ${cap.winner})`,
      });
    }
  }

  // AISDLC-1561: the control service, only when its job is installed. Read from its state file and the
  // pid, never over a connection: the watchdog does not depend on the service (RFC-0064).
  const home = ctx.env['HOME'];
  if (home && controlServiceJobInstalled(ctx.env)) {
    const state = readServiceState(serviceStateFilePath(controlConfigDir(ctx.env, home)));
    if (!state || !ctx.isAlive(state.pid)) {
      out.push({
        id: 'control-service',
        since: state?.startedAt ?? null,
        detail: 'the control service job is installed and the service is not answering',
      });
    } else if (
      // AISDLC-1690: a live pid with an old `lastSeenAt` is a frozen service.
      state.lastSeenAt !== undefined &&
      ctx.now.getTime() - Date.parse(state.lastSeenAt) > SERVICE_STALE_MS
    ) {
      out.push({
        id: 'control-service',
        since: state.lastSeenAt,
        detail: `the control service is not responding (last seen ${state.lastSeenAt})`,
      });
    }
  }
  if (home) out.push(...serviceVersionGap(ctx, controlConfigDir(ctx.env, home)));
  return out;
}

/** AISDLC-1768: a running service that stays behind main, however it was started. */
function serviceVersionGap(ctx: WatchdogContext, configDir: string): PendingItem[] {
  const state = readServiceState(serviceStateFilePath(configDir));
  if (!state?.commit || !state.checkout || !ctx.isAlive(state.pid)) return [];
  const gap = versionGap(state.checkout, state.commit);
  if (!gap?.since || ctx.now.getTime() - Date.parse(gap.since) <= VERSION_BEHIND_MS) return [];
  const last = readUpdateState(configDir)?.lastBuild;
  return [
    {
      id: 'control-service-version',
      since: gap.since,
      detail:
        `the control service runs ${state.commit.slice(0, 9)} and main is ${gap.main.slice(0, 9)}` +
        (last?.status === 'failed' ? '; the last automatic build failed' : ''),
    },
  ];
}

/** AISDLC-1739: each warning about the host the control service holds open. */
export function readHostWarning(ctx: WatchdogContext): PendingItem[] {
  const home = ctx.env['HOME'];
  if (!home) return [];
  const file = path.join(controlConfigDir(ctx.env, home), HOST_WARNINGS_FILE);
  return readOpenHostWarnings(file, ctx.now).map((w) => ({
    id: w.id,
    since: w.raisedAt,
    detail: hostWarningDetail(w, ctx.now),
  }));
}

/** AISDLC-1646: each crossed disk limit of the report the tick refreshes. */
export function readDiskGrowth(ctx: WatchdogContext): PendingItem[] {
  const report = readDiskReport(ctx.boardDir);
  if (!report) return [];
  return [
    ...report.metrics
      .filter((m) => isCrossed(m) && m.key !== 'oldProcesses')
      .map((m) => ({ id: `${m.key}:${m.path}`, since: null, detail: describeMetric(m) })),
    ...report.oldProcesses.map((p) => ({
      id: `oldProcess:${p.pid}`,
      since: null,
      detail: `pid ${p.pid} runs plugin ${p.version} (installed ${p.installed}) from ${p.path}; run ${p.restart}`,
    })),
  ];
}

/** Staged runs in a row without a finalized verdict that open the `staged-trial` row. */
export const STAGED_TRIAL_STALL_RUNS = 10;
/** A record that is neither finalized nor a fallback and this old belongs to a run that stopped. */
const STAGED_RUN_ABANDONED_MS = 2 * 60 * 60_000;

/**
 * AISDLC-1787: the staged review trial (RFC-0052) makes no progress. One item while the trial is on
 * and the most recent ended runs all lack a finalized verdict, naming the count per reason.
 */
export function readStagedTrial(ctx: WatchdogContext): PendingItem[] {
  if (!ctx.repoRoot) return [];
  let yaml: string;
  try {
    yaml = readFileSync(path.join(ctx.repoRoot, '.ai-sdlc', 'review-config.yaml'), 'utf8');
  } catch {
    return [];
  }
  if (parseReviewerSetModeYaml(yaml) !== 'staged') return [];
  const artifacts =
    ctx.env['ARTIFACTS_DIR'] ?? path.join(path.dirname(path.resolve(ctx.boardDir)), 'artifacts');
  const dir = path.join(artifacts, STAGED_RUN_DIR);
  const ended = names(dir)
    .map((n) => readJson<StagedDispatchRecord>(path.join(dir, n, 'dispatch.json')))
    .filter((r): r is StagedDispatchRecord => {
      if (!r || !Number.isFinite(Date.parse(r.updatedAt))) return false;
      if (r.status === 'finalized' || r.status === 'fallback') return true;
      return ctx.now.getTime() - Date.parse(r.updatedAt) > STAGED_RUN_ABANDONED_MS;
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, STAGED_TRIAL_STALL_RUNS);
  if (ended.length < STAGED_TRIAL_STALL_RUNS || ended.some((r) => r.status === 'finalized')) {
    return [];
  }
  const counts = new Map<string, number>();
  for (const r of ended) {
    const reason = r.status === 'fallback' ? (r.reason ?? 'unknown') : `stopped-at-${r.status}`;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const reasons = [...counts].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`);
  return [
    {
      id: 'staged-trial',
      since: ended[ended.length - 1]!.updatedAt,
      detail: `the last ${ended.length} staged runs have no finalized verdict: ${reasons.join(', ')}`,
    },
  ];
}
