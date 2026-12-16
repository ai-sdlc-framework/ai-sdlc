/**
 * `cli-dispatch` — Dispatch Board operator CLI (RFC-0041 §4.4, AISDLC-377.1).
 *
 * Surfaces the in-process board library at `pipeline-cli/src/dispatch/` to
 * shell callers so the `/ai-sdlc orchestrator-tick` and
 * `/ai-sdlc dispatch-worker` slash command bodies can drive the board with
 * `node "$PIPELINE_CLI_BIN/cli-dispatch.mjs" <subcommand>`.
 *
 * Subcommands:
 *
 *   - `peek` — print queue/inflight/done/failed counts as JSON.
 *   - `claim --worker-kind <kind> [--worker <name>] [--wait <sec>]` — atomic claim of the
 *     next eligible manifest. Prints the manifest JSON on stdout when a
 *     claim succeeds; prints `{"claimed":false}` and exits 0 when the queue
 *     has no eligible manifest. (Empty-queue is NOT an error — it's the
 *     hibernate signal for the Worker loop.) With `--wait <sec>` it blocks,
 *     with no model calls, until a manifest is claimed or the wait lapses.
 *   - `collect-verdicts [--include-failed]` — print all done/+failed/
 *     verdicts as a JSON array, oldest first.
 *   - `write-verdict --task-id <id> --outcome <enum> [--worker <name>] [other
 *     fields]` — emit a verdict JSON to done/ or failed/ (routed by outcome).
 *     Clears inflight artifacts. When the caller resolves to the executor role
 *     in the hierarchy roster, --worker is required and must equal the name
 *     recorded when the task was claimed; a task that is not inflight, or whose
 *     claim recorded no name, is refused, and nothing is written (exit 1, or 2
 *     when --worker is missing). The match guards against a mistake, such as
 *     writing the wrong task's verdict; it is not authentication, the recorded
 *     name being readable from the inflight manifest. Other callers are not
 *     checked.
 *   - `remove-verdict --task-id <id> [--from done|failed]` — Conductor uses
 *     this after fan-out completes. `--from done --unland --reason <text>` (AISDLC-1235)
 *     reverses a false `mark-landed`: removes the completion marker, verdict (and with
 *     `--with-manifest` the manifest), logs the reason to `<board>/board-events.jsonl`, and
 *     refuses while the task has a merged code PR.
 *   - `heartbeat --task-id <id> --worker-id <id> --worker-kind <kind>
 *     [--current-step <s>]` — write or refresh a heartbeat.
 *   - `sweep [--stale-ms <n>]` — sweep stale inflight heartbeats; print the
 *     reaped taskIds.
 *   - `retire-landed` — move the failed verdict and manifest of every task whose PR landed to
 *     `done/` (AISDLC-1158); idempotent, prints what moved.
 *   - `release --task-id <id> [--force --reason <text>]` — move inflight back
 *     to queue/ (surrender the claim without writing a verdict). When
 *     `done/` already holds a verdict for the task the claim files are removed
 *     and nothing is requeued (AISDLC-1518; use `reenter` to send it back). Also refuses, exit 1, while the task's worktree holds
 *     commits that are not on its pushed branch or uncommitted changes to
 *     tracked files; `--force` with a reason releases anyway and writes the
 *     reason to the manifest's `releaseHistory` (AISDLC-800).
 *   - `dequeue --task-id <id> --reason <text>` (AISDLC-907) — retire a stale queued,
 *     unclaimed manifest: moves `queue/<id>.dispatch.json` to `retired/` with the reason
 *     and time recorded. `--reason` is required. Refused (exit 1, queue file untouched)
 *     when the task is inflight (claimed), has a `done/` verdict, or is not queued.
 *     Correction is two calls: `dequeue --task-id <id> --reason <why>`, then
 *     `write-manifest --json <path>` with the corrected manifest. Never `rm` a queue file.
 *   - `write-manifest --json <path>` — Conductor entry point. Reads a JSON
 *     manifest from `<path>` and writes it into queue/.
 *
 * Ordering and parking:
 *
 *   - `enqueue --task <id> [--task <id> ...] [--after <ids>] [--group <name>]
 *     [--priority <n>] [--wave <n>]` or `enqueue --from-brief <path>` —
 *     write one manifest per task into queue/. Refuses a task already on the
 *     board in any state; nothing is written when any task is refused.
 *   - `board [--json]` — print every manifest by state, with eligibility and
 *     the holding rule for queued manifests that cannot be claimed yet.
 *   - `block --task-id <id> --reason <text> [--by <name>]` — park a queued manifest in
 *     blocked/ with {blockedAt, blockedBy, reason}; refuses inflight/done tasks, idempotent.
 *   - `unblock --task-id <id>` — return a parked manifest from blocked/ to
 *     queue/.
 *   - `reap [--stale-ms <n>] [--retry-limit <n>] [--roster <path>]` — return
 *     stale inflight manifests to queue/ (retry count incremented), or to
 *     failed/ once past the retry limit.
 *   - `requeue --task-id <id> [--retry-limit <n>]` — return one failed PR-less task to
 *     queue/ with its retry count incremented, restoring the manifest kept
 *     when it failed. Meant for the dispatch session only: a mistake guard
 *     (the one `cli-hierarchy tick` uses; it is not authentication) exits 1,
 *     changing nothing, unless the calling session is the running dispatch
 *     session, and the repository policy must grant `requeue`. `--retry-limit` may not exceed the default of 2 (a
 *     larger value exits 2). Also exits 1, changing nothing, when the task is
 *     not in failed/, has no saved manifest, is already active, or is past the
 *     retry limit. A failed task whose verdict names an open PR is PR follow-up: it is requeued past the cap with
 *     `followUp: true` and no retry used. There is no `--note`: a task with a PR re-enters with `reenter`.
 *
 *   - `reenter <task-id> --note <text>` on a task with no PR (AISDLC-1203) writes the note into
 *     the task's resume note and requeues a fresh round; without `--note` it refuses.
 *   - `reenter <pr|task-id> [--note <text> | --note-file <path>]` (AISDLC-882) — re-enter a
 *     pull request keyed on its state. A state a machine can fix (BEHIND, a cancelled or infra
 *     check) runs that action and writes no manifest. A state that needs an executor (a real
 *     failure on the current head, a semantic conflict, an attestation content mismatch)
 *     writes ONE queue manifest naming the branch, head SHA and failing line, and moves the
 *     task's `done/` and `failed/` files into `landing/<pr>/history/`; the claim is made by the
 *     normal executor claim and Step 3 reuses that branch. A state that needs nothing is
 *     refused unless `--note` orders a round. Re-entering the same `(action, headSha)` twice is
 *     refused by the loop guard (AISDLC-883). Notes are prose: a line starting with `cli-`,
 *     `git ` or `gh ` is rejected (AISDLC-800). Same caller check and `requeue` grant as `requeue`.
 *     `--executor-round` (AISDLC-1454) sends a conflicted PR to an executor even when BEHIND;
 *     the reconciler orders it when land-prep is exhausted and no live executor holds the claim.
 *     The planner may run `reenter <pr> --executor-round` too (AISDLC-1481: the reconciler routes
 *     a no-match PR to it); that form holds `<board>/reconcile.lock` and is refused while a pass
 *     holds it. Every other form, and every executor, stays refused.
 *   - `reentry-note <task-id> --note <text>` (AISDLC-1454) puts the planner's conflict
 *     resolution on the queued re-entry and orders a developer round; the executor applies it
 *     in the task worktree and pushes from there. Same caller check and grant as `reenter`.
 *
 * Executor loop (RFC-0051 section 5):
 *
 *   - `record-agent` / `sessions` (AISDLC-564) — persist and read the subagent recovery key.
 *   - `complete --task-id <id> --outcome <enum> --worker <name> [--pr <number>]
 *     [--follow-ups <ids>] [--decisions <ids>] [--pr-url <url>] [--notes <s>]`
 *     — write the verdict for the inflight task this executor holds: done/
 *     (success, iterate-needed) or failed/. The task leaves inflight/ except on
 *     iterate-needed, which keeps the manifest. --worker is required and
 *     must equal the name recorded at claim time. Exits 1 when the task is not
 *     inflight or the name differs.
 *   - `next-subid <task-id> [--work-dir <path>]` — print the first free
 *     `<task-id>.<n>` across backlog/, the board and open pull request file
 *     lists, as `{"subId":"..."}`.
 *
 * Phase 1.5 (RFC-0041 OQ-4 / AISDLC-377.2) — iteration mechanism:
 *
 *   - `write-resume-signal --task-id <id> --feedback <s>` — Conductor writes
 *     a resume signal next to the still-inflight manifest. Refuses (exit 1
 *     with `{ok:false,error}`) when no inflight manifest exists OR when
 *     iteration budget is already exhausted.
 *   - `read-resume-signal --task-id <id>` — Worker polls for a Conductor-
 *     written signal. Prints `{present:false}` or `{present:true,signal}`.
 *   - `remove-resume-signal --task-id <id>` — Worker consumes the signal.
 *   - `list-resume-signals` — list every pending resume signal in inflight/.
 *     Filesystem-durable resume discovery (MAJOR #3 iteration-2 close-out):
 *     the Worker scans this BEFORE its env-var lookup so a session restart
 *     between Conductor's write and Worker's next tick doesn't strand the
 *     inflight slot. Prints `{signals:[{taskId,signalPath}]}`.
 *   - `probe-iteration-budget --task-id <id>` — Conductor inspects the
 *     manifest's iteration fields. Prints
 *     `{taskId,attempts,budget,exhausted,hasManifest}`.
 *   - `write-iteration-exhausted --task-id <id> --iterations-attempted <n>
 *     --iteration-budget <n>` — Conductor escalation when an
 *     `iterate-needed` verdict lands at the budget cap.
 *
 * Pattern X (AISDLC-396) — in-session background Agent dispatch:
 *
 *   - `dispatch-bg-agent --manifest-path <path> [--max-sessions <n>]` —
 *     Conductor's Step 5 entry point. Reads the manifest, enforces the
 *     in-session-agent concurrency cap, and writes a synthetic
 *     bg-agent-request/<task-id>.json describing the dev dispatch. The
 *     slash command body's Step 2.5 sweep picks this up and fires the
 *     actual `Agent` tool call (filesystem coordination because plugin
 *     subagents can't use `Agent` — AISDLC-98).
 *   - `list-bg-agent-requests` — slash command body Step 2.5 sweep.
 *     Returns oldest-first JSON array of pending requests.
 *   - `remove-bg-agent-request --task-id <id>` — slash command body
 *     deletes the request after firing the Agent call. Idempotent.
 *   - `prune-orphaned-bg-agent-requests` — GC requests whose corresponding
 *     inflight manifest has been reaped by stale-heartbeat sweeper.
 *   - `count-in-flight-bg-agents` — Conductor's backpressure probe.
 *     Returns the deduplicated count of inflight + pending requests.
 *
 * All subcommands accept `--board-dir <path>` (defaults to
 * `.ai-sdlc/dispatch` relative to the current working directory). Output
 * is always JSON on stdout so slash command bodies can parse it with
 * `node -e ...` or `jq`.
 */

