/**
 * The unblocking playbook the dispatch session applies to a failed task.
 *
 * Each failure is classified from its `failed/` record and handled by exactly
 * one step, each gated by the operational authority list and recorded as an
 * `OperatorPlaybookAction` event:
 *
 *  - a mechanical conflict shape: rebase the task branch onto `origin/main` and
 *    lease-push to that branch only;
 *  - CI stuck on a stale merge ref: an empty commit pushed to the task branch;
 *  - a transient failure still within the retry limit: re-queue by id;
 *  - anything else, or a step that is not permitted or does not work: escalate
 *    (the outcome carries the message for the planner) and take no git action.
 *
 * Every git invocation goes through one guarded runner. A push is allowed in
 * exactly one shape: `push [--force-with-lease] origin HEAD:refs/heads/<branch>`,
 * where `<branch>` is the task's own branch (`ai-sdlc/<task-id>` with an optional
 * `-<slug>` suffix). `main`, `master` and every other ref are unreachable, in any
 * refspec spelling.
 *
 * After a repair that pushed a signed, reviewed head, the playbook finishes the job without a model
 * (AISDLC-1156, DEC-0291): it verifies the attestation at the pushed head, marks the PR ready, writes a
 * `delivered` (success) verdict carrying `signedAt` and `prNumber`, and keeps the failed verdict as history.
 *
 * A lease push also needs the trusted policy's `allowForcePush: leaseOnOwnBranch`,
 * a branch that is not on the policy's protected list, and a worktree that
 * verifies as a genuine one of this repository (checked before git runs in it).
 */

import { existsSync } from 'node:fs';
import path from 'node:path';

import { TASK_ID_RE } from '../dispatch/board.js';
import { WAITING_FOR_MAIN_CAUSE } from '../dispatch/red-main.js';
import { VERIFY_SLOT_REFUSED_CAUSE } from '../runtime/verify-slots.js';
import { dropAttestationChores } from '../attestation/drop-chores.js';
import type { DispatchVerdict } from '../dispatch/types.js';
import {
  INVALID_TASK_ID,
  isValidCause,
  isValidDecisionId,
  oneLine,
} from '../dispatch/verdict-fields.js';
import type { EventEmitter } from './emit.js';
import { onlyAttestationArtifacts } from '../attestation-artifacts.js';
import { isProtectedBranch, type ForcePushMode } from './lease-policy.js';
import type { OperationalAction } from './operational.js';
import type { AsyncCommandRunner, CommandResult, CommandRunner } from './types.js';

/** Steps the playbook can take or refuse. */
export type PlaybookAction =
  'rebase-push' | 'retrigger-ci' | 'requeue' | 'drop-chores' | 'escalate';

/** Cause code written on a failure record when CI is stuck on a stale merge ref. */
export const STALE_MERGE_REF_CAUSE = 'stale-merge-ref';

/**
 * Cause code written on a failure record when the pipeline's push step is refused as
 * non-fast-forward (the remote holds the pre-rebase copy of the same patch).
 */
export const PUSH_NON_FAST_FORWARD_CAUSE = 'push-non-fast-forward';

/** Subject prefix of the commit the pre-push hook makes when it signs an envelope. */
const AUTO_SIGN_SUBJECT_PREFIX = 'chore: auto-sign attestation for ';

/**
 * AISDLC-1998: cause of a run stopped by a rebase conflict. Not a mechanical shape: with an open
 * PR the reconciler starts the conflict round, once per head.
 */
export const REBASE_CONFLICT_CAUSE = 'rebase-conflict';

/** Conflict shapes a plain rebase onto `origin/main` is expected to fix. */
export const MECHANICAL_SHAPES: readonly string[] = [
  PUSH_NON_FAST_FORWARD_CAUSE,
  'test-additions-overlap',
  'prettier-drift',
  'pnpm-lock-regen',
  'package-json-bin-concat',
  'behind-only',
];

