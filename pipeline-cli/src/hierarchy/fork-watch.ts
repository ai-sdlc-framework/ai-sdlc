/**
 * The reconciler's watch over fork PRs (AISDLC-1759). An approval, a conflict and a merge start
 * no workflow, so each pass reads them here and updates the PR's one status comment. A PR that
 * has waited on us for more than 24 hours, or whose review waits because a limit was reached, is
 * reported to the planner once per PR and state.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  WAITING_ON_US,
  findStatusComments,
  upsertStatusComment,
  type ForkState,
  type FoundComment,
  type StatusTarget,
} from '../governance/fork-status.js';
import { evaluateApproval, type PrReview } from '../governance/fork-merge.js';
import { resolveGovernanceFromYaml } from '../governance/merge-if-eligible.js';
import type { ForkPr } from './land-forks.js';
import { firstRoute } from './reconcile.js';
import type { CommandRunner } from './types.js';

export const FORK_WAIT_LIMIT_MS = 24 * 60 * 60 * 1000;
const GATE_CONTEXT = 'ai-sdlc/untrusted-pr-gate';
const ROLLUP_CHECK = 'ai-sdlc/pr-ready';
/** The job of `ai-sdlc-gate.yml` that is red until the verdict record is consumed. */
export const VERDICT_CHECK = 'Review verdict (code PRs)';
/** The fork gate's own jobs; its commit status is what counts. */
const GATE_JOB_PREFIX = 'UCVG:';

export interface ForkFacts {
  /** `OPEN`, `MERGED` or `CLOSED`. */
  state: string;
  headSha: string;
  conflict: boolean;
  approval: 'approved' | 'changes-requested' | 'none';
  /** The gate's commit status on the head; absent when the gate posted none. */
  gate?: { state: string; description: string };
  rollup: 'pending' | 'success' | 'failure' | 'none';
  /** The checks behind the rollup, without the verdict check and the fork gate's jobs. */
  others?: 'failed' | 'running' | 'passed';
}

/**
 * The state of an open or merged fork PR. `prior` is the state on the PR's comment for this same
 * head: only the workflow knows why its gate failed (findings, protected files).
 */
export function deriveForkState(facts: ForkFacts, prior: ForkState | null): ForkState {
  if (facts.state === 'MERGED') return 'merged';
  if (facts.conflict) return 'conflict';
  if (facts.approval === 'changes-requested') return 'changes-requested';
  const gate = facts.gate?.state.toLowerCase();
  if (gate === 'failure' || gate === 'error') {
    return prior === 'findings' || prior === 'protected-path' ? prior : 'blocked-on-us';
  }
  if (gate === 'pending') {
    return facts.gate!.description.startsWith('Not started') ? 'limit-reached' : 'review-running';
  }
  // The verdict check is not in `others`, so a rollup it alone holds keeps the PR `approved`.
  if (facts.approval === 'approved') {
    return facts.others === 'failed' ? 'checks-failed' : 'approved';
  }
  // After a passing review the rollup stays red, or runs again, until the verdict is consumed.
  if (gate === 'success' && (facts.rollup === 'failure' || facts.rollup === 'pending')) {
    if (facts.others === 'failed') return 'checks-failed';
    return facts.others === 'running' ? 'checks-running' : 'waiting-approval';
  }
  if (facts.rollup === 'failure') return 'checks-failed';
  if (facts.rollup === 'success') return 'waiting-approval';
  return 'checks-running';
}

interface Entry {
  state: ForkState;
  /** Since when the PR has waited on us without a break. */
  waitingSince?: string;
}

const statePath = (boardDir: string): string => path.join(boardDir, 'fork-prs.json');

function readState(boardDir: string): Record<string, Entry> {
  try {
    return JSON.parse(readFileSync(statePath(boardDir), 'utf-8')) as Record<string, Entry>;
  } catch {
    return {};
  }
}