import { openEpisodeRepairFirst } from '../kpi/mitigations.js';
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  claimNext,
  claimWithWait,
  collectVerdicts,
  DEFAULT_BOARD_DIR,
  enqueueTasks,
  evaluatePushOnly,
  formatResumeFeedback,
  MAX_NOTE_CHARS,
  listBoard,
  rankingShadow,
  loadEligibilityContext,
  listResumeSignals,
  OneClaimPerWorkerError,
  UndeliveredPrError,
  peekQueue,
  peekQueueOrder,
  reprioritizeQueued,
  probeIterationBudget,
  dropFinishedClaim,
  readInflightManifest,
  readQueuedManifest,
  readResumeSignal,
  removeResumeSignal,
  requeueFailed,
  requeueStaleInflight,
  removeVerdict,
  TASK_ID_RE,
  sweepStaleHeartbeats,
  retireQueued,
  unblockManifest,
  blockQueued,
  writeHeartbeat,
  writeIterationExhaustedDiagnostic,
  replaceQueuedBranch,
  writeManifest,
  writeResumeSignal,
  writeVerdict,
} from '../dispatch/index.js';
import { findTaskFileRelative } from '../dor/dispatch-readiness.js';
import { checkHeadVerdict } from '../next-step/head-envelope.js';
import { formatSessionLine, listSessions, recordAgentSession } from '../dispatch/sessions.js';
import { assertClaimHolder, completeTask, splitIdList } from '../dispatch/complete.js';
import { guardedRelease } from '../dispatch/release-guard.js';
import {
  completedTaskIdsOnMain,
  fetchedCompletedOnMain,
  retireLandedSweep,
} from '../dispatch/retire-landed.js';
import { clearRuling, setRuling } from '../dispatch/ruling.js';
import { classifyAndRecord, type PrFacts } from '../hierarchy/pr-state.js';
import {
  commandExecutor,
  gatherFacts,
  listLanding,
  reconcile,
  gatherMainHealth,
  gatherDocsBump,
  type ReconcilePr,
} from '../hierarchy/reconcile.js';
import { autoEnqueueFiled, readTaskOnMain } from '../hierarchy/filing-enqueue.js';
import { readBlockedPaths } from '../hierarchy/auto-brief.js';
import { commentLandedIssues } from '../hierarchy/landed-issue-comments.js';
import { createPlannerNotifier } from '../hierarchy/planner-notify.js';
import {
  acquireReconcileLock,
  acquireReconcileLockWithin,
  describeReconcileLockHolder,
  RECONCILE_LOCK_WAIT_MS,
  releaseReconcileLock,
} from '../hierarchy/reconcile-lock.js';
import { gatherPrFacts } from '../hierarchy/pr-facts.js';
import { annotateSnapshot, appendReconcileLog, rowsForOpen } from '../hierarchy/pr-rows.js';
import { createSnapshotRunner } from '../hierarchy/pr-snapshot.js';
import { useGhReadCacheDir } from '../hierarchy/gh-read-cache.js';
import { reenter, type ReenterResult } from '../hierarchy/reenter.js';
import { attachPlannerNote } from '../dispatch/resume.js';
import { decideResumeReview } from '../next-step/resume-decision.js';
import { defaultRunner } from '../runtime/exec.js';
import { loadPrLifecycleConfig } from '../hierarchy/pr-lifecycle-config.js';
import { startHostWatch } from '../hierarchy/host-liveness.js';
import { startScheduler } from '../hierarchy/scheduler.js';
import { resolveStuckAfterMinutes } from '../hierarchy/drain-stall.js';
import { desktopNotice } from '../hierarchy/stall-notice.js';
import { now as clockNow } from '../clock.js';
import { closeSupersededPr } from '../hierarchy/superseded.js';
import { unlandTask } from '../dispatch/unland.js';
import { createSystemRunner } from '../hierarchy/system-runner.js';
import { isFilingBranch } from '../hierarchy/filing-branches.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { DEFAULT_REQUEUE_RETRY_LIMIT } from '../dispatch/session-reaper.js';
import { checkDispatchCaller, loadOperational, type IdentityDeps } from '../hierarchy/index.js';
import { nextSubId } from '../dispatch/subid.js';
import {
  applyRebuild,
  backlogTaskIds,
  backupBoard,
  backupDirFor,
  classifyRebuild,
  listAllPrs,
  restoreBoard,
} from '../dispatch/board-recovery.js';
import type {
  BoardEntry,
  ClaimResult,
  EnqueueEntry,
  DispatchManifest,
  DispatchVerdict,
  InflightHeartbeat,
  ResumeSignal,
  VerdictOutcome,
  WorkerKind,
} from '../dispatch/index.js';
import { loadDispatchConfig } from '../dispatch/recommend-worker.js';
import {
  briefToEnqueueEntries,
  findUnresolvedAfter,
  parseBrief,
  resolveCallerRole,
  type HierarchyRole,
} from '../hierarchy/index.js';
import {
  countInFlightBgAgents,
  DEFAULT_IN_SESSION_AGENT_MAX_SESSIONS,
  listBgAgentRequests,
  pruneOrphanedBgAgentRequests,
  removeBgAgentRequest,
  writeBgAgentRequest,
} from '../orchestrator/dispatch-bg-agent.js';
import {
  type BlockedPrSignature,
  classifyReverifyBatch,
  readPassiveTickState,
  resolveReverifyK,
  updatePassiveTickState,
  writePassiveTickState,
} from '../orchestrator/stale-cache-reverify.js';

/**
 * Read a feedback note from a file under the board directory or the temp
 * directory; anything else, a non-regular file, or one larger than the note limit
 * (4 bytes per character at most) is refused with a reason.
 */
function readNoteFile(file: string, boardDir: string): { note: string } | { error: string } {
  try {
    const real = realpathSync(path.resolve(file));
    const roots = [boardDir, os.tmpdir()].map((r) => {
      try {
        return realpathSync(r);
      } catch {
        return path.resolve(r);
      }
    });
    if (
      !roots.some((r) => real === r || real.startsWith(r.endsWith(path.sep) ? r : r + path.sep))
    ) {
      return {
        error: `--note-file must be under the board directory or ${os.tmpdir()}; write the note there, or pass it with --note`,
      };
    }
    const st = statSync(real);
    if (!st.isFile()) return { error: '--note-file is not a regular file' };
    if (st.size > MAX_NOTE_CHARS * 4) {
      return {
        error: `--note-file is larger than the ${MAX_NOTE_CHARS}-character note limit; shorten the note`,
      };
    }
    return { note: readFileSync(real, 'utf-8') };
  } catch {
    return { error: '--note-file could not be read' };
  }
}

/** Parse an optional integer flag. Returns null (after writing an error) when malformed. */
function intFlag(flags: Record<string, string>, name: string): number | undefined | null {
  const raw = flags[name];
  if (raw === undefined || raw === '') return undefined;
  const value = Number.parseInt(raw, 10);
  if (!/^-?\d+$/.test(raw.trim()) || !Number.isSafeInteger(value)) {
    process.stderr.write(`cli-dispatch: --${name} must be an integer (got '${raw}')\n`);
    return null;
  }
  return value;
}

/**
 * AISDLC-1053: the path the next resume of `taskId` takes, from the resume decision run in
 * the task worktree. No worktree, or any doubt, is `full` (the decision's own fallback).
 */
async function predictResumePath(
  workDir: string,
  taskId: string,
): Promise<'unchanged' | 'delta' | 'full'> {
  const worktree = path.join(workDir, '.worktrees', taskId.toLowerCase());
  if (!existsSync(path.join(worktree, '.git'))) return 'full';
  const d = await decideResumeReview({ workDir, runner: defaultRunner }, worktree);
  return d.branch === 'developer-round' ? 'full' : d.branch;
}

/**
 * Minimal argv parser — yargs would be overkill for a JSON-out CLI.
 * Returns `{ subcommand, flags }`. Flags: any token starting with `--`
 * consumes the next token as its value; bare flags (no `=`) become `'true'`.
 */
export function parseArgv(argv: readonly string[]): {
  subcommand: string;
  flags: Record<string, string>;
} {
  const [subcommand = '', ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token || !token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = 'true';
    } else {
      flags[key] = next;
      i++;
    }
  }
  return { subcommand, flags };
}

/**
 * The worker name for a task: an explicit `--worker` / `--worker-id`, else the
 * name recorded on the inflight manifest at claim time, so a claim, its
 * heartbeats and its completion all carry the same value.
 */
function resolveWorkerId(
  boardDir: string,
  flags: Record<string, string>,
  taskId: string,
): string | undefined {
  const explicit = flags['worker'] ?? flags['worker-id'];
  if (explicit !== undefined && explicit !== '' && explicit !== 'true') return explicit;
  try {
    return readInflightManifest(boardDir, taskId)?.workerId;
  } catch {
    return undefined;
  }
}

function resolveBoardDir(flags: Record<string, string>): string {
  return path.resolve(flags['board-dir'] ?? DEFAULT_BOARD_DIR);
}

function out(value: unknown): void {
  process.stdout.write(JSON.stringify(value) + '\n');
}

/** Collaborators a test can replace so the CLI never reaches the network. */
export interface DispatchCliDeps {
  /** Replaces the blocking sleep of the `reenter` reconcile-lock wait (tests; AISDLC-1518). */
  sleepSync?: (ms: number) => void;
  /** Replaces the `gh pr view` head-branch lookup of `write-manifest --from-pr`. */
  prHeadBranch?: (pr: string) => string | undefined;
  /** File paths touched by open pull requests. Throws when they cannot be listed. */
  openPrFiles?: () => string[];
  /** Replaces the roster and process lookups that identify the calling session (`requeue`). */
  identity?: IdentityDeps;
  /** Replaces the git lookup of the main checkout and its board (`requeue`). */
  trustedBoard?: { root: string; boardDir: string } | null;
  /** Replaces the install directory of the running module (`requeue`). */
  installDir?: string | null;
  /** Replaces the policy file as the source of the operational grants (`requeue`). */
  operational?: ReadonlySet<string>;
  /** Working directory used to find the main checkout (`requeue`); default the process's. */
  cwd?: string;
  /** Role the calling process holds in the roster; null when it holds none. */
  callerRole?: () => HierarchyRole | null;
  /** Runs `gh` and `git` for `reenter` and the `reconcile` pass; default the process's runner. */
  ghRun?: CommandRunner;
  /** Replaces the all-state PR list `rebuild` reads (tests). */
  listAllPrs?: () => import('../dispatch/board-recovery.js').RebuildPr[];
}