/** Cause codes of failures that can simply be run again. */
export const REQUEUEABLE_CAUSES: readonly string[] = [
  'stale-heartbeat',
  'stale-worker',
  'spawn-rejected',
  'quota-exhausted',
  'transient',
  'parent-dirty',
  VERIFY_SLOT_REFUSED_CAUSE,
];

/** Steps that can be run by name; each needs the grants in {@link REQUIRED_GRANTS}. */
export const NAMED_STEPS = ['rebase-push', 'retrigger-ci', 'requeue', 'drop-chores'] as const;

type StepAction = Exclude<PlaybookAction, 'escalate'>;

/** Operational grants each step needs. */
export const REQUIRED_GRANTS: Record<StepAction, readonly OperationalAction[]> = {
  'rebase-push': ['rebase-own-branch', 'lease-push-own-branch'],
  'retrigger-ci': ['retrigger-ci'],
  requeue: ['requeue'],
  'drop-chores': ['rebase-own-branch', 'lease-push-own-branch'],
};

/** The step chosen for a failure. */
export type Classification =
  | { kind: 'rebase-push'; shape: string }
  | { kind: 'retrigger-ci' }
  | { kind: 'requeue'; cause: string }
  | { kind: 'drop-chores' }
  | { kind: 'escalate'; reason: string };