function writeState(boardDir: string, state: Record<string, Entry>): void {
  mkdirSync(boardDir, { recursive: true });
  const tmp = `${statePath(boardDir)}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf-8');
  renameSync(tmp, statePath(boardDir));
}

function mergeAuthorsOf(cwd: string): string[] {
  try {
    const yaml = readFileSync(path.join(cwd, '.ai-sdlc', 'agent-role.yaml'), 'utf-8');
    return resolveGovernanceFromYaml(yaml).mergeAuthors;
  } catch {
    return [];
  }
}

function json(run: CommandRunner, cwd: string, args: string[]): unknown[] {
  const r = run('gh', args, { cwd });
  if (r.status !== 0) throw new Error(`gh ${args.join(' ')}: ${r.stderr}`);
  return r.stdout
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as unknown);
}

interface PrView {
  state?: string;
  headRefOid?: string;
  mergeable?: string;
  mergeStateStatus?: string;
  author?: { login?: string };
  statusCheckRollup?: { name?: string; status?: string; conclusion?: string }[];
}

function rollupOf(view: PrView): ForkFacts['rollup'] {
  const check = view.statusCheckRollup?.filter((c) => c.name === ROLLUP_CHECK).pop();
  if (!check) return 'none';
  if (check.status !== 'COMPLETED') return 'pending';
  return check.conclusion === 'SUCCESS' ? 'success' : 'failure';
}

function othersOf(view: PrView): NonNullable<ForkFacts['others']> {
  // The last run of a name counts. Commit statuses have no name and are left out.
  const latest = new Map((view.statusCheckRollup ?? []).map((c) => [c.name, c]));
  const checks = [...latest.values()].filter(
    (c) =>
      c.name &&
      c.name !== ROLLUP_CHECK &&
      c.name !== VERDICT_CHECK &&
      !c.name.startsWith(GATE_JOB_PREFIX),
  );
  if (checks.some((c) => c.conclusion === 'FAILURE' || c.conclusion === 'TIMED_OUT')) {
    return 'failed';
  }
  return checks.some((c) => c.status !== 'COMPLETED') ? 'running' : 'passed';
}

/** Read what GitHub says about one fork PR; throws when it cannot be read. */
export function readForkFacts(
  run: CommandRunner,
  cwd: string,
  pr: number,
  mergeAuthors: string[],
): ForkFacts {
  const [view] = json(run, cwd, [
    'pr',
    'view',
    String(pr),
    '--json',
    'state,headRefOid,mergeable,mergeStateStatus,author,statusCheckRollup',
  ]) as PrView[];
  if (!view?.state || !view.headRefOid) throw new Error(`PR #${pr} could not be read`);
  const base: ForkFacts = {
    state: view.state,
    headSha: view.headRefOid,
    conflict: view.mergeable === 'CONFLICTING' || view.mergeStateStatus === 'DIRTY',
    approval: 'none',
    rollup: rollupOf(view),
    others: othersOf(view),
  };
  if (view.state !== 'OPEN') return base;
  const reviews = (
    json(run, cwd, [
      'api',
      '--paginate',
      `repos/{owner}/{repo}/pulls/${pr}/reviews?per_page=100`,
      '--jq',
      '.[] | {login: .user.login, state, commitId: .commit_id, submittedAt: .submitted_at, id}',
    ]) as PrReview[]
  ).map((r) => ({ ...r, submittedAt: r.submittedAt ?? '' }));
  const approval = evaluateApproval({
    reviews,
    headSha: view.headRefOid,
    author: view.author?.login ?? '',
    mergeAuthors,
  });
  const asksForChanges = approval.refusal?.endsWith('asks for changes') === true;
  const gate = (
    json(run, cwd, [
      'api',
      `repos/{owner}/{repo}/commits/${view.headRefOid}/status`,
      '--jq',
      '.statuses[] | {context, state, description}',
    ]) as { context: string; state: string; description?: string }[]
  ).find((s) => s.context === GATE_CONTEXT);
  return {
    ...base,
    approval:
      approval.refusal === null ? 'approved' : asksForChanges ? 'changes-requested' : 'none',
    ...(gate ? { gate: { state: gate.state, description: gate.description ?? '' } } : {}),
  };
}

export interface WatchForkOptions {
  boardDir: string;
  cwd: string;
  run: CommandRunner;
  /** The open fork PRs of this pass. */
  forks: readonly ForkPr[];
  /** PRs this pass merged. */
  merged: ReadonlySet<number>;
  /** False when the pass was limited to some PRs, so an unlisted one says nothing. */
  complete: boolean;
  now: Date;
  notifyPlanner?: (text: string) => void;
  log?: (line: string) => void;
}

/** Update the comment of every fork PR and report the ones that wait on us too long. */
export function watchForkPrs(opts: WatchForkOptions): void {
  const { boardDir, cwd, run, now } = opts;
  const state = readState(boardDir);
  const open = new Set(opts.forks.filter((f) => !f.isDraft).map((f) => f.number));
  const listed = new Set(opts.forks.map((f) => f.number));
  // A tracked PR that left the open list was merged or closed by someone else.
  const gone = opts.complete
    ? Object.keys(state)
        .map(Number)
        .filter((n) => !listed.has(n))
    : [];
  if (open.size === 0 && gone.length === 0) return;
  const mergeAuthors = mergeAuthorsOf(cwd);
  for (const pr of [...open, ...gone]) {
    try {
      const facts = readForkFacts(run, cwd, pr, mergeAuthors);
      if (opts.merged.has(pr)) facts.state = 'MERGED';
      if (facts.state === 'CLOSED') {
        delete state[pr];
        continue;
      }
      if (facts.state === 'OPEN' && !open.has(pr)) continue;
      const target: StatusTarget = { run, cwd, repo: '{owner}/{repo}', pr, mergeAuthors };
      const comments: FoundComment[] = findStatusComments(target);
      const onPr = comments[0];
      const sameHead = onPr?.headSha.toLowerCase() === facts.headSha.toLowerCase();
      const next = deriveForkState(facts, sameHead ? (onPr?.state ?? null) : null);
      // An unchanged state is left alone: its comment may list findings only the workflow has.
      if (!(sameHead && onPr?.state === next) && !(next === 'merged' && onPr?.state === next)) {
        upsertStatusComment(target, { state: next, headSha: facts.headSha }, comments);
      }
      if (next === 'merged') {
        delete state[pr];
        continue;
      }
      const waitingSince = WAITING_ON_US.has(next)
        ? (state[pr]?.waitingSince ?? now.toISOString())
        : undefined;
      state[pr] = { state: next, ...(waitingSince ? { waitingSince } : {}) };
      const report = (reason: string): void => {
        firstRoute(boardDir, pr, undefined, reason, opts.notifyPlanner);
      };
      if (next === 'limit-reached') {
        report('a fork PR review waits because a limit was reached');
      }
      if (waitingSince && now.getTime() - Date.parse(waitingSince) > FORK_WAIT_LIMIT_MS) {
        report(`a fork PR has waited on us for more than 24 hours (${next})`);
      }
    } catch (err) {
      opts.log?.(
        `fork PR #${pr} status not updated: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  writeState(boardDir, state);
}
