/**
 * `cli-dispatch reenter <pr|task>` (RFC-0054 OQ-4, AISDLC-882).
 *
 * Re-entry is keyed on PR state, not on a claim. The command resolves the PR,
 * classifies it with `pr-state.ts` and then does one of two things:
 *  - the state needs a machine (BEHIND, a cancelled or infra check): run the action and
 *    write no manifest;
 *  - the state needs an executor (a real failure on the current head, a semantic
 *    conflict, an attestation content mismatch): write ONE queue manifest naming the
 *    branch, head SHA and failing line, and move the task's finished-state files
 *    (`done/` and `failed/`) into `landing/<pr>/history/`. The claim is made later by the
 *    normal executor claim; Step 3 reuses the branch the manifest names.
 *
 * Loop guard (AISDLC-883): the same `(action, headSha)` is never taken twice; a new head
 * resets it. Two releases for a planner-ordered round (AISDLC-1105): a `--developer-round`
 * reenter with a note keys on `(route, headSha, noteHash)`, so new instructions are a new
 * action; and `--decision <id>` releases the guard when the catalog holds an answered
 * record scoped to the task.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { resolveCatalogRoot } from '../decisions/catalog-root.js';
import { now as clockNow } from '../clock.js';
import { collectVerdicts, TASK_ID_RE } from '../dispatch/board.js';
import { prConflicts, resumeDone, stripControl } from '../dispatch/resume.js';
import type { DispatchManifest, ResumeFeedback } from '../dispatch/types.js';
import type { Decision } from '../decisions/decision-record.js';
import { projectDecision } from '../decisions/projection.js';
import { resolveGateRunId } from './gate-run.js';
import { classifyPr, type PrFacts, type PrState } from './pr-state.js';
import {
  landingDir,
  normaliseCheck,
  readGuard,
  readLanding,
  recordGuard,
  taskIdFrom,
  type GuardEntry,
} from './reconcile.js';
import { findOpenPrNumber } from './stall.js';
import type { CommandRunner } from './types.js';

/** What a re-entry did. */
export type ReenterResult =
  | {
      kind: 'manifest';
      pr: number;
      taskId: string;
      headSha: string;
      branch: string;
      state: PrState;
      queuePath: string;
      resume: ResumeFeedback;
    }
  | { kind: 'machine'; pr: number; state: PrState; action: string; note?: string }
  /** AISDLC-1203: a task with no PR; the note is in the resume slot of a fresh queued round. */
  | {
      kind: 'task-note';
      taskId: string;
      queuePath: string;
      resume?: ResumeFeedback;
      /** AISDLC-1626: the task never ran, so it was requeued fresh with the note in `note`. */
      fresh?: true;
    };

export interface ReenterInput {
  /** A PR number or a task id. */
  target: string;
  /**
   * Prose from the sender; with a note, a PR in any open state gets an executor round. Unless
   * `pushOnly` is set, the note also orders a developer round, whatever other flag is given
   * (AISDLC-1715).
   */
  note?: string;
  /** Order a developer round even when the patch id is unchanged (AISDLC-1053). */
  developerRound?: boolean;
  /**
   * AISDLC-1788: the note was sent by a session, not composed by the reconciler. With it, a
   * conflicting PR gets a round that resolves the rebase.
   */
  plannerOrdered?: boolean;
  /** AISDLC-1139: resume without a developer or reviewer round (the verdict is approved). */
  pushOnly?: boolean;
  /** An answered catalog record scoped to the task; releases the same-head loop guard. */
  decisionId?: string;
  /**
   * AISDLC-1454: send the PR to an executor even when the machine route (a BEHIND rebase)
   * applies, because land-prep was exhausted. Guarded once per head as `reentry`.
   */
  executorRound?: boolean;
}

export interface ReenterDeps {
  boardDir: string;
  run: CommandRunner;
  cwd: string;
  /** Session that orders the round (audit only). */
  reenteredBy: string;
  now?: () => Date;
  resolveTaskFile?: (taskId: string) => string | undefined;
  resolveBaseSha?: () => string | undefined;
  /**
   * Local HEAD of the task worktree when it holds commits ahead of the PR head
   * (AISDLC-946); defaults to a `git rev-parse` inside `<cwd>/.worktrees/<id>`.
   */
  resolveLocalAheadHead?: (taskId: string, prHead: string) => string | undefined;
  /** Where the origin-lookup fallback notice goes; defaults to stderr. */
  warn?: (line: string) => void;
  /** Reads one catalog record; defaults to the decision projection under `cwd`. */
  resolveDecision?: (id: string) => Decision | null;
}