/** File paths touched by open pull requests, from the `gh` CLI. */
function listOpenPrFiles(workDir: string): string[] {
  const raw = execFileSync(
    'gh',
    ['pr', 'list', '--state', 'open', '--limit', '200', '--json', 'files'],
    { cwd: workDir, encoding: 'utf-8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const prs = JSON.parse(raw) as { files?: { path?: string }[] }[];
  return prs.flatMap((pr) =>
    (pr.files ?? []).map((f) => f.path).filter((p): p is string => typeof p === 'string'),
  );
}

/**
 * AISDLC-849, RFC-0061 Phase 2: true when the worktree's head has a review verdict record, or an
 * earlier approved record carries forward by the clean-replay rule (AISDLC-1170). No patch-id is
 * compared; a push-only resume is "carried forward, else review".
 */
export async function headVerdictCovers(workDir: string, worktree: string): Promise<boolean> {
  try {
    const s = await checkHeadVerdict({ workDir, runner: defaultRunner }, worktree);
    return s.status === 'present' || s.status === 'carried';
  } catch {
    return false;
  }
}

/**
 * CLI entry point. Returns the intended exit code (0 = success). Tests
 * invoke this directly with synthetic argv + a fake stdout collector.
 */
export async function runDispatchCli(
  argv: readonly string[] = process.argv.slice(2),
  deps: DispatchCliDeps = {},
): Promise<number> {
  const { subcommand, flags } = parseArgv(argv);
  const boardDir = resolveBoardDir(flags);

  // `<subcommand> --help` / `-h` prints help and never runs the subcommand.
  if (subcommand !== '' && (flags['help'] !== undefined || argv.includes('-h'))) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  switch (subcommand) {
    case 'classify-prs': {
      let facts: unknown;
      try {
        if (flags['input'] === undefined) {
          facts = gatherPrFacts(createSystemRunner(), deps.cwd ?? process.cwd(), boardDir);
          if (facts === undefined) throw new Error('GitHub could not be read');
        } else {
          facts = JSON.parse(readFileSync(path.resolve(flags['input']), 'utf-8'));
        }
      } catch (err) {
        process.stderr.write(
          `cli-dispatch: classify-prs needs PR facts: --input must be a readable JSON file, or omit it to gather from GitHub (${err instanceof Error ? err.message : String(err)})\n`,
        );
        return 2;
      }
      if (!Array.isArray(facts)) {
        process.stderr.write('cli-dispatch: --input must be a JSON array of PR facts\n');
        return 2;
      }
      out(classifyAndRecord(facts as PrFacts[]));
      return 0;
    }

    case 'pr-facts': {
      // AISDLC-913: the classify-prs input, built here with a real mergeStateStatus and failing line.
      const facts = gatherPrFacts(createSystemRunner(), deps.cwd ?? process.cwd(), boardDir);
      if (facts === undefined) {
        process.stderr.write('cli-dispatch pr-facts: GitHub could not be read\n');
        return 1;
      }
      const dest = path.resolve(flags['out'] ?? '.pr-facts.json');
      writeFileSync(dest, `${JSON.stringify(facts, null, 2)}\n`);
      out({ written: dest, count: facts.length });
      return 0;
    }

    case 'reconcile': {
      // RFC-0054: one coded pass over the open PRs; `--watch` keeps the scheduler running.
      const cliBin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin');
      const cwd = deps.cwd ?? process.cwd();
      // Tests replace the GitHub and git reads of the pass; production uses the process's `gh`.
      const systemRun = (): CommandRunner => deps.ghRun ?? createSystemRunner();
      // AISDLC-1453: the pass's own re-entries run in this process (see `reconcilerRunner`).
      const execute = commandExecutor(reconcilerRunner(systemRun(), cliBin, deps), cwd, cliBin);
      // DEC-0266: the reconciler's only close goes through the `close-superseded` subcommand.
      const closeSuperseded = (pr: number): number | undefined => {
        const r = systemRun()(
          'node',
          [
            path.join(cliBin, 'cli-dispatch.mjs'),
            'close-superseded',
            String(pr),
            '--board-dir',
            boardDir,
          ],
          { cwd },
        );
        if (r.status !== 0) return undefined;
        const by = (
          JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as { supersededBy?: number }
        ).supersededBy;
        return typeof by === 'number' ? by : undefined;
      };
      // AISDLC-1190: routed PRs and a red main reach the planner session, not only this log.
      const notifyPlanner = createPlannerNotifier(boardDir, systemRun());
      const only = flags['pr'] === undefined ? undefined : Number.parseInt(flags['pr'], 10);
      if (only !== undefined && Number.isNaN(only)) {
        process.stderr.write('cli-dispatch reconcile: --pr must be a number\n');
        return 2;
      }
      const { maxSameHeadActions, maxCiRounds, reconcile: timers } = loadPrLifecycleConfig(cwd);
      // AISDLC-1440: this pass runs in its own process; share cached reads through the board.
      useGhReadCacheDir(boardDir);
      // AISDLC-1095: one log row per open PR, and the same fields on the snapshot.
      const logRows = (facts: readonly ReconcilePr[]): void => {
        try {
          const rows = rowsForOpen(
            boardDir,
            facts.filter((f) => f.merged !== true).map((f) => f.prNumber),
          );
          appendReconcileLog(boardDir, rows, clockNow());
          annotateSnapshot(boardDir, rows);
        } catch {
          /* observability must never stop the scheduler */
        }
      };
      // AISDLC-1156: a routing unchanged past the threshold re-escalates as a stall and notifies the operator.
      const runReconcile = (facts: ReconcilePr[]) => {
        const report = reconcile(facts, {
          boardDir,
          execute,
          mainHealth: gatherMainHealth(systemRun(), cwd),
          docsBump: gatherDocsBump(systemRun(), cwd),
          maxSameHeadActions,
          maxCiRounds,
          closeSuperseded,
          stuckAfterMinutes: resolveStuckAfterMinutes(boardDir),
          notifyPlanner,
          repairFirst: openEpisodeRepairFirst(cwd),
          // AISDLC-1428: a task retires as landed only when its file is completed on main.
          completedOnMain: () => fetchedCompletedOnMain(cwd),
          // AISDLC-1397: a landed task PR tells each `Refs #N` issue its PR and merge sha.
          commentLandedIssues: (pr, mergeSha, taskId) =>
            commentLandedIssues(systemRun(), cwd, pr, mergeSha, taskId),
          enqueueFiled: (pr, headBranch) =>
            autoEnqueueFiled(boardDir, pr, headBranch, {
              readTaskOnMain: (id) => readTaskOnMain(systemRun(), cwd, id),
              blockedPaths: readBlockedPaths(cwd),
              log: (line) => process.stderr.write(`${line}\n`),
              enqueue: (entries) =>
                enqueueTasks(boardDir, entries, {
                  baseSha: resolveBaseSha(cwd),
                  dispatchedBy: 'reconcile-auto-enqueue',
                  resolveTaskFile: (id) => findTaskFileRelative(id, cwd),
                  workDir: cwd,
                }),
            }),
        });
        for (const st of report.stalls) {
          try {
            desktopNotice(
              systemRun(),
              `PR #${st.pr} routed to the planner ${st.ageMinutes} min ago and unchanged: ${st.note}`,
            );
          } catch {
            /* a notifier failure must not stop the reconcile pass */
          }
        }
        return report;
      };
      const pass = (): ReconcilePr[] | undefined => {
        let facts: ReconcilePr[] | undefined;
        if (flags['facts']) {
          try {
            const parsed: unknown = JSON.parse(readFileSync(path.resolve(flags['facts']), 'utf-8'));
            facts = Array.isArray(parsed) ? (parsed as ReconcilePr[]) : undefined;
          } catch {
            facts = undefined;
          }
        } else {
          facts = gatherFacts(createSnapshotRunner(systemRun(), { boardDir }), cwd, boardDir);
        }
        return facts && only !== undefined ? facts.filter((f) => f.prNumber === only) : facts;
      };
      if (flags['watch'] === 'true') {
        // AISDLC-1096: tick as the scheduler when the dispatch host has gone silent.
        startHostWatch({
          boardDir,
          now: clockNow,
          // AISDLC-1255: async and in its own process group, so the watchdog can kill a hung tick.
          runTick: (onExit) => {
            const child = spawn(
              process.execPath,
              [
                path.join(cliBin, 'cli-hierarchy.mjs'),
                'tick',
                '--by',
                'scheduler',
                '--board-dir',
                boardDir,
              ],
              { cwd, stdio: 'ignore', detached: true },
            );
            child.on('exit', onExit);
            child.on('error', onExit);
            return child.pid;
          },
        });
        startScheduler({
          wakeFile: path.join(boardDir, '.reconcile-wake'),
          timerOpenMs: timers.timerOpenMs,
          timerIdleMs: timers.timerIdleMs,
          reconcile: () => {
            // AISDLC-1189: skip the pass while the dispatch tick's own pass holds the lock.
            if (!acquireReconcileLock(boardDir, clockNow())) {
              return listLanding(boardDir).filter((r) => !r.landed).length;
            }
            try {
              const facts = pass();
              if (facts) {
                // AISDLC-1644: no report here; stdout is reconcile.log and the report is ~60 KB.
                runReconcile(facts);
                logRows(facts);
              }
            } finally {
              releaseReconcileLock(boardDir);
            }
            return listLanding(boardDir).filter((r) => !r.landed).length;
          },
        });
        return new Promise<number>(() => {});
      }
      const facts = pass();
      if (!facts) {
        process.stderr.write('cli-dispatch reconcile: could not read the open PRs\n');
        return 1;
      }
      out(runReconcile(facts));
      logRows(facts);
      return 0;
    }

    case 'close-superseded': {
      // AISDLC-1011 (DEC-0266): the one close path; exit 3 when the PR is not provably superseded.
      const pr = Number.parseInt(argv[1] ?? '', 10);
      if (Number.isNaN(pr)) {
        process.stderr.write('cli-dispatch close-superseded: <pr> must be a number\n');
        return 2;
      }
      const r = closeSupersededPr(createSystemRunner(), {
        cwd: deps.cwd ?? process.cwd(),
        boardDir,
        pr,
        now: clockNow,
      });
      if (!r.closed) {
        process.stderr.write(`cli-dispatch close-superseded: not closed: ${r.reason}\n`);
        return 3;
      }
      out({ closed: pr, supersededBy: r.supersededBy });
      return 0;
    }

    case 'rule': {
      // AISDLC-903: keep a planner ruling on the task so it outlives the dispatch session's clears.
      const taskId = argv[1] && !argv[1].startsWith('--') ? argv[1] : (flags['task-id'] ?? '');
      if (!TASK_ID_RE.test(taskId)) {
        process.stderr.write(`cli-dispatch rule: '${taskId}' is not a valid task id\n`);
        return 2;
      }
      try {
        if (flags['clear'] !== undefined) {
          out({ ok: true, taskId, cleared: clearRuling(boardDir, taskId) });
          return 0;
        }
        const text = flags['text'];
        if (!text || text === 'true') {
          process.stderr.write('cli-dispatch rule: --text <ruling> is required (or --clear)\n');
          return 2;
        }
        const until = flags['until'];
        const by = flags['by'];
        out({
          ok: true,
          taskId,
          ruling: setRuling(boardDir, taskId, {
            text,
            ...(until === undefined ? {} : { until }),
            ...(by === undefined ? {} : { by }),
          }),
        });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch rule: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'reprioritize': {
      const positional = argv[1] && !argv[1].startsWith('--') ? argv[1] : undefined;
      const taskId = flags['task-id'] ?? positional;
      const rawPriority = flags['priority'];
      const priority = rawPriority === undefined ? NaN : Number(rawPriority);
      if (!taskId || !Number.isFinite(priority)) {
        process.stderr.write(
          'cli-dispatch reprioritize: <task-id> and --priority <n> are required\n',
        );
        return 2;
      }
      const note = flags['note'];
      try {
        const written = reprioritizeQueued(boardDir, taskId, {
          priority,
          ...(note !== undefined ? { note } : {}),
        });
        const resumeNote = readQueuedManifest(boardDir, taskId)?.resume?.note;
        out({
          ok: true,
          path: written,
          priority,
          ...(resumeNote !== undefined ? { resumeNote: resumeNote.split('\n')[0] } : {}),
        });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch reprioritize: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'rebuild': {
      // AISDLC-1130: derive done/failed/queued entries from GitHub PR state and backlog/.
      if (flags['from-github'] !== 'true') {
        process.stderr.write('cli-dispatch rebuild: --from-github is required\n');
        return 2;
      }
      const cwd = deps.cwd ?? process.cwd();
      let plan;
      try {
        const prs = deps.listAllPrs ? deps.listAllPrs() : listAllPrs(createSystemRunner(), cwd);
        plan = classifyRebuild(prs, backlogTaskIds(path.join(cwd, 'backlog', 'completed')));
      } catch (err) {
        process.stderr.write(
          `cli-dispatch rebuild: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
      if (flags['dry-run'] === 'true') {
        out({ dryRun: true, counts: plan.counts, items: plan.items });
        return 0;
      }
      let baseSha: string;
      try {
        baseSha = resolveBaseSha(cwd);
      } catch {
        baseSha = '0000000';
      }
      const written = applyRebuild(plan, { boardDir, repoRoot: cwd, baseSha, now: clockNow() });
      out({ dryRun: false, planned: plan.counts, written });
      return 0;
    }

    case 'restore': {
      const backup = requireFlag(flags, 'backup');
      try {
        restoreBoard(path.resolve(backup), boardDir, flags['force'] === 'true');
        out({ ok: true, restored: path.resolve(backup), boardDir });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch restore: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'backup': {
      const cwd = deps.cwd ?? process.cwd();
      try {
        out(backupBoard(boardDir, flags['backup-dir'] ?? backupDirFor(cwd), clockNow()));
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch backup: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'peek': {
      if (flags['order'] !== undefined) {
        out(peekQueueOrder(boardDir));
        return 0;
      }
      out(peekQueue(boardDir));
      return 0;
    }

    case 'claim': {
      const kind = flags['worker-kind'];
      if (!kind) {
        process.stderr.write('cli-dispatch claim: --worker-kind is required\n');
        return 2;
      }
      if (kind !== 'in-session-agent' && kind !== 'claude-p-shell') {
        process.stderr.write(`cli-dispatch claim: invalid --worker-kind '${kind}'\n`);
        return 2;
      }
      const named = flags['worker'];
      const legacy = flags['worker-id'];
      if (named !== undefined && legacy !== undefined && named !== legacy) {
        process.stderr.write('cli-dispatch claim: --worker and --worker-id disagree\n');
        return 2;
      }
      const workerId = named ?? legacy;
      if (workerId !== undefined && (workerId === '' || workerId === 'true')) {
        process.stderr.write('cli-dispatch claim: --worker needs a non-empty name\n');
        return 2;
      }
      const waitRaw = flags['wait'];
      if (waitRaw !== undefined && !/^[0-9]+$/.test(waitRaw)) {
        process.stderr.write(
          `cli-dispatch claim: --wait must be a whole number of seconds (got '${waitRaw}')\n`,
        );
        return 2;
      }
      let result: ClaimResult;
      try {
        result =
          waitRaw === undefined
            ? claimNext(
                boardDir,
                kind as WorkerKind,
                undefined,
                workerId === undefined ? {} : { workerId },
              )
            : await claimWithWait(boardDir, kind as WorkerKind, {
                waitSec: Number.parseInt(waitRaw, 10),
                ...(workerId === undefined ? {} : { workerId }),
              });
      } catch (err) {
        if (!(err instanceof OneClaimPerWorkerError) && !(err instanceof UndeliveredPrError)) {
          throw err;
        }
        process.stderr.write(`cli-dispatch claim: ${err.message}\n`);
        return 1;
      }
      if (!result.claimed) {
        out({ claimed: false });
        return 0;
      }
      out({
        claimed: true,
        manifestPath: result.manifestPath,
        manifest: result.manifest,
        ...(result.manifest?.resume
          ? { resumeFeedback: formatResumeFeedback(result.manifest.resume) }
          : {}),
      });
      return 0;
    }

    case 'collect-verdicts': {
      const includeFailed = flags['include-failed'] === 'true' || flags['include-failed'] === '1';
      const verdicts = collectVerdicts(boardDir, { includeFailed });
      out(verdicts);
      return 0;
    }

    case 'write-verdict': {
      const taskId = requireFlag(flags, 'task-id');
      const outcome = requireFlag(flags, 'outcome') as VerdictOutcome;
      // An executor caller must name itself and must hold the claim, exactly as
      // `complete` requires. A mistake-guard, not authentication: the claim's
      // recorded name is readable from the inflight manifest. Nothing is written
      // on a refusal. Any other caller (a worker, the conductor, an unresolved
      // session) keeps the legacy behaviour, unnamed claims included.
      const role = (deps.callerRole ?? (() => resolveCallerRole(boardDir)))();
      let workerId: string;
      if (role === 'executor') {
        const worker = flags['worker'];
        if (worker === undefined || worker === '' || worker === 'true') {
          process.stderr.write(
            'cli-dispatch write-verdict: an executor must pass --worker, the name recorded when the task was claimed\n',
          );
          return 2;
        }
        const legacyWorker = flags['worker-id'];
        if (legacyWorker !== undefined && legacyWorker !== worker) {
          process.stderr.write('cli-dispatch write-verdict: --worker and --worker-id disagree\n');
          return 2;
        }
        try {
          workerId = assertClaimHolder(boardDir, taskId, worker);
        } catch (err) {
          process.stderr.write(
            `cli-dispatch write-verdict: ${err instanceof Error ? err.message : String(err)}\n`,
          );
          return 1;
        }
      } else {
        workerId = resolveWorkerId(boardDir, flags, taskId) ?? `worker-${process.pid}`;
      }
      const verdict: DispatchVerdict = {
        schemaVersion: 'v1',
        taskId,
        outcome,
        completedAt: flags['completed-at'] ?? new Date().toISOString(),
        workerId,
      };
      if (flags['worker-kind']) {
        verdict.workerKind = flags['worker-kind'] as WorkerKind;
      }
      if (flags['commit-sha']) verdict.commitSha = flags['commit-sha'];
      if (flags['pushed-branch']) verdict.pushedBranch = flags['pushed-branch'];
      if (flags['pr-url']) verdict.prUrl = flags['pr-url'];
      if (flags['notes']) verdict.notes = flags['notes'];
      if (flags['cause']) verdict.cause = flags['cause'];
      if (flags['retry-after']) {
        verdict.retryAfter = Number.parseInt(flags['retry-after'], 10);
      }
      if (flags['verifications']) {
        verdict.verifications = JSON.parse(
          flags['verifications'],
        ) as DispatchVerdict['verifications'];
      }
      if (flags['acceptance-criteria-met']) {
        verdict.acceptanceCriteriaMet =
          (JSON.parse(flags['acceptance-criteria-met']) as number[]) ?? [];
      }
      if (flags['duration-ms']) {
        verdict.durationMs = Number.parseInt(flags['duration-ms'], 10);
      }
      if (flags['iterations-attempted']) {
        verdict.iterationsAttempted = Number.parseInt(flags['iterations-attempted'], 10);
      }
      if (flags['session-id']) {
        verdict.sessionId = flags['session-id'];
      }
      const target = writeVerdict(boardDir, verdict);
      out({ ok: true, path: target });
      return 0;
    }

    case 'complete': {
      const taskId = requireFlag(flags, 'task-id');
      const outcome = requireFlag(flags, 'outcome');
      const workerId = requireFlag(flags, 'worker');
      const prRaw = flags['pr'];
      let prNumber: number | undefined;
      if (prRaw !== undefined) {
        if (!/^[0-9]+$/.test(prRaw)) {
          process.stderr.write(`cli-dispatch complete: --pr must be a number (got '${prRaw}')\n`);
          return 2;
        }
        prNumber = Number.parseInt(prRaw, 10);
      }
      try {
        const result = completeTask(boardDir, {
          taskId,
          outcome,
          ...(prNumber === undefined ? {} : { prNumber }),
          ...(flags['pr-url'] ? { prUrl: flags['pr-url'] } : {}),
          followUpIds: splitIdList(flags['follow-ups']),
          decisionIds: splitIdList(flags['decisions']),
          ...(flags['notes'] ? { notes: flags['notes'] } : {}),
          ...(flags['cause'] ? { cause: flags['cause'] } : {}),
          ...(flags['resume-after'] ? { resumeAfter: flags['resume-after'] } : {}),
          workerId,
        });
        out({ ok: true, path: result.verdictPath, state: result.state });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch complete: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'record-agent': {
      // AISDLC-564: persist the recovery key (agentId) of a dispatched subagent.
      const taskId = requireFlag(flags, 'task-id');
      const agentId = requireFlag(flags, 'agent-id');
      const worktreePath = requireFlag(flags, 'worktree');
      if (!TASK_ID_RE.test(taskId)) {
        process.stderr.write(`cli-dispatch record-agent: '${taskId}' is not a valid task id\n`);
        return 2;
      }
      const session = recordAgentSession(boardDir, {
        taskId,
        agentId,
        worktreePath,
        ...(flags['transcript'] && flags['transcript'] !== 'true'
          ? { transcriptPath: flags['transcript'] }
          : {}),
      });
      out({ ok: true, session });
      return 0;
    }

    case 'sessions': {
      // AISDLC-564: read the recovery records straight from the repo.
      const sessions = listSessions(boardDir).sort((a, b) => a.taskId.localeCompare(b.taskId));
      if (flags['json'] === 'true') {
        out(sessions);
        return 0;
      }
      process.stdout.write(
        sessions.length === 0
          ? 'no session records\n'
          : sessions.map((s) => formatSessionLine(s)).join('\n') + '\n',
      );
      return 0;
    }

    case 'next-subid': {
      const parent = argv[1] && !argv[1].startsWith('--') ? argv[1] : flags['task-id'];
      if (!parent) {
        process.stderr.write('cli-dispatch next-subid: a task id is required\n');
        return 2;
      }
      const workDir = path.resolve(flags['work-dir'] ?? process.cwd());
      let openPrFiles: string[] = [];
      let openPrScan: 'ok' | 'unavailable' = 'ok';
      try {
        openPrFiles = (deps.openPrFiles ?? (() => listOpenPrFiles(workDir)))();
      } catch (err) {
        openPrScan = 'unavailable';
        process.stderr.write(
          `cli-dispatch next-subid: open pull requests could not be listed (${err instanceof Error ? err.message : String(err)}); the id is checked against the backlog and the board only\n`,
        );
      }
      try {
        out({ subId: nextSubId({ taskId: parent, workDir, boardDir, openPrFiles }), openPrScan });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch next-subid: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 2;
      }
    }

    case 'write-resume-signal': {
      const taskId = requireFlag(flags, 'task-id');
      const feedback = requireFlag(flags, 'feedback');
      const signal: ResumeSignal = {
        schemaVersion: 'v1',
        taskId,
        feedback,
        triggeredAt: flags['triggered-at'] ?? new Date().toISOString(),
        triggeredBy: flags['triggered-by'] ?? 'conductor',
        priorOutcome: 'iterate-needed',
      };
      if (flags['prior-iteration']) {
        signal.priorIteration = Number.parseInt(flags['prior-iteration'], 10);
      }
      const writeOpts: { iterationBudget?: number; iterationsAttempted?: number } = {};
      if (flags['iteration-budget']) {
        writeOpts.iterationBudget = Number.parseInt(flags['iteration-budget'], 10);
      }
      if (flags['iterations-attempted']) {
        writeOpts.iterationsAttempted = Number.parseInt(flags['iterations-attempted'], 10);
      }
      try {
        const target = writeResumeSignal(boardDir, signal, writeOpts);
        out({ ok: true, path: target });
        return 0;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        out({ ok: false, error: message });
        return 1;
      }
    }

    case 'read-resume-signal': {
      const taskId = requireFlag(flags, 'task-id');
      const signal = readResumeSignal(boardDir, taskId);
      if (!signal) {
        out({ present: false });
        return 0;
      }
      out({ present: true, signal });
      return 0;
    }

    case 'remove-resume-signal': {
      const taskId = requireFlag(flags, 'task-id');
      removeResumeSignal(boardDir, taskId);
      out({ ok: true });
      return 0;
    }

    case 'list-resume-signals': {
      // MAJOR #3 (iteration-2 review): filesystem-durable resume discovery.
      // The Worker scans this list BEFORE falling back to its
      // AI_SDLC_DISPATCH_RESUME_TASK_ID env var so a Worker-session restart
      // between Conductor's resume-write and Worker's next tick doesn't
      // strand the inflight slot until the stale-heartbeat sweep reaps it.
      const signals = listResumeSignals(boardDir);
      out({ signals });
      return 0;
    }

    case 'probe-iteration-budget': {
      const taskId = requireFlag(flags, 'task-id');
      const probe = probeIterationBudget(boardDir, taskId);
      // Strip the manifest from the JSON output — the manifest is already
      // available via `claim` / `peek`, and including it would balloon the
      // bash-callable surface unnecessarily.
      out({
        taskId,
        attempts: probe.attempts,
        budget: probe.budget,
        exhausted: probe.exhausted,
        hasManifest: probe.manifest !== undefined,
      });
      return 0;
    }

    case 'write-iteration-exhausted': {
      const taskId = requireFlag(flags, 'task-id');
      const iterationsAttempted = Number.parseInt(requireFlag(flags, 'iterations-attempted'), 10);
      const iterationBudget = Number.parseInt(requireFlag(flags, 'iteration-budget'), 10);
      const args: Parameters<typeof writeIterationExhaustedDiagnostic>[1] = {
        taskId,
        iterationsAttempted,
        iterationBudget,
      };
      if (flags['worker-id']) args.workerId = flags['worker-id'];
      if (flags['worker-kind']) args.workerKind = flags['worker-kind'] as WorkerKind;
      if (flags['notes']) args.notes = flags['notes'];
      const target = writeIterationExhaustedDiagnostic(boardDir, args);
      out({ ok: true, path: target });
      return 0;
    }

    case 'push-only-check': {
      // AISDLC-849: the executor's push-only gate. A missing verdict file is not a
      // refusal when the branch content still matches an approval envelope: the
      // verdict step runs (verdictMissing) instead of a developer rerun.
      const taskId = requireFlag(flags, 'task-id');
      const worktree = path.resolve(flags['worktree'] ?? process.cwd());
      const decision = await evaluatePushOnly(worktree, taskId, {
        contentMatches: () =>
          headVerdictCovers(path.resolve(flags['work-dir'] ?? process.cwd()), worktree),
      });
      out(decision);
      return decision.mode === 'push-only' ? 0 : 1;
    }

    case 'remove-verdict': {
      const taskId = requireFlag(flags, 'task-id');
      const from = (flags['from'] ?? 'done') as 'done' | 'failed';
      // AISDLC-868: `--from failed` also drops the failed/ manifest when asked
      // (`--with-manifest`) or when the task already sits in backlog/completed
      // (the AISDLC-800 invariant); otherwise a live resume keeps its manifest.
      const workDir = path.resolve(flags['work-dir'] ?? process.cwd());
      const completed = path.join(workDir, 'backlog', 'completed');
      const inCompleted =
        existsSync(completed) &&
        readdirSync(completed).some((f) =>
          f.toLowerCase().startsWith(`${taskId.toLowerCase()} - `),
        );
      if (flags['unland'] === 'true') {
        const reason = flags['reason'];
        if (from !== 'done' || !reason || reason === 'true') {
          process.stderr.write(
            'cli-dispatch remove-verdict --unland: needs --from done and --reason <text>\n',
          );
          return 2;
        }
        try {
          const removed = unlandTask(boardDir, taskId, reason, {
            run: deps.ghRun ?? createSystemRunner(),
            cwd: workDir,
            withManifest: flags['with-manifest'] === 'true',
          });
          out({ ok: true, unlanded: taskId, removed });
          return 0;
        } catch (err) {
          process.stderr.write(
            `cli-dispatch remove-verdict --unland: ${err instanceof Error ? err.message : String(err)}\n`,
          );
          return 1;
        }
      }
      removeVerdict(boardDir, taskId, from, {
        withManifest: flags['with-manifest'] === 'true' || inCompleted,
      });
      out({ ok: true });
      return 0;
    }

    case 'heartbeat': {
      const taskId = requireFlag(flags, 'task-id');
      const workerId = resolveWorkerId(boardDir, flags, taskId) ?? requireFlag(flags, 'worker-id');
      const workerKind = requireFlag(flags, 'worker-kind') as WorkerKind;
      const hb: InflightHeartbeat = {
        taskId,
        workerId,
        workerKind,
        startedAt: flags['started-at'] ?? new Date().toISOString(),
        lastHeartbeat: new Date().toISOString(),
      };
      if (flags['current-step']) hb.currentStep = flags['current-step'];
      if (flags['pid']) hb.pid = Number.parseInt(flags['pid'], 10);
      writeHeartbeat(boardDir, hb);
      out({ ok: true });
      return 0;
    }

    case 'sweep': {
      const staleMs = intFlag(flags, 'stale-ms');
      if (staleMs === null) return 2;
      const result = sweepStaleHeartbeats(boardDir, { staleMs });
      out(result);
      return 0;
    }

    case 'retire-landed': {
      // AISDLC-1428: a task whose file is not completed on main has not landed.
      out(
        retireLandedSweep(
          boardDir,
          listLanding(boardDir),
          completedTaskIdsOnMain(deps.cwd ?? process.cwd()),
        ),
      );
      return 0;
    }

    case 'release': {
      const taskId = requireFlag(flags, 'task-id');
      if (
        TASK_ID_RE.test(taskId) &&
        existsSync(path.join(boardDir, 'done', `${taskId}.verdict.json`))
      ) {
        // AISDLC-1518: a finished task is never requeued, and its claim must not outlive the verdict.
        out({ released: dropFinishedClaim(boardDir, taskId), requeued: false });
        return 0;
      }
      const reasonFlag = flags['reason'];
      try {
        const result = guardedRelease(boardDir, taskId, {
          workDir: path.resolve(flags['work-dir'] ?? deps.cwd ?? '.'),
          force: flags['force'] === 'true',
          ...(reasonFlag !== undefined && reasonFlag !== 'true' ? { reason: reasonFlag } : {}),
          ...(flags['worker'] ? { by: flags['worker'] } : {}),
        });
        out(result);
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch release: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'dequeue': {
      const taskId = requireFlag(flags, 'task-id');
      const reason = flags['reason'];
      if (!reason || reason === 'true') {
        process.stderr.write('cli-dispatch dequeue: --reason <text> is required\n');
        return 2;
      }
      try {
        out({ ok: true, retired: retireQueued(boardDir, taskId, reason) });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch dequeue: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'write-manifest': {
      // AISDLC-901: correct the branch of an already queued manifest.
      const branchFlag = flags['branch'];
      const fromPr = flags['from-pr'];
      if (branchFlag !== undefined || fromPr !== undefined) {
        const positional = argv[1] && !argv[1].startsWith('--') ? argv[1] : undefined;
        const taskId = flags['task-id'] ?? positional;
        if (!taskId) {
          process.stderr.write('cli-dispatch write-manifest: a task id is required\n');
          return 2;
        }
        let branch: string | undefined = branchFlag;
        if (fromPr !== undefined) {
          if (deps.prHeadBranch) {
            branch = deps.prHeadBranch(fromPr);
          } else {
            const view = createSystemRunner()(
              'gh',
              ['pr', 'view', fromPr, '--json', 'headRefName', '--jq', '.headRefName'],
              { cwd: deps.cwd ?? process.cwd() },
            );
            branch = view.status === 0 ? view.stdout.trim() : undefined;
          }
        }
        if (!branch || branch === 'true') {
          process.stderr.write('cli-dispatch write-manifest: could not resolve the branch\n');
          return 2;
        }
        if (isFilingBranch(branch)) {
          process.stderr.write(
            `cli-dispatch write-manifest: refused: ${branch} is a filing branch\n`,
          );
          return 1;
        }
        try {
          out({ ok: true, path: replaceQueuedBranch(boardDir, taskId, branch), branch });
          return 0;
        } catch (err) {
          process.stderr.write(
            `cli-dispatch write-manifest: ${err instanceof Error ? err.message : String(err)}\n`,
          );
          return 1;
        }
      }
      const jsonPath = requireFlag(flags, 'json');
      const manifest = JSON.parse(readFileSync(jsonPath, 'utf-8')) as DispatchManifest;
      const target = writeManifest(boardDir, manifest);
      out({ ok: true, path: target });
      return 0;
    }

    // -----------------------------------------------------------------------
    // Pattern X (AISDLC-396) — in-session background Agent dispatch.
    //
    // Conductor (running in the slash command body) emits a manifest, claims
    // it into inflight/, and ALSO writes a bg-agent-request/ file that the
    // slash command body's Step 2.5 sweep picks up and converts into an
    // actual `Agent` tool call. Filesystem coordination because plugin
    // subagents can't use `Agent` directly (AISDLC-98).
    // -----------------------------------------------------------------------

    case 'dispatch-bg-agent': {
      // Reads the manifest at `--manifest-path` and writes a synthetic
      // bg-agent-request describing the dev dispatch. The slash command
      // body's next-step sweep fires the `Agent` tool call from this.
      const manifestPath = requireFlag(flags, 'manifest-path');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as DispatchManifest;
      // Concurrency cap — Conductor MUST respect inSessionAgentMaxSessions.
      // We re-check here as a defense-in-depth measure even though the
      // Conductor's Step 5 also gates on `peek` before calling us.
      //
      // AISDLC-396 round-2 MAJOR-3 fix — cap precedence:
      //   1. Explicit `--max-sessions <n>` flag wins (operator override or
      //      slash command body passing the resolved cap forward).
      //   2. Fall back to `spec.parallelism.inSessionAgentMaxSessions` from
      //      `<workDir>/.ai-sdlc/dispatch-config.yaml` (where workDir is
      //      derived from `--work-dir` flag OR the boardDir's parent's parent —
      //      .ai-sdlc/dispatch/ → .ai-sdlc/ → workDir).
      //   3. Final fallback: DEFAULT_IN_SESSION_AGENT_MAX_SESSIONS (4).
      // Previously the yaml field was non-functional: the CLI always used 4
      // and the operator's `inSessionAgentMaxSessions: 6` setting was silently
      // ignored.
      const yamlMaxSessions = resolveYamlInSessionAgentMaxSessions(flags, boardDir);
      const fallback = yamlMaxSessions ?? DEFAULT_IN_SESSION_AGENT_MAX_SESSIONS;
      const maxSessions = parseMaxSessions(flags, fallback);
      const inFlight = countInFlightBgAgents(boardDir);
      // Subtract the manifest we're about to dispatch FOR — it's already
      // counted in inflight (the Conductor's Step 5 claims before calling
      // us) so the comparison is against "other tasks already in flight".
      const otherInFlight = Math.max(0, inFlight - 1);
      if (otherInFlight >= maxSessions) {
        out({
          ok: false,
          error: `dispatch-bg-agent: in-flight count ${otherInFlight} already meets cap ${maxSessions}; refuse to dispatch`,
          inFlight: otherInFlight,
          maxSessions,
        });
        return 1;
      }
      const writeOpts: { requestedAt?: string; requestedBy?: string } = {};
      if (flags['requested-at']) writeOpts.requestedAt = flags['requested-at'];
      if (flags['requested-by']) writeOpts.requestedBy = flags['requested-by'];
      try {
        const target = writeBgAgentRequest(boardDir, manifest, writeOpts);
        out({ ok: true, path: target, taskId: manifest.taskId });
        return 0;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        out({ ok: false, error: message });
        return 1;
      }
    }

    case 'list-bg-agent-requests': {
      // The slash command body's Step 2.5 sweep enumerates pending
      // requests with this. Returns oldest-first by requestedAt so the
      // sweep fires dispatches in FIFO order.
      const requests = listBgAgentRequests(boardDir);
      out({ requests });
      return 0;
    }

    case 'remove-bg-agent-request': {
      // The slash command body's Step 2.5 sweep calls this after firing
      // the Agent call (status moves implicitly: pending → fired → file
      // removed when the dev verdict lands). Idempotent.
      const taskId = requireFlag(flags, 'task-id');
      removeBgAgentRequest(boardDir, taskId);
      out({ ok: true });
      return 0;
    }

    case 'prune-orphaned-bg-agent-requests': {
      // Garbage-collect requests whose corresponding inflight manifest has
      // been reaped by the stale-heartbeat sweeper. Safe to call every tick.
      const pruned = pruneOrphanedBgAgentRequests(boardDir);
      out({ pruned });
      return 0;
    }

    case 'count-in-flight-bg-agents': {
      // Conductor's Step 5 backpressure probe — returns the union count of
      // pending requests + inflight manifests (deduplicated by taskId).
      const count = countInFlightBgAgents(boardDir);
      out({ count });
      return 0;
    }

    // -----------------------------------------------------------------------
    // Stale-cache reverify (AISDLC-449) — Step 6.5 of orchestrator-tick.
    //
    // The skill body passes the blocked-PR observation it gathered this tick
    // (PR numbers + per-PR failing-check signatures) plus the dispatch count.
    // This subcommand reads/updates the persisted passive-tick counter and
    // tells the skill body whether the reverify gate should fire (K
    // consecutive no-change ticks with no new dispatch). When `--fresh` is
    // also supplied (a freshly-fetched check-signature map from a `gh pr
    // checks` re-fetch), it ALSO classifies each blocked PR as `new-signal`
    // (AC-3 — surface via Decision Catalog / AskUserQuestion) vs
    // `same-blocker` (AC-4 — escalate timebox urgency).
    // -----------------------------------------------------------------------
    case 'reverify-blocked-prs': {
      // `--blocked-prs` is a JSON array of {prNumber, checkSignature}.
      // Default to an empty observation so a tick with nothing blocked
      // simply resets the counter.
      let blockedPrs: BlockedPrSignature[] = [];
      if (flags['blocked-prs']) {
        try {
          const parsed = JSON.parse(flags['blocked-prs']) as unknown;
          if (Array.isArray(parsed)) {
            blockedPrs = parsed
              .filter(
                (p): p is BlockedPrSignature =>
                  p !== null &&
                  typeof p === 'object' &&
                  typeof (p as BlockedPrSignature).prNumber === 'string' &&
                  typeof (p as BlockedPrSignature).checkSignature === 'string',
              )
              .map((p) => ({ prNumber: p.prNumber, checkSignature: p.checkSignature }));
          }
        } catch (err) {
          out({ ok: false, error: `invalid --blocked-prs JSON: ${(err as Error).message}` });
          return 1;
        }
      }
      const dispatchCount = flags['dispatch-count']
        ? Number.parseInt(flags['dispatch-count'], 10)
        : 0;
      const kOverride = flags['k'] ? Number.parseInt(flags['k'], 10) : undefined;
      const prev = readPassiveTickState(boardDir);
      const { next, shouldReverify, k } = updatePassiveTickState(
        prev,
        {
          blockedPrs,
          dispatchCount: Number.isFinite(dispatchCount) ? dispatchCount : 0,
        },
        kOverride !== undefined && Number.isFinite(kOverride) ? { k: kOverride } : {},
      );
      // Persist unless the caller asked for a dry-run probe (used by the
      // skill body to peek without advancing the counter — rare).
      if (flags['dry-run'] !== 'true') {
        writePassiveTickState(boardDir, next);
      }

      // Optional classification when a fresh signature map is supplied.
      let classifications: ReturnType<typeof classifyReverifyBatch> | undefined;
      if (flags['fresh']) {
        try {
          const fresh = JSON.parse(flags['fresh']) as Record<string, string>;
          // Classify against the PREVIOUS observation's cached signatures —
          // those are the "cached blockers" we're reverifying.
          classifications = classifyReverifyBatch(prev.lastBlockedPrs, fresh);
        } catch (err) {
          out({ ok: false, error: `invalid --fresh JSON: ${(err as Error).message}` });
          return 1;
        }
      }

      out({
        ok: true,
        shouldReverify,
        k,
        consecutiveNoChangeTicks: next.consecutiveNoChangeTicks,
        blockedPrs,
        ...(classifications ? { classifications } : {}),
      });
      return 0;
    }

    case 'reverify-k': {
      // Convenience probe: print the resolved K (env + default). The skill
      // body uses this to log the active grace window.
      const kOverride = flags['k'] ? Number.parseInt(flags['k'], 10) : undefined;
      const k = resolveReverifyK(
        kOverride !== undefined && Number.isFinite(kOverride) ? { override: kOverride } : {},
      );
      out({ ok: true, k });
      return 0;
    }

    case 'enqueue': {
      const workDir = path.resolve(flags['work-dir'] ?? '.');
      try {
        let entries: EnqueueEntry[];
        if (flags['from-brief']) {
          entries = briefToEnqueueEntries(
            parseBrief(readFileSync(path.resolve(flags['from-brief']), 'utf-8')),
          );
          const ctx = loadEligibilityContext(boardDir, workDir);
          const unresolved = findUnresolvedAfter(
            entries,
            (id) => ctx.doneTaskIds.has(id) || (ctx.isDoneOnMain?.(id) ?? false),
          );
          if (unresolved.length > 0) {
            throw new Error(`after id neither in the brief nor done: ${unresolved.join(', ')}`);
          }
        } else {
          const ids = argv.flatMap((tok, i) =>
            tok === '--task' && argv[i + 1] ? [argv[i + 1]!] : [],
          );
          if (ids.length === 0) {
            process.stderr.write(
              'cli-dispatch enqueue: pass --task <id> (repeatable) or --from-brief <path>\n',
            );
            return 2;
          }
          const shared: Omit<EnqueueEntry, 'taskId'> = {};
          if (flags['after'])
            shared.after = flags['after']
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean);
          if (flags['group']) shared.sequenceGroup = flags['group'];
          const priority = intFlag(flags, 'priority');
          const wave = intFlag(flags, 'wave');
          if (priority === null || wave === null) return 2;
          if (priority !== undefined) shared.priority = priority;
          if (wave !== undefined) shared.wave = wave;
          entries = ids.map((taskId) => ({ taskId, ...shared }));
        }
        const paths = enqueueTasks(boardDir, entries, {
          baseSha: flags['base-sha'] ?? resolveBaseSha(workDir),
          dispatchedBy: flags['dispatched-by'] ?? `operator-${process.pid}`,
          resolveTaskFile: (id) => findTaskFileRelative(id, workDir),
          workDir,
        });
        out({ ok: true, enqueued: entries.map((e) => e.taskId), paths });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch enqueue: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'board': {
      const entries = listBoard(boardDir);
      if (flags['json'] === 'true') {
        out(entries);
        return 0;
      }
      process.stdout.write(formatBoard(entries));
      const shadow = rankingShadow(boardDir);
      if (shadow) process.stdout.write(`${shadow}\n`);
      return 0;
    }

    case 'block': {
      const taskId = requireFlag(flags, 'task-id');
      const reason = requireFlag(flags, 'reason');
      if (!TASK_ID_RE.test(taskId)) {
        process.stderr.write(`cli-dispatch block: '${taskId}' is not a valid task id\n`);
        return 2;
      }
      const by = flags['by'] || process.env['HIERARCHY_SESSION'] || 'dispatch';
      const result = blockQueued(boardDir, taskId, reason, by);
      if (!result.ok) {
        process.stderr.write(`cli-dispatch block: ${result.reason}\n`);
        return 1;
      }
      out({ ok: true, taskId, alreadyBlocked: result.alreadyBlocked });
      return 0;
    }

    case 'unblock': {
      const taskId = requireFlag(flags, 'task-id');
      if (!TASK_ID_RE.test(taskId)) {
        process.stderr.write(`cli-dispatch unblock: '${taskId}' is not a valid task id\n`);
        return 2;
      }
      if (!unblockManifest(boardDir, taskId)) {
        process.stderr.write(`cli-dispatch unblock: ${taskId} is not parked in blocked/\n`);
        return 1;
      }
      out({ ok: true, taskId });
      return 0;
    }

    case 'reap': {
      const opts: Parameters<typeof requeueStaleInflight>[1] = {};
      const staleMs = intFlag(flags, 'stale-ms');
      const retryLimit = intFlag(flags, 'retry-limit');
      if (staleMs === null || retryLimit === null) return 2;
      if (staleMs !== undefined) opts.staleMs = staleMs;
      if (retryLimit !== undefined) opts.retryLimit = retryLimit;
      if (flags['roster']) {
        let names: unknown;
        try {
          names = JSON.parse(readFileSync(path.resolve(flags['roster']), 'utf-8'));
        } catch (err) {
          process.stderr.write(
            `cli-dispatch: --roster must be a readable JSON file (${err instanceof Error ? err.message : String(err)})\n`,
          );
          return 2;
        }
        if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) {
          process.stderr.write('cli-dispatch: --roster must be a JSON array of strings\n');
          return 2;
        }
        opts.roster = new Set(names as string[]);
      }
      out(requeueStaleInflight(boardDir, opts));
      return 0;
    }

    case 'requeue': {
      const taskId = requireFlag(flags, 'task-id');
      if (!TASK_ID_RE.test(taskId)) {
        process.stderr.write(`cli-dispatch requeue: '${taskId}' is not a valid task id\n`);
        return 2;
      }
      const cwd = deps.cwd ?? process.cwd();
      const caller = checkDispatchCaller({
        label: 'cli-dispatch requeue',
        cwd,
        boardDir,
        workDir: flags['work-dir'],
        worker: flags['worker'],
        identity: deps.identity,
        trustedBoard: deps.trustedBoard,
        installDir: deps.installDir,
      });
      if (!caller.ok) {
        process.stderr.write(`${caller.reason}\n`);
        return 1;
      }
      const granted = deps.operational ?? loadOperational(cwd, cwd);
      if (!granted.has('requeue')) {
        process.stderr.write(
          'cli-dispatch requeue: refused; the repository policy does not grant requeue to the dispatch session. ' +
            'Raise it with `cli-decisions escalate` so the decision is recorded and routed, ' +
            'and once it is answered the operator adds `requeue` to `spec.governance.operational` in .ai-sdlc/agent-role.yaml\n',
        );
        return 1;
      }
      const retryLimit = intFlag(flags, 'retry-limit');
      if (retryLimit === null) return 2;
      if (flags['note'] !== undefined) {
        process.stderr.write(
          'cli-dispatch requeue: --note no longer exists; a task with a pull request re-enters with `cli-dispatch reenter <pr> --note <text>` (AISDLC-882)\n',
        );
        return 2;
      }
      if (retryLimit !== undefined && retryLimit > DEFAULT_REQUEUE_RETRY_LIMIT) {
        process.stderr.write(
          `cli-dispatch requeue: --retry-limit may not exceed ${DEFAULT_REQUEUE_RETRY_LIMIT}; use ${DEFAULT_REQUEUE_RETRY_LIMIT} or less, or escalate with \`cli-decisions escalate\`\n`,
        );
        return 2;
      }
      try {
        out({
          ok: true,
          ...requeueFailed(boardDir, taskId, {
            ...(retryLimit === undefined ? {} : { retryLimit }),
          }),
        });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch requeue: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case 'reenter': {
      const run = runReenter(argv, flags, boardDir, deps, 'session');
      if (!run.ok) {
        process.stderr.write(`${run.message}\n`);
        return run.code;
      }
      const { result, developerRound, workDir } = run;
      // AISDLC-1053: say which path the next resume takes, so dispatch sees whether the note
      // reaches a developer.
      const resumePath =
        result.kind === 'manifest' || result.kind === 'task-note'
          ? developerRound
            ? 'developer-round'
            : await predictResumePath(workDir, result.taskId)
          : undefined;
      if (developerRound && result.kind === 'machine') {
        process.stderr.write(
          'cli-dispatch reenter: --developer-round ignored; the PR was routed to the machine, not a manifest\n',
        );
      }
      out({ ok: true, ...result, ...(resumePath ? { resumePath } : {}) });
      return 0;
    }

    case 'reentry-note': {
      // AISDLC-1454: the planner hands a conflict resolution to a queued re-entry; it pushes nothing.
      const first = argv[1] !== undefined && !argv[1].startsWith('--') ? argv[1] : undefined;
      const target = first ?? flags['task-id'] ?? '';
      if (!target || target === 'true') {
        process.stderr.write('cli-dispatch reentry-note: pass the task id\n');
        return 2;
      }
      let note = flags['note'];
      if (note === undefined && flags['note-file']) {
        const read = readNoteFile(flags['note-file'], boardDir);
        if ('error' in read) {
          process.stderr.write(`cli-dispatch reentry-note: ${read.error}\n`);
          return 2;
        }
        note = read.note;
      }
      if (note === undefined || note === 'true') {
        process.stderr.write(
          'cli-dispatch reentry-note: --note <text> (or --note-file <path>) is required\n',
        );
        return 2;
      }
      const cwd = deps.cwd ?? process.cwd();
      const caller = checkDispatchCaller({
        // The planner decides the conflict and hands the resolution over; it never pushes.
        allowedRoles: ['operator-dispatch', 'planner'],
        label: 'cli-dispatch reentry-note',
        cwd,
        boardDir,
        workDir: flags['work-dir'],
        worker: flags['worker'],
        identity: deps.identity,
        trustedBoard: deps.trustedBoard,
        installDir: deps.installDir,
      });
      if (!caller.ok) {
        process.stderr.write(`${caller.reason}\n`);
        return 1;
      }
      const granted = deps.operational ?? loadOperational(cwd, cwd);
      if (!granted.has('requeue')) {
        process.stderr.write(
          'cli-dispatch reentry-note: refused; the repository policy does not grant requeue to the dispatch session. ' +
            'Raise it with `cli-decisions escalate` so the decision is recorded and routed\n',
        );
        return 1;
      }
      try {
        out({ ok: true, ...attachPlannerNote(boardDir, target, note) });
        return 0;
      } catch (err) {
        process.stderr.write(
          `cli-dispatch reentry-note: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return 1;
      }
    }

    case '':
    case 'help':
    case '--help':
    case '-h': {
      process.stdout.write(HELP_TEXT);
      return 0;
    }

    default: {
      process.stderr.write(`cli-dispatch: unknown subcommand '${subcommand}'\n`);
      process.stderr.write(HELP_TEXT);
      return 2;
    }
  }
}

/** Outcome of {@link runReenter}: the result, or the exit code and the refusal line. */
type ReenterRun =
  | { ok: false; code: number; message: string }
  | { ok: true; result: ReenterResult; developerRound: boolean; workDir: string };

/**
 * AISDLC-1488: how a session that may not run `reenter` asks the dispatch session for it. The dispatch hooks
 * module parses exactly this line from the planner session and runs the command (`classify` in
 * `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts`).
 */
export const REENTER_REQUEST_HINT =
  'The planner asks for it by sending the dispatch session the single line ' +
  '`reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN] [--note-file <absolute path>]`';

/**
 * The `reenter` subcommand up to its result, shared by the CLI and the reconciler.
 *
 * `startedBy` is a code-level argument, never read from argv, the environment or a file:
 * `'session'` (the CLI) requires the caller to be the running dispatch session, or, for
 * `reenter <pr> --executor-round` only, the planner (AISDLC-1481; that form holds the reconcile lock);
 * `'reconciler'` is passed only by {@link reconcilerRunner}, which the reconcile pass
 * builds for its own actions (AISDLC-1453). Both run the location checks (main checkout,
 * trusted board, install location) and the operational `requeue` grant.
 */
function runReenter(
  argv: readonly string[],
  flags: Record<string, string>,
  boardDir: string,
  deps: DispatchCliDeps,
  startedBy: 'session' | 'reconciler',
): ReenterRun {
  const fail = (code: number, message: string): ReenterRun => ({ ok: false, code, message });
  const first = argv[1] !== undefined && !argv[1].startsWith('--') ? argv[1] : undefined;
  const target = first ?? flags['pr'] ?? flags['task-id'] ?? '';
  if (!target || target === 'true') {
    return fail(2, 'cli-dispatch reenter: pass a pull request number or a task id');
  }
  let note = flags['note'];
  if (note === undefined && flags['note-file']) {
    const read = readNoteFile(flags['note-file'], boardDir);
    if ('error' in read) return fail(2, `cli-dispatch reenter: ${read.error}`);
    note = read.note;
  }
  if (note === 'true') {
    return fail(2, 'cli-dispatch reenter: --note <text> (or --note-file <path>) needs a value');
  }
  const cwd = deps.cwd ?? process.cwd();
  // AISDLC-1481: the reconciler routes a no-match PR to the planner, so the planner may order
  // the executor round on a PR. Every other form keeps the dispatch session only.
  const executorRoundOnPr =
    startedBy === 'session' &&
    flags['executor-round'] !== undefined &&
    flags['developer-round'] === undefined &&
    flags['push-only'] === undefined &&
    /^#?\d+$/.test(target.trim());
  const caller =
    startedBy === 'reconciler'
      ? // The reconcile pass carries the trust the tick already has; the location checks
        // still run (no `identity` here, so they are never skipped).
        checkDispatchCaller({
          label: 'cli-dispatch reenter',
          cwd,
          boardDir,
          workDir: flags['work-dir'],
          worker: RECONCILER_WORKER,
          trustedBoard: deps.trustedBoard,
          installDir: deps.installDir,
          skipCallerIdentity: true,
        })
      : checkDispatchCaller({
          label: 'cli-dispatch reenter',
          cwd,
          boardDir,
          workDir: flags['work-dir'],
          worker: flags['worker'],
          identity: deps.identity,
          trustedBoard: deps.trustedBoard,
          installDir: deps.installDir,
          ...(executorRoundOnPr ? { allowedRoles: ['operator-dispatch', 'planner'] } : {}),
        });
  if (!caller.ok) {
    // AISDLC-1488: the planner asks by sending the dispatch session this one line; its host runs it.
    const ask = startedBy === 'session' ? `. ${REENTER_REQUEST_HINT}` : '';
    return fail(1, `${caller.reason}${ask}`);
  }
  // Sending a PR back to an executor is a kind of requeue: the same grant applies.
  const granted = deps.operational ?? loadOperational(cwd, cwd);
  if (!granted.has('requeue')) {
    return fail(
      1,
      'cli-dispatch reenter: refused; the repository policy does not grant requeue to the dispatch session. ' +
        'Raise it with `cli-decisions escalate` so the decision is recorded and routed',
    );
  }
  const workDir = path.resolve(flags['work-dir'] ?? cwd);
  const developerRound = flags['developer-round'] !== undefined;
  // The session's executor round never runs inside a reconcile pass: it holds the lock.
  // AISDLC-1518: it waits for the pass to end, up to a bound, instead of being refused at once.
  if (executorRoundOnPr) {
    const waitFlag = Number(flags['lock-wait-ms'] ?? process.env['AI_SDLC_REENTER_LOCK_WAIT_MS']);
    const waitMs = Number.isFinite(waitFlag) && waitFlag >= 0 ? waitFlag : RECONCILE_LOCK_WAIT_MS;
    if (!acquireReconcileLockWithin(boardDir, waitMs, { sleep: deps.sleepSync })) {
      return fail(
        1,
        `cli-dispatch reenter: refused; a reconcile pass still holds ${path.join(boardDir, 'reconcile.lock')} ` +
          `(${describeReconcileLockHolder(boardDir)}) after waiting ${waitMs} ms; the host retries it on the next tick`,
      );
    }
  }
  try {
    const result = reenter(
      {
        target,
        ...(note === undefined ? {} : { note }),
        ...(developerRound ? { developerRound: true } : {}),
        ...(flags['push-only'] !== undefined ? { pushOnly: true } : {}),
        ...(flags['executor-round'] !== undefined ? { executorRound: true } : {}),
        ...(flags['decision'] && flags['decision'] !== 'true'
          ? { decisionId: flags['decision'] }
          : {}),
      },
      {
        boardDir,
        run: deps.ghRun ?? createSystemRunner(),
        cwd: workDir,
        reenteredBy: caller.name,
        resolveBaseSha: () => flags['base-sha'] ?? resolveBaseSha(workDir),
        resolveTaskFile: (id) => findTaskFileRelative(id, workDir),
      },
    );
    return { ok: true, result, developerRound, workDir };
  } catch (err) {
    return fail(1, `cli-dispatch reenter: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    if (executorRoundOnPr) releaseReconcileLock(boardDir);
  }
}

/** Name the reconciler's re-entries record as `reenteredBy`. */
export const RECONCILER_WORKER = 'reconciler';

/**
 * AISDLC-1453: the runner the reconcile pass hands its action executor. A re-entry the
 * reconciler orders (`land-prep`, `review-resume`, `push-only-reenter`, the developer round)
 * runs in this process instead of a child `cli-dispatch reenter`, which would walk its parent
 * processes for a claude session and refuse when the host runs the pass. Every other
 * command goes to `base` unchanged. Only the exact argv `actionCommands` builds is matched.
 */
export function reconcilerRunner(
  base: CommandRunner,
  cliBin: string,
  deps: DispatchCliDeps,
): CommandRunner {
  const dispatchBin = path.join(cliBin, 'cli-dispatch.mjs');
  return (file, args, options) => {
    if (file !== 'node' || args[0] !== dispatchBin || args[1] !== 'reenter') {
      return base(file, args, options);
    }
    const argv = args.slice(1);
    const { flags } = parseArgv(argv);
    const run = runReenter(argv, flags, resolveBoardDir(flags), deps, 'reconciler');
    return run.ok
      ? { status: 0, stdout: `${JSON.stringify({ ok: true, ...run.result })}\n`, stderr: '' }
      : { status: run.code, stdout: '', stderr: `${run.message}\n` };
  };
}

/** Commit the manifests of a batch are based on: `origin/main`, else `HEAD`. */
export function resolveBaseSha(workDir: string): string {
  for (const ref of ['origin/main', 'HEAD']) {
    try {
      return execFileSync('git', ['rev-parse', ref], { cwd: workDir, encoding: 'utf-8' }).trim();
    } catch {
      /* try the next ref */
    }
  }
  throw new Error('cannot resolve a base commit; pass --base-sha <sha>');
}

/** Render the board listing: one line per manifest, grouped by state. */
export function formatBoard(entries: readonly BoardEntry[]): string {
  if (entries.length === 0) return 'board is empty\n';
  const lines: string[] = [];
  for (const e of entries) {
    const parts = [e.state.padEnd(8), e.taskId];
    if (e.state === 'queue') parts.push(e.eligible ? 'eligible' : `held: ${e.reason}`);
    else if (e.reason) parts.push(e.reason);
    lines.push(parts.join('  '));
  }
  return lines.join('\n') + '\n';
}

function requireFlag(flags: Record<string, string>, name: string): string {
  const v = flags[name];
  if (!v) {
    throw new Error(`cli-dispatch: --${name} is required`);
  }
  return v;
}

/**
 * Parse the `--max-sessions` flag if present, else return the fallback.
 * Validates the value is a non-negative integer; an unparseable value
 * silently falls back so the Conductor isn't stranded on a typo.
 */
function parseMaxSessions(flags: Record<string, string>, fallback: number): number {
  const raw = flags['max-sessions'];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

/**
 * Resolve the yaml `spec.parallelism.inSessionAgentMaxSessions` knob
 * (AISDLC-396 round-2 MAJOR-3 fix). Returns `undefined` when the yaml is
 * missing, the field is absent, OR the value is non-numeric — callers
 * fall through to {@link DEFAULT_IN_SESSION_AGENT_MAX_SESSIONS}.
 *
 * The workDir is derived from `--work-dir <path>` if supplied, otherwise
 * inferred from `boardDir`:
 *   - boardDir = `<workDir>/.ai-sdlc/dispatch` → workDir = `<two parents up>`
 *   - boardDir = `<workDir>/.ai-sdlc/dispatch/` → same
 *   - bespoke boardDir paths (test fixtures pointing at /tmp/...) → workDir
 *     defaults to the boardDir's grandparent if it looks like an `.ai-sdlc`
 *     parent; else we can't locate the yaml and return undefined.
 *
 * Tests can pass `--work-dir <tmp>` explicitly to drive the yaml load.
 */
function resolveYamlInSessionAgentMaxSessions(
  flags: Record<string, string>,
  boardDir: string,
): number | undefined {
  const explicit = flags['work-dir'];
  let workDir: string | undefined = explicit ? path.resolve(explicit) : undefined;
  if (!workDir) {
    // boardDir naming convention: <workDir>/.ai-sdlc/dispatch
    // → two `..` hops up. If boardDir doesn't match, we leave workDir
    // undefined and skip the yaml load (test fixtures often supply ad-hoc
    // tmp dirs that aren't structured as <workDir>/.ai-sdlc/dispatch).
    const parent = path.dirname(boardDir); // .ai-sdlc
    const grandparent = path.dirname(parent); // workDir
    if (path.basename(parent) === '.ai-sdlc') {
      workDir = grandparent;
    }
  }
  if (!workDir) return undefined;
  const cfg = loadDispatchConfig(workDir);
  return cfg?.inSessionAgentMaxSessions;
}

const HELP_TEXT = `cli-dispatch — Dispatch Board operator CLI (RFC-0041 §4.4)

Usage:
  cli-dispatch <subcommand> [--board-dir <path>] [...]

Subcommands:
  rebuild --from-github [--dry-run]   (derive done/failed/queued from PR state and backlog/completed; verdicts marked rebuilt)
  backup [--backup-dir <path>]   (tar the board to ~/.ai-sdlc/board-backups/<repo-id>/<date>.tar.gz; keeps seven)
  restore --backup <file> [--force]   (extract a backup into the board; refuses a non-empty board)
  peek [--order]   (--order lists eligible queue entries in claim order: wave, priority, dispatchedAt)
  reprioritize <task-id> --priority <n> [--note "<text>"]   (queued tasks only; lower claims first)
  claim --worker-kind {in-session-agent|claude-p-shell} [--worker <name>] [--wait <sec>]
  collect-verdicts [--include-failed]
  write-verdict --task-id <id> --outcome <enum> [--worker <name>; required for executors]
                [--commit-sha <s>]
                [--iterations-attempted <n>] [--session-id <uuid>] ...
  remove-verdict --task-id <id> [--from done|failed] [--with-manifest] [--unland --reason <text>]
  push-only-check --task-id <id> [--worktree <path>]   (exit 0 push-only, 1 run a normal resume)
  heartbeat --task-id <id> --worker-id <id> --worker-kind <kind>
  sweep [--stale-ms <n>]
  release --task-id <id> [--force --reason <text>]   (refuses while the worktree has unpushed or uncommitted work)
  dequeue --task-id <id> --reason <text>   (retire a stale queued manifest to retired/; then write-manifest --json)
  write-manifest --json <path>
  write-manifest <task> (--branch <head> | --from-pr <n>)   (rewrite a queued manifest's branch)
  enqueue --task <id> [--task <id> ...] [--after <ids>] [--group <name>]
          [--priority <n>] [--wave <n>] [--base-sha <sha>] | --from-brief <path>
  board [--json]
  block --task-id <id> --reason <text> [--by <name>]   (park a queued task in blocked/)
  unblock --task-id <id>
  classify-prs [--input <facts.json>]   (without --input, gathers the facts itself)
  pr-facts [--out <path>]   (writes .pr-facts.json: mergeStateStatus and failing line filled in)
  rule <task-id> --text "<ruling>" [--until <task-id>] [--by <name>] | rule <task-id> --clear
      Keep a planner ruling on a queued, failed or done task; the reconciler then reports a
      red or no-match PR of that task as held (AISDLC-903). Refused while inflight.
  reconcile [--pr <n>] [--facts <facts.json>] [--watch]
      Classify each open task PR (array of REST facts) into one state and action;
      writes one DispatchPrClassified event each (AISDLC-823).
  close-superseded <pr>   (DEC-0266: close a CLI-opened PR whose every file is already on main via a landed PR; exit 3 otherwise)
  reap [--stale-ms <n>] [--retry-limit <n>] [--roster <path>]
  requeue --task-id <id> [--retry-limit <n>]   (PR-less failures; meant for the dispatch session; limit at most 2)
  reenter <pr|task-id> [--note <text>] [--developer-round] [--executor-round] [--decision <id>]   (re-enter a PR keyed on its state; replaces resume; a task with no PR needs --note, which requeues a fresh round; --executor-round sends a conflicted PR to an executor even when BEHIND)
  reentry-note <task-id> --note <text> | --note-file <path>   (hand the planner's conflict resolution to a queued re-entry; the executor applies it and pushes from the task worktree)
  complete --task-id <id> --outcome <enum> --worker <name> [--pr <number>] [--pr-url <url>]
           [--follow-ups <ids>] [--decisions <ids>] [--notes <s>] [--cause <s>]
           [--resume-after <iso>]   (usage-limit stop with a reset time: WIP-commit, wait in the queue until then)
  next-subid <task-id> [--work-dir <path>]
  record-agent --task-id <id> --agent-id <id> --worktree <path> [--transcript <path>]
  sessions [--json]   (agent recovery records: which agent owned which task and worktree)

Phase 1.5 (RFC-0041 OQ-4 / AISDLC-377.2) — iteration mechanism:
  write-resume-signal --task-id <id> --feedback <s>
                      [--triggered-by <s>] [--prior-iteration <n>]
                      [--iteration-budget <n>] [--iterations-attempted <n>]
  read-resume-signal --task-id <id>
  remove-resume-signal --task-id <id>
  list-resume-signals
  probe-iteration-budget --task-id <id>
  write-iteration-exhausted --task-id <id>
                            --iterations-attempted <n> --iteration-budget <n>
                            [--worker-id <s>] [--worker-kind <kind>] [--notes <s>]

Pattern X (AISDLC-396) — in-session background Agent dispatch:
  dispatch-bg-agent --manifest-path <path> [--max-sessions <n>]
                    [--requested-at <iso>] [--requested-by <s>]
  list-bg-agent-requests
  remove-bg-agent-request --task-id <id>
  prune-orphaned-bg-agent-requests
  count-in-flight-bg-agents

Stale-cache reverify (AISDLC-449) — Step 6.5 of orchestrator-tick:
  reverify-blocked-prs [--blocked-prs <json>] [--dispatch-count <n>]
                       [--k <n>] [--fresh <json>] [--dry-run]
  reverify-k [--k <n>]
`;