/** Choose the step for a failure record. Pure; touches nothing. */
export function classifyFailure(verdict: DispatchVerdict): Classification {
  const cause = verdict.cause;
  if (!cause) {
    return {
      kind: 'escalate',
      reason: `the failure record names no cause (${oneLine(String(verdict.outcome), 40)})`,
    };
  }
  if (!isValidCause(cause)) {
    return { kind: 'escalate', reason: 'the failure record has a malformed cause code' };
  }
  if (MECHANICAL_SHAPES.includes(cause)) {
    return { kind: 'rebase-push', shape: cause };
  }
  if (cause === STALE_MERGE_REF_CAUSE) return { kind: 'retrigger-ci' };
  if (REQUEUEABLE_CAUSES.includes(cause)) return { kind: 'requeue', cause };
  return { kind: 'escalate', reason: `unrecognised failure shape '${oneLine(cause, 80)}'` };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `name` is a branch that belongs to `taskId`: `ai-sdlc/<id>` plus an optional slug. */
export function isOwnTaskBranch(name: string, taskId: string): boolean {
  if (typeof name !== 'string' || name.includes('..')) return false;
  const re = new RegExp(`^ai-sdlc/${escapeRegExp(taskId.toLowerCase())}(-[a-z0-9][a-z0-9._-]*)?$`);
  return re.test(name);
}

/**
 * True only for `push [--force-with-lease] origin HEAD:refs/heads/<own task branch>`.
 * Anything else, including a bare branch name, a `+` or `:` refspec, a forced or
 * deleting push, or a protected branch, is false.
 */
export function isSafeTaskPush(args: readonly string[], taskId: string): boolean {
  if (args[0] !== 'push') return false;
  let rest = args.slice(1);
  if (rest[0] === '--force-with-lease') rest = rest.slice(1);
  if (rest.length !== 2 || rest[0] !== 'origin') return false;
  const m = /^HEAD:refs\/heads\/(.+)$/.exec(rest[1]!);
  return m !== null && isOwnTaskBranch(m[1]!, taskId);
}

const GIT_SUBCOMMANDS = new Set([
  'branch',
  'fetch',
  'ls-remote',
  'status',
  'rebase',
  'commit',
  'push',
  'log',
  'rev-parse',
]);

/** Result of one finishing step after a repair push. */
export interface FinishStepResult {
  ok: boolean;
  reason?: string;
}

/**
 * Steps that deliver a repaired push (AISDLC-1156). Absent means the playbook stops at the push, as before.
 */
export interface RepairFinishDeps {
  /** Verifies the attestation at the pushed head against the base. `signedAt` is the envelope's signing time. */
  verify: (a: {
    worktree: string;
    headSha: string;
    baseSha: string;
  }) =>
    (FinishStepResult & { signedAt?: string }) | Promise<FinishStepResult & { signedAt?: string }>;
  /** The shared mark-ready path: flips the draft PR ready, or refuses with a reason. */
  markReady: (pr: number) => FinishStepResult | Promise<FinishStepResult>;
  /** Writes the delivered verdict and moves the failed one to history. */
  deliver: (delivered: DispatchVerdict) => void;
  now: () => Date;
}

/** Collaborators of {@link runPlaybook}; every one is injected in tests. */
export interface PlaybookDeps {
  /** Runs git. Never given a shell. Either kind of runner is accepted and awaited. */
  run: CommandRunner | AsyncCommandRunner;
  /** Repository root; task worktrees live under `.worktrees/`. */
  repoRoot: string;
  /** Actions the policy grants the dispatch role. */
  operational: ReadonlySet<string>;
  /** The trusted policy's `allowForcePush`; a lease push is refused unless `leaseOnOwnBranch`. */
  forcePushMode: ForcePushMode;
  /** The trusted policy's extra protected branch names (patterns may end in `*`). */
  protectedBranches: readonly string[];
  /**
   * Checks, without running git, that a worktree is a genuine one of this
   * repository. Returns null when it is, otherwise the reason it is not.
   */
  ownWorktree: (worktree: string) => string | null;
  /**
   * AISDLC-1646: puts back what the sweep removed and marks the worktree in use,
   * before a repair pushes from it. Throws when it cannot.
   */
  prepareWorktree?: (worktree: string, taskId: string) => Promise<unknown>;
  /** Re-queues a failed task by id; throws when it must not be. */
  requeue: (taskId: string) => { retryCount: number };
  emit: EventEmitter;
  /** Roster name of the dispatch session, recorded on every event. */
  workerId: string;
  exists?: (file: string) => boolean;
  /**
   * Rewrites the task's recorded manifest branch (AISDLC-851), called when the
   * worktree's branch is on origin but the recorded one differs.
   */
  correctBranch?: (taskId: string, branch: string) => void;
  /** AISDLC-1998: the task's open pull request, for a failure record that names none. */
  openPrOf?: (taskId: string) => number | undefined;
  /** Finishes a repaired push of a signed task PR (AISDLC-1156). */
  finish?: RepairFinishDeps;
}

/** What the playbook did with one failure. */
export interface PlaybookOutcome {
  taskId: string;
  /** The step that ended the run; `escalate` when nothing else could be done. */
  action: PlaybookAction;
  result: 'done' | 'refused' | 'failed' | 'escalated';
  reason: string;
  branch?: string;
  /** True when the repaired push was verified, marked ready and written as a delivered verdict. */
  delivered?: boolean;
  /** Present when the failure goes to the planner. */
  escalation?: { taskId: string; message: string };
}

/**
 * Apply the playbook to one failure.
 *
 * Never throws for a failing step: a step that is refused or fails is recorded
 * and turned into an escalation.
 */
export async function runPlaybook(
  verdict: DispatchVerdict,
  deps: PlaybookDeps,
  /** A step named by the caller (`cli-hierarchy playbook --action`); skips classification. */
  forced?: StepAction,
): Promise<PlaybookOutcome> {
  const taskId = verdict.taskId;
  // The id comes from a file on the board; it builds a worktree path and a branch
  // pattern below, so nothing runs for an id that is not a well-formed task id.
  if (typeof taskId !== 'string' || !TASK_ID_RE.test(taskId)) {
    const reason = 'the failure record has an invalid task id';
    return {
      taskId: INVALID_TASK_ID,
      action: 'escalate',
      result: 'escalated',
      reason,
      escalation: {
        taskId: INVALID_TASK_ID,
        message: `A failure record cannot be handled: ${reason}`,
      },
    };
  }

  const record = (
    action: PlaybookAction,
    result: PlaybookOutcome['result'],
    reason: string,
    branch?: string,
  ): void => {
    deps.emit({
      type: 'OperatorPlaybookAction',
      taskId,
      action,
      result,
      reason,
      workerId: deps.workerId,
      ...(branch ? { branch } : {}),
    });
  };

  const escalate = (reason: string, branch?: string): PlaybookOutcome => {
    record('escalate', 'escalated', reason, branch);
    const detail = oneLine(verdict.notes, 300);
    const label = !verdict.cause
      ? oneLine(String(verdict.outcome), 64)
      : isValidCause(verdict.cause)
        ? verdict.cause
        : 'malformed cause';
    const message =
      `${taskId} failed (${label}) and the dispatch session cannot unblock it: ${reason}` +
      (detail ? `. Notes: ${detail}` : '');
    return {
      taskId,
      action: 'escalate',
      result: 'escalated',
      reason,
      ...(branch ? { branch } : {}),
      escalation: { taskId, message },
    };
  };

  /** Record a step that did not complete, then escalate. */
  const giveUp = (
    action: StepAction,
    result: 'refused' | 'failed',
    reason: string,
    branch?: string,
  ): PlaybookOutcome => {
    record(action, result, reason, branch);
    return escalate(`${action} ${result}: ${reason}`, branch);
  };

  const git = async (args: readonly string[], cwd: string): Promise<CommandResult> => {
    const sub = args[0];
    if (sub === undefined || !GIT_SUBCOMMANDS.has(sub)) {
      throw new Error(`the playbook does not run 'git ${String(sub)}'`);
    }
    if (args.includes('push') && !isSafeTaskPush(args, taskId)) {
      throw new Error('refusing a push that is not to the task branch');
    }
    return await deps.run('git', args, { cwd });
  };

  /** The worktree and the task branch checked out in it, or the reason there is none. */
  type Located = { worktree: string; branch: string } | { error: string };
  const locate = async (): Promise<Located> => {
    const worktree = path.join(deps.repoRoot, '.worktrees', taskId.toLowerCase());
    if (!(deps.exists ?? existsSync)(worktree)) {
      return { error: `no worktree at .worktrees/${taskId.toLowerCase()}` };
    }
    // Before git runs in it: a worktree whose .git points elsewhere would make git
    // read configuration and hooks from a place the agent controls.
    const notOwn = deps.ownWorktree(worktree);
    if (notOwn !== null) return { error: `the worktree is not trusted (${oneLine(notOwn, 120)})` };
    const current = await git(['branch', '--show-current'], worktree);
    const branch = current.status === 0 ? current.stdout.trim() : '';
    if (!isOwnTaskBranch(branch, taskId)) {
      return { error: `the worktree is not on the task's own branch ('${oneLine(branch, 80)}')` };
    }
    if (isProtectedBranch(branch, deps.protectedBranches)) {
      return { error: `the task branch '${oneLine(branch, 80)}' is protected by policy` };
    }
    if (verdict.pushedBranch && verdict.pushedBranch !== branch) {
      // The pushed branch is the ground truth (AISDLC-851): accept the worktree's branch
      // when origin has it, and correct the record; otherwise neither side is verified.
      const onOrigin = await git(
        ['ls-remote', '--exit-code', '--heads', 'origin', branch],
        worktree,
      );
      if (onOrigin.status !== 0 || onOrigin.stdout.trim() === '') {
        return { error: 'the recorded branch differs from the one checked out in the worktree' };
      }
      deps.correctBranch?.(taskId, branch);
    }
    return { worktree, branch };
  };

  // A task parked on a decision is waiting for an answer, not broken: the
  // decisions step routes it, so there is nothing to message the planner about here.
  const parkedOn = (Array.isArray(verdict.decisionIds) ? verdict.decisionIds : []).filter(
    isValidDecisionId,
  );
  if (verdict.outcome === 'blocked' && parkedOn.length > 0) {
    const reason = `waiting on decision ${parkedOn.join(', ')}; routed by the decisions step`;
    record('escalate', 'escalated', reason);
    return { taskId, action: 'escalate', result: 'escalated', reason };
  }

  // AISDLC-1751: parked until main is green; the tick re-enters it, nobody is asked anything.
  if (verdict.outcome === 'blocked' && verdict.cause === WAITING_FOR_MAIN_CAUSE) {
    const reason = 'waiting for main; re-entered by the tick when main passes';
    record('escalate', 'done', reason);
    return { taskId, action: 'escalate', result: 'done', reason };
  }

  // AISDLC-1998: the reconciler owns the conflict round of an open PR and routes a second stop.
  if (
    forced === undefined &&
    verdict.cause === REBASE_CONFLICT_CAUSE &&
    (verdict.prNumber ?? deps.openPrOf?.(taskId)) !== undefined
  ) {
    const reason = 'rebase conflict on an open pull request; the reconciler starts the round';
    record('escalate', 'done', reason);
    return { taskId, action: 'escalate', result: 'done', reason };
  }

  /**
   * A repair pushed `branch`: record it and, for a signed task PR, verify, mark ready and deliver
   * (the failed verdict stays as history). Any refusal escalates; nothing is left unowned (DEC-0291).
   */
  const finishPush = async (
    action: 'rebase-push' | 'drop-chores',
    reason: string,
    worktree: string,
    branch: string,
  ): Promise<PlaybookOutcome> => {
    record(action, 'done', reason, branch);
    const fin = deps.finish;
    const pr = verdict.prNumber;
    if (
      !fin ||
      typeof verdict.signedAt !== 'string' ||
      !verdict.signedAt ||
      typeof pr !== 'number'
    ) {
      return { taskId, action, result: 'done', reason, branch };
    }
    const head = await git(['rev-parse', 'HEAD'], worktree);
    const base = await git(['rev-parse', 'origin/main'], worktree);
    const headSha = head.status === 0 ? head.stdout.trim() : '';
    const baseSha = base.status === 0 ? base.stdout.trim() : '';
    if (!/^[0-9a-f]{40}$/.test(headSha) || !/^[0-9a-f]{40}$/.test(baseSha)) {
      return giveUp(action, 'failed', 'could not read the pushed head and origin/main', branch);
    }
    const verified = await fin.verify({ worktree, headSha, baseSha });
    if (!verified.ok) {
      const why = `the attestation does not verify at the pushed head: ${oneLine(verified.reason ?? 'no reason', 160)}`;
      return giveUp(action, 'refused', why, branch);
    }
    const ready = await fin.markReady(pr);
    if (!ready.ok) {
      const why = `mark-ready refused: ${oneLine(ready.reason ?? 'no reason', 160)}`;
      return giveUp(action, 'refused', why, branch);
    }
    const nowIso = fin.now().toISOString();
    fin.deliver({
      schemaVersion: 'v1',
      taskId,
      outcome: 'success',
      commitSha: headSha,
      pushedBranch: branch,
      ...(verdict.prUrl ? { prUrl: verdict.prUrl } : {}),
      prNumber: pr,
      ...(verdict.verifications ? { verifications: verdict.verifications } : {}),
      ...(verdict.acceptanceCriteriaMet
        ? { acceptanceCriteriaMet: verdict.acceptanceCriteriaMet }
        : {}),
      notes: `delivered by the playbook after a repair push (${oneLine(String(verdict.cause ?? verdict.outcome), 60)}); the failed verdict is kept as history`,
      completedAt: nowIso,
      workerId: deps.workerId,
      signedAt: verified.signedAt ?? verdict.signedAt,
      prOpenedAt: nowIso,
    });
    const done = `${reason}; verified, marked #${pr} ready and wrote a delivered verdict`;
    record(action, 'done', done, branch);
    return { taskId, action, result: 'done', reason: done, branch, delivered: true };
  };

  const c: Classification =
    forced === undefined
      ? classifyFailure(verdict)
      : forced === 'rebase-push'
        ? { kind: 'rebase-push', shape: verdict.cause ?? 'named-step' }
        : forced === 'requeue'
          ? { kind: 'requeue', cause: verdict.cause ?? 'named-step' }
          : forced === 'drop-chores'
            ? { kind: 'drop-chores' }
            : { kind: 'retrigger-ci' };

  if (c.kind === 'escalate') return escalate(c.reason);

  const missing = REQUIRED_GRANTS[c.kind].filter((g) => !deps.operational.has(g));
  if (missing.length > 0) {
    return giveUp(c.kind, 'refused', `not permitted by policy (${missing.join(', ')})`);
  }

  if ((c.kind === 'rebase-push' || c.kind === 'drop-chores') && deps.forcePushMode === 'never') {
    return giveUp(
      c.kind,
      'refused',
      'not permitted by policy (allowForcePush is not leaseOnOwnBranch)',
    );
  }

  if (c.kind === 'requeue') {
    try {
      const r = deps.requeue(taskId);
      const reason = `re-queued as retry ${r.retryCount} (${c.cause})`;
      record('requeue', 'done', reason);
      return { taskId, action: 'requeue', result: 'done', reason };
    } catch (err) {
      return giveUp('requeue', 'refused', err instanceof Error ? err.message : String(err));
    }
  }

  const where = await locate();
  if ('error' in where) return giveUp(c.kind, 'refused', where.error);
  const { worktree, branch } = where;

  try {
    await deps.prepareWorktree?.(worktree, taskId);
  } catch (err) {
    const why = `preparing the worktree failed: ${oneLine(err instanceof Error ? err.message : String(err), 200)}`;
    return giveUp(c.kind, 'failed', why, branch);
  }

  if (c.kind === 'retrigger-ci') {
    const commit = await git(
      ['commit', '--allow-empty', '-m', 'chore: retrigger CI on a fresh merge ref'],
      worktree,
    );
    if (commit.status !== 0) {
      const why = `empty commit failed: ${oneLine(commit.stderr, 200)}`;
      return giveUp('retrigger-ci', 'failed', why, branch);
    }
    const push = await git(['push', 'origin', `HEAD:refs/heads/${branch}`], worktree);
    if (push.status !== 0) {
      return giveUp('retrigger-ci', 'failed', `push failed: ${oneLine(push.stderr, 200)}`, branch);
    }
    const reason = 'pushed an empty commit';
    record('retrigger-ci', 'done', reason, branch);
    return { taskId, action: 'retrigger-ci', result: 'done', reason, branch };
  }

  if (c.kind === 'drop-chores') {
    const clean = await git(['status', '--porcelain'], worktree);
    if (clean.status !== 0 || !onlyAttestationArtifacts(clean.stdout)) {
      return giveUp('drop-chores', 'refused', 'the worktree has uncommitted changes', branch);
    }
    const fetchedMain = await git(['fetch', 'origin', 'main'], worktree);
    if (fetchedMain.status !== 0) {
      const why = `fetch failed: ${oneLine(fetchedMain.stderr, 200)}`;
      return giveUp('drop-chores', 'failed', why, branch);
    }
    // The routine runs fixed arguments (including `-c`), so it bypasses the
    // subcommand allow-list that guards free-form playbook git calls.
    const r = await dropAttestationChores(
      async (args) => {
        const out = await deps.run('git', args, { cwd: worktree });
        return { status: out.status ?? 1, stdout: out.stdout, stderr: out.stderr };
      },
      { target: 'main', taskId },
    );
    if (r.kind === 'refused') {
      const why = `commit ${r.sha.slice(0, 7)} touches other paths (${oneLine(r.paths.join(', '), 120)})`;
      return giveUp('drop-chores', 'refused', why, branch);
    }
    if (r.kind === 'failed') return giveUp('drop-chores', 'failed', oneLine(r.reason, 200), branch);
    if (r.kind === 'none') {
      const reason = 'no earlier attestation chore commits to drop';
      record('drop-chores', 'done', reason, branch);
      return { taskId, action: 'drop-chores', result: 'done', reason, branch };
    }
    if (r.restored.length > 0) {
      const msg = `chore: commit pending transcript leaves (${taskId})`;
      const committed = await git(['commit', '-m', msg], worktree);
      if (committed.status !== 0) {
        const why = `committing the restored leaves failed: ${oneLine(committed.stderr, 200)}`;
        return giveUp('drop-chores', 'failed', why, branch);
      }
    }
    const pushedDrop = await git(
      ['push', '--force-with-lease', 'origin', `HEAD:refs/heads/${branch}`],
      worktree,
    );
    if (pushedDrop.status !== 0) {
      const why = `push failed: ${oneLine(pushedDrop.stderr, 200)}`;
      return giveUp('drop-chores', 'failed', why, branch);
    }
    const reason = `dropped ${r.dropped.length} earlier attestation chore commit(s) and lease-pushed`;
    return await finishPush('drop-chores', reason, worktree, branch);
  }

  // rebase-push
  const status = await git(['status', '--porcelain'], worktree);
  if (status.status !== 0 || !onlyAttestationArtifacts(status.stdout)) {
    return giveUp('rebase-push', 'refused', 'the worktree has uncommitted changes', branch);
  }
  const fetched = await git(['fetch', 'origin', 'main'], worktree);
  if (fetched.status !== 0) {
    return giveUp('rebase-push', 'failed', `fetch failed: ${oneLine(fetched.stderr, 200)}`, branch);
  }
  // AISDLC-1016: attestation artifacts alone may be pending; carry them across the rebase.
  const rebaseArgs =
    status.stdout.trim() === ''
      ? ['rebase', 'origin/main']
      : ['rebase', '--autostash', 'origin/main'];
  const rebased = await git(rebaseArgs, worktree);
  if (rebased.status !== 0) {
    await git(['rebase', '--abort'], worktree);
    const why = `the rebase onto origin/main did not apply cleanly (${c.shape}); it was aborted`;
    return giveUp('rebase-push', 'failed', why, branch);
  }
  // A rebased copy of the auto-sign commit makes the pre-push hook skip signing, so
  // the envelope would describe the pre-rebase patch. Drop that commit; the hook
  // then signs again (and exits 1 once, so the push is tried a second time).
  let droppedEnvelope = false;
  const subject = await git(['log', '-1', '--format=%s'], worktree);
  if (subject.status === 0 && subject.stdout.trim().startsWith(AUTO_SIGN_SUBJECT_PREFIX)) {
    const dropped = await git(['rebase', '--onto', 'HEAD~1', 'HEAD'], worktree);
    if (dropped.status !== 0) {
      await git(['rebase', '--abort'], worktree);
      return giveUp('rebase-push', 'failed', 'dropping the stale envelope commit failed', branch);
    }
    droppedEnvelope = true;
  }
  let pushed = await git(
    ['push', '--force-with-lease', 'origin', `HEAD:refs/heads/${branch}`],
    worktree,
  );
  if (pushed.status !== 0 && droppedEnvelope) {
    pushed = await git(
      ['push', '--force-with-lease', 'origin', `HEAD:refs/heads/${branch}`],
      worktree,
    );
  }
  if (pushed.status !== 0) {
    return giveUp('rebase-push', 'failed', `push failed: ${oneLine(pushed.stderr, 200)}`, branch);
  }
  const reason = `rebased onto origin/main (${c.shape})${droppedEnvelope ? ', dropped the stale envelope commit' : ''} and lease-pushed`;
  return await finishPush('rebase-push', reason, worktree, branch);
}