const hashNote = (note: string): string =>
  createHash('sha256').update(note.trim()).digest('hex').slice(0, 12);

/** Why a record cannot release the guard for this task, or undefined when it can. */
function decisionRefusal(d: Decision | null, id: string, taskId: string): string | undefined {
  if (!d) return `decision ${id} was not found in the catalog`;
  if (d.status.lifecycle !== 'answered') {
    return `decision ${id} is ${d.status.lifecycle}, not answered`;
  }
  const tid = taskId.toLowerCase();
  // Token boundary: AISDLC-11050 and AISDLC-1105.2 must not match AISDLC-1105.
  const scopeRe = new RegExp(
    `(?<![a-z0-9-])${tid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])(?!\\.\\d)`,
  );
  const scoped =
    d.spec.escalation?.taskId?.toLowerCase() === tid ||
    scopeRe.test(d.metadata.scope.toLowerCase());
  return scoped ? undefined : `decision ${id} is not scoped to ${taskId}`;
}

interface PrView {
  number: number;
  title?: string;
  state?: string;
  headRefName?: string;
  headRefOid?: string;
  isDraft?: boolean;
  mergeStateStatus?: string;
  mergeable?: string;
  autoMergeRequest?: unknown;
  statusCheckRollup?: Parameters<typeof normaliseCheck>[0][];
}

/** Default probe: the task worktree's HEAD when it strictly descends from the PR head. */
function localAheadHead(deps: ReenterDeps): (taskId: string, prHead: string) => string | undefined {
  return (taskId, prHead) => {
    const wt = path.join(deps.cwd, '.worktrees', taskId.toLowerCase());
    if (!existsSync(path.join(wt, '.git'))) return undefined;
    const head = deps.run('git', ['rev-parse', 'HEAD'], { cwd: wt });
    const sha = head.status === 0 ? head.stdout.trim() : '';
    if (!sha || sha === prHead) return undefined;
    const anc = deps.run('git', ['merge-base', '--is-ancestor', prHead, sha], { cwd: wt });
    return anc.status === 0 ? sha : undefined;
  };
}

const short = (sha: string): string => sha.slice(0, 7);

function prFromVerdicts(boardDir: string, taskId: string): number | undefined {
  const id = taskId.toLowerCase();
  for (const v of collectVerdicts(boardDir)) {
    if (v.taskId.toLowerCase() !== id) continue;
    if (v.prNumber !== undefined && Number.isSafeInteger(v.prNumber) && v.prNumber > 0) {
      return v.prNumber;
    }
    const m = /\/pull\/(\d+)/.exec(v.prUrl ?? '');
    if (m) return Number(m[1]);
  }
  return undefined;
}

/**
 * The rebase-resolver step runs inside the executor resume (AISDLC-1094): one claim
 * rebases, resolves mechanical conflicts, verifies, re-signs and lease-pushes.
 */
const CONFLICT_ROUND =
  'run the conflict round in this resume: rebase onto origin/main, resolve mechanical conflicts, ' +
  'verify, review only if the patch changed (a clean replay carries its verdict), then one atomic ' +
  'branch-plus-verdict push, never a bare push. On a semantic conflict ' +
  'run git rebase --abort, leave the PR untouched, cli-decisions escalate naming the files';

/** AISDLC-1595: an executor is running the task: its manifest is inflight and nothing is done or failed yet. */
function holdsLiveClaim(boardDir: string, taskId: string): boolean {
  const at = (...p: string[]) => path.join(boardDir, ...p);
  return (
    existsSync(at('inflight', `${taskId}.dispatch.json`)) &&
    !existsSync(at('done', `${taskId}.verdict.json`)) &&
    !existsSync(at('done', `${taskId}.completed.json`)) &&
    !existsSync(at('failed', `${taskId}.verdict.json`))
  );
}

/** AISDLC-1626: the queued manifest's branch is on neither side of git and the task has no worktree. */
function neverRan(deps: ReenterDeps, taskId: string, queuePath: string): boolean {
  let branch: string | undefined;
  try {
    branch = (JSON.parse(readFileSync(queuePath, 'utf-8')) as DispatchManifest).branch;
  } catch {
    return false;
  }
  if (!branch || branch.startsWith('-')) return false;
  if (existsSync(path.join(deps.cwd, '.worktrees', taskId.toLowerCase(), '.git'))) return false;
  const local = deps.run('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
    cwd: deps.cwd,
  });
  if (local.status === 0) return false;
  const remote = deps.run('git', ['ls-remote', '--exit-code', '--heads', 'origin', branch], {
    cwd: deps.cwd,
  });
  // Status 2 is "no such ref"; any other failure (network) is not proof the branch is absent.
  return remote.status === 2;
}

/** Collapse to one prose line; resume notes never start like a command. */
function proseLine(text: string): string {
  return `Fix: ${text.replace(/\s+/g, ' ').trim().slice(0, 400)}`;
}

/**
 * Re-enter one PR. Throws, writing nothing, when the PR cannot be resolved, is merged or
 * closed, needs nothing, or the loop guard refuses.
 */
export function reenter(input: ReenterInput, deps: ReenterDeps): ReenterResult {
  const now = deps.now ?? clockNow;
  const target = input.target.trim();
  let pr: number | undefined;
  let taskIdArg: string | undefined;
  if (/^#?\d+$/.test(target)) {
    pr = Number(target.replace('#', ''));
  } else if (TASK_ID_RE.test(target)) {
    taskIdArg = target;
    pr = prFromVerdicts(deps.boardDir, target) ?? findOpenPrNumber(deps.run, deps.cwd, target);
  } else {
    throw new Error(`'${target}' is neither a pull request number nor a task id`);
  }
  // AISDLC-1715: a sender's note is carried out by a developer, never only stored.
  const senderNote = Boolean(input.note?.trim());
  const developerRound = input.developerRound === true || senderNote;
  if (pr === undefined || !Number.isSafeInteger(pr) || pr < 1) {
    const prose = input.note?.trim();
    if (taskIdArg && prose) {
      // AISDLC-1203: a reaped or failed task with no PR takes the planner's note into the
      // same resume slot the PR arms fill, and gets a fresh round.
      const resumed = resumeDone(
        deps.boardDir,
        taskIdArg,
        { note: prose, pushOnly: input.pushOnly === true, developerRound },
        {
          resumedBy: deps.reenteredBy,
          now,
          allowDiagnosticOnly: true,
          ...(deps.resolveTaskFile ? { resolveTaskFile: deps.resolveTaskFile } : {}),
          ...(deps.resolveBaseSha ? { resolveBaseSha: deps.resolveBaseSha } : {}),
        },
      );
      if (neverRan(deps, taskIdArg, resumed.queuePath)) {
        // AISDLC-1626: no branch, no worktree: a resume block would be refused at init.
        const m = JSON.parse(readFileSync(resumed.queuePath, 'utf-8')) as DispatchManifest;
        const { resume: _resume, ...rest } = m;
        const note = stripControl(prose).trim();
        writeFileSync(
          resumed.queuePath,
          JSON.stringify({ ...rest, note }, null, 2) + '\n',
          'utf-8',
        );
        return { kind: 'task-note', taskId: taskIdArg, queuePath: resumed.queuePath, fresh: true };
      }
      return {
        kind: 'task-note',
        taskId: taskIdArg,
        queuePath: resumed.queuePath,
        resume: resumed.resume,
      };
    }
    throw new Error(
      `${target} has no pull request; reenter works on PRs, use \`cli-dispatch requeue\` for a PR-less failure, or pass --note to attach a note and requeue a fresh round`,
    );
  }

  const r = deps.run(
    'gh',
    [
      'pr',
      'view',
      String(pr),
      '--json',
      'number,title,state,headRefName,headRefOid,isDraft,mergeStateStatus,mergeable,autoMergeRequest,statusCheckRollup',
    ],
    { cwd: deps.cwd },
  );
  let view: PrView | undefined;
  try {
    view = r.status === 0 ? (JSON.parse(r.stdout) as PrView) : undefined;
  } catch {
    view = undefined;
  }
  if (!view) throw new Error(`pull request #${pr} could not be read from GitHub`);
  if (view.state === 'MERGED') throw new Error(`pull request #${pr} is already merged`);
  if (view.state === 'CLOSED') throw new Error(`pull request #${pr} is closed`);
  const headRef = view.headRefName ?? '';
  // GitHub's record can lag the branch on origin (AISDLC-937): key the guard on origin.
  const recordedSha = view.headRefOid ?? '';
  let headSha = recordedSha;
  if (headRef) {
    const ls = deps.run('git', ['ls-remote', 'origin', `refs/heads/${headRef}`], { cwd: deps.cwd });
    const originSha = ls.status === 0 ? /^([0-9a-f]{7,40})\s/i.exec(ls.stdout)?.[1] : undefined;
    if (originSha) {
      headSha = originSha;
    } else {
      (deps.warn ?? ((l: string) => process.stderr.write(`${l}\n`)))(
        `reenter: git ls-remote origin ${headRef} failed; guarding on the recorded head ${short(recordedSha)} from GitHub`,
      );
    }
  }
  if (!headSha || !headRef) throw new Error(`pull request #${pr} has no head to re-enter`);

  const taskId =
    taskIdArg ?? (taskIdFrom(headRef, view.title) || readLanding(deps.boardDir, pr)?.taskId || '');
  if (!taskId || !TASK_ID_RE.test(taskId)) {
    throw new Error(`pull request #${pr} names no task id; pass the task id`);
  }

  // AISDLC-946: finished-but-unpushed local work (HEAD ahead of the PR head) is
  // pending a push, not a repeat of the last re-entry: guard on the local HEAD.
  const localHead = (deps.resolveLocalAheadHead ?? localAheadHead(deps))(taskId, headSha);
  if (localHead) headSha = localHead;

  const checks = (view.statusCheckRollup ?? []).map(normaliseCheck);
  const facts: PrFacts = {
    prNumber: pr,
    taskId,
    draft: view.isDraft === true,
    autoMergeArmed: view.autoMergeRequest != null,
    headBranch: headRef,
    checks,
    ...(view.mergeStateStatus === undefined ? {} : { mergeStateStatus: view.mergeStateStatus }),
  };
  const c = classifyPr(facts);
  const pushNote = localHead
    ? `push pending: the worktree has local commits ahead of the PR head (${short(localHead)}); review, sign and lease-push them from the executor session.`
    : undefined;
  // AISDLC-1998: a conflict round keeps its own instructions; unpushed commits stay in the worktree.
  const conflictRound = input.executorRound === true && view.mergeStateStatus === 'DIRTY';
  const note = input.note?.trim() || (conflictRound ? undefined : pushNote);

  type Route = 'rebase' | 'rerun' | 'executor';
  let route: Route;
  let rerunId: string | undefined;
  if (localHead || input.executorRound || senderNote) {
    // A machine action would drop the sender's note (AISDLC-1715).
    route = 'executor';
  } else if (c.state === 'behind-or-dirty') {
    route = view.mergeStateStatus === 'BEHIND' ? 'rebase' : 'executor';
  } else if (c.state === 'cancelled-or-infra') {
    // `gh run rerun` takes a run id, not a commit: resolve the gate run for this head.
    rerunId = resolveGateRunId(deps.run, deps.cwd, headSha);
    route = rerunId ? 'rerun' : 'executor';
  } else if (c.state === 'real-failure' || c.state === 'needs-re-review') {
    route = 'executor';
  } else if (note || input.pushOnly) {
    route = 'executor';
  } else {
    throw new Error(
      `pull request #${pr} is ${c.state}: nothing to re-enter; pass --note to order a round anyway`,
    );
  }

  const noteHash = input.developerRound && input.note?.trim() ? hashNote(input.note) : undefined;
  const routeKey = input.executorRound && !localHead ? 'reentry' : route;
  const action = noteHash ? `${routeKey}:dev-round:${noteHash}` : routeKey;
  let released: string | undefined;
  if (input.decisionId) {
    const resolve =
      deps.resolveDecision ??
      ((id: string) => projectDecision(id, { workDir: resolveCatalogRoot(deps.cwd) }));
    const refusal = decisionRefusal(resolve(input.decisionId), input.decisionId, taskId);
    if (refusal) throw new Error(`loop guard release refused: ${refusal}`);
    if (
      readGuard(deps.boardDir, pr).some(
        (e) => e.headSha === headSha && e.decision === input.decisionId,
      )
    ) {
      throw new Error(
        `loop guard release refused: decision ${input.decisionId} already released this head; push a new head or cite another decision`,
      );
    }
    released = input.decisionId;
  }
  const prior = readGuard(deps.boardDir, pr).filter(
    (e) => e.action === action && e.headSha === headSha,
  );
  if (prior.length > 0 && !released) {
    throw new Error(
      `loop guard: ${routeKey}@${short(headSha)} x${prior.length + 1} on pull request #${pr}; ` +
        'the head has not changed since the last re-entry. Push a new head, order a developer round with new instructions ' +
        '(`--developer-round --note <different text>`), or pass `--decision <DEC-NNNN>` for an answered catalog record scoped to the task (AISDLC-883, AISDLC-1105)',
    );
  }
  const entry: GuardEntry = {
    action,
    headSha,
    at: now().toISOString(),
    ...(noteHash ? { noteHash } : {}),
    ...(released ? { decision: released } : {}),
  };

  if (route !== 'executor') {
    const cmd =
      route === 'rebase'
        ? { file: 'gh', args: ['pr', 'update-branch', String(pr), '--rebase'] }
        : { file: 'gh', args: ['run', 'rerun', rerunId ?? '', '--failed'] };
    const out = deps.run(cmd.file, cmd.args, { cwd: deps.cwd });
    if (out.status !== 0) {
      throw new Error(
        `${route} of pull request #${pr} failed: ${out.stderr.trim().split('\n')[0] ?? ''}`.trim(),
      );
    }
    recordGuard(deps.boardDir, pr, entry);
    return { kind: 'machine', pr, state: c.state, action: route };
  }

  // AISDLC-1595: a live executor holds the claim, so no manifest can be queued. AISDLC-1998: the
  // run never resolves a conflict, so nothing is started and the loop guard records nothing.
  if (c.state === 'behind-or-dirty' && holdsLiveClaim(deps.boardDir, taskId)) {
    // AISDLC-1715: a claimed round cannot take a new note, so refuse instead of dropping it.
    if (senderNote) {
      throw new Error(
        `${taskId} is inflight: an executor holds the claim, so the note cannot reach it; send it again when the round ends`,
      );
    }
    return {
      kind: 'machine',
      pr,
      state: c.state,
      action: 'in-session',
      note: 'the live executor holds the claim; the conflict round starts when its run ends',
    };
  }

  const failedChecks = checks.filter((k) => k.conclusion === 'failure');
  const failingLine = c.failingLine ?? failedChecks[0]?.summary;
  const reason =
    c.state === 'behind-or-dirty' || input.executorRound
      ? CONFLICT_ROUND
      : c.state === 'needs-re-review'
        ? 'the head has no verdict record: carry one forward or review'
        : input.pushOnly
          ? 'push only'
          : (failingLine ?? 'a required check failed');
  const text = note ?? proseLine(`${reason} (head ${short(headSha)})`);
  const resumed = resumeDone(
    deps.boardDir,
    taskId,
    {
      note: text,
      prNumber: pr,
      prHeadRef: headRef,
      headSha,
      ...(failingLine ? { failingLine: proseLine(failingLine).slice(5) } : {}),
      failingChecks: failedChecks.map((k) => `${k.name}${k.summary ? `: ${k.summary}` : ''}`),
      pushOnly: input.pushOnly === true,
      developerRound,
      resolveConflict: input.plannerOrdered === true && senderNote && prConflicts(view),
    },
    {
      resumedBy: deps.reenteredBy,
      now,
      archiveDir: path.join(landingDir(deps.boardDir), String(pr), 'history'),
      allowDiagnosticOnly: true,
      ...(deps.resolveTaskFile ? { resolveTaskFile: deps.resolveTaskFile } : {}),
      ...(deps.resolveBaseSha ? { resolveBaseSha: deps.resolveBaseSha } : {}),
    },
  );
  recordGuard(deps.boardDir, pr, entry);
  return {
    kind: 'manifest',
    pr,
    taskId,
    headSha,
    branch: headRef,
    state: c.state,
    queuePath: resumed.queuePath,
    resume: resumed.resume,
  };
}
