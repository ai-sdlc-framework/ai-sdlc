/**
 * The one status comment of a fork PR (AISDLC-1759): what passed, what happens next and who it
 * waits for, in plain words. The workflow (`cli-ucvg status-comment`) and the reconciler's fork
 * pass both write it through {@link upsertStatusComment}, so a PR never has a second one.
 *
 * Text that comes from the PR or from a reviewer is only ever inserted through {@link plainText},
 * so a mention or a link in it does not become active.
 *
 * @module governance/fork-status
 */

import type { CommandRunner } from '../hierarchy/types.js';

export type ForkState =
  | 'checks-running'
  | 'review-running'
  | 'limit-reached'
  | 'findings'
  | 'protected-path'
  | 'blocked-on-us'
  | 'waiting-approval'
  | 'approved'
  | 'changes-requested'
  | 'checks-failed'
  | 'conflict'
  | 'merged';

export const SENTENCES: Record<ForkState, string> = {
  'checks-running':
    'The automatic checks are running, so the next step is ours and you do not need to do anything.',
  'review-running':
    'The automatic review is waiting for us to start it or is running, so the next step is ours and you do not need to do anything.',
  'limit-reached':
    'The automatic review has not started because we reached a limit, so the next step is ours: we start it again and you do not need to do anything.',
  findings:
    'The automatic review found problems that need a change, so the next step is yours: fix the points below and push again.',
  'protected-path':
    'This pull request changes files that a pull request from a fork may not change, so the next step is ours: a maintainer decides what happens, and you can also remove those changes and push again.',
  'blocked-on-us':
    'Our automation could not finish and this is not a finding against your change, so the next step is ours: a maintainer looks at it.',
  'waiting-approval':
    'The automatic checks and review passed, so the next step is ours: a maintainer has to approve this pull request, and it then merges automatically.',
  approved:
    'A maintainer approved this pull request, so the next step is ours: it merges automatically once every check is green.',
  'changes-requested':
    'A maintainer asked for changes, so the next step is yours: read the review, make the changes and push again.',
  'checks-failed':
    'An automatic check failed, so the next step is yours: open the failing check, fix it and push again (if it looks unrelated to your change, we re-run it).',
  conflict:
    'Your branch conflicts with main, so the next step is yours: rebase it onto main, solve the conflict and push again.',
  merged: 'This pull request is merged, so nobody needs to do anything else.',
};

/** States in which the next step is the maintainers', not the contributor's. */
export const WAITING_ON_US: ReadonlySet<ForkState> = new Set<ForkState>([
  'checks-running',
  'review-running',
  'limit-reached',
  'protected-path',
  'blocked-on-us',
  'waiting-approval',
  'approved',
]);

/** States without a review verdict yet: the rollup check is red and that needs saying. */
const NO_VERDICT_YET: ReadonlySet<ForkState> = new Set<ForkState>([
  'checks-running',
  'review-running',
  'limit-reached',
]);

export const PR_READY_NOTE =
  'The `ai-sdlc/pr-ready` check shows red until the review has finished. That is expected and is not a problem with your change.';

const MARKER_PREFIX = '<!-- ai-sdlc:fork-pr-status ';
const MAX_ITEMS = 20;
const MAX_ITEM_CHARS = 500;

/**
 * Untrusted text as an inline code span: GitHub activates no mention, link or HTML inside one.
 * Backticks and control characters are removed, so the text cannot leave the span.
 */
export function plainText(text: string): string {
  const clean = text
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/`/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ITEM_CHARS);
  return `\`${clean || '(empty)'}\``;
}

export interface StatusItem {
  path?: string | undefined;
  message?: string | undefined;
}

export interface StatusComment {
  state: ForkState;
  headSha: string;
  /** Review findings that need a change, or the files a fork may not change. */
  items?: readonly StatusItem[];
}

export function renderStatusComment({ state, headSha, items = [] }: StatusComment): string {
  const head = /^[0-9a-f]{7,64}$/i.test(headSha) ? headSha : 'unknown';
  const lines = [`${MARKER_PREFIX}state=${state} head=${head} -->`, SENTENCES[state]];
  if (items.length > 0) {
    lines.push('');
    for (const item of items.slice(0, MAX_ITEMS)) {
      const parts = [item.path, item.message].filter((p): p is string => !!p);
      lines.push(`- ${parts.map(plainText).join(' ')}`);
    }
    if (items.length > MAX_ITEMS) lines.push(`- and ${items.length - MAX_ITEMS} more`);
  }
  if (NO_VERDICT_YET.has(state)) lines.push('', PR_READY_NOTE);
  return lines.join('\n');
}

export interface FoundComment {
  id: number;
  body: string;
  state: ForkState | null;
  headSha: string;
}

export interface StatusTarget {
  run: CommandRunner;
  cwd?: string;
  /** `owner/name`, or `{owner}/{repo}` to let `gh` fill it from `cwd`. */
  repo: string;
  pr: number;
  /** Accounts whose marked comment is ours, besides the bot and repository members. */
  mergeAuthors?: readonly string[];
}

const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** Our status comments, oldest first; a contributor's copy of the marker is not ours. */
export function findStatusComments(target: StatusTarget): FoundComment[] {
  const out = target.run(
    'gh',
    [
      'api',
      '--paginate',
      `repos/${target.repo}/issues/${target.pr}/comments?per_page=100`,
      '--jq',
      '.[] | {id, body, login: .user.login, association: .author_association}',
    ],
    { cwd: target.cwd },
  );
  if (out.status !== 0) throw new Error(`could not read the comments of PR #${target.pr}`);
  const authors = new Set(
    ['github-actions[bot]', ...(target.mergeAuthors ?? [])].map((a) => a.toLowerCase()),
  );
  const found: FoundComment[] = [];
  for (const line of out.stdout.split('\n')) {
    if (line.trim() === '') continue;
    const c = JSON.parse(line) as {
      id: number;
      body?: string;
      login?: string;
      association?: string;
    };
    if (!c.body?.startsWith(MARKER_PREFIX)) continue;
    const ours =
      authors.has((c.login ?? '').toLowerCase()) || TRUSTED_ASSOCIATIONS.has(c.association ?? '');
    if (!ours) continue;
    const marker = /state=([a-z-]+) head=([0-9a-z]+)/i.exec(c.body.split('\n')[0]!);
    const state = marker?.[1];
    found.push({
      id: c.id,
      body: c.body,
      state: state && state in SENTENCES ? (state as ForkState) : null,
      headSha: marker?.[2] ?? '',
    });
  }
  return found;
}

/** Create or update the one comment; extra copies (two writers at once) are removed. */
export function upsertStatusComment(
  target: StatusTarget,
  comment: StatusComment,
  existing: FoundComment[] = findStatusComments(target),
): 'created' | 'updated' | 'unchanged' {
  const body = renderStatusComment(comment);
  const call = (args: string[]): void => {
    const r = target.run('gh', ['api', ...args], { cwd: target.cwd });
    if (r.status !== 0) {
      throw new Error(`could not write the status comment of PR #${target.pr}: ${r.stderr}`);
    }
  };
  const [first, ...extra] = existing;
  for (const c of extra) {
    call(['-X', 'DELETE', `repos/${target.repo}/issues/comments/${c.id}`]);
  }
  if (!first) {
    call([`repos/${target.repo}/issues/${target.pr}/comments`, '-f', `body=${body}`]);
    return 'created';
  }
  if (first.body === body) return 'unchanged';
  call(['-X', 'PATCH', `repos/${target.repo}/issues/comments/${first.id}`, '-f', `body=${body}`]);
  return 'updated';
}

/** Outcome of the workflow run of one head, as the job results and report describe it. */
export interface RunOutcome {
  classifyResult: string;
  budgetAllowed: string;
  degraded: string;
  signResult: string;
  /** The unsigned review report, parsed; `undefined` when there is none. */
  report?: unknown;
}

/** Findings that are about our reviewer, not about the contributor's change. */
const NOT_THE_CONTRIBUTORS = /^reviewer (not available|response parse failure)/i;

/**
 * What the contributor has to change, from a report that was not approved: failed tests and
 * critical or major findings; without either, the findings of the reviewers that refused.
 */
export function blockingFindings(report: unknown): StatusItem[] {
  const r = report as {
    consensus?: { approved?: boolean };
    differentialTest?: {
      upstreamSuitePassed?: boolean;
      newTestsPassed?: boolean;
      sandboxError?: boolean;
    };
    reviewers?: Record<
      string,
      {
        approved?: boolean;
        findings?: { severity?: string; message?: string; path?: string }[];
      }
    >;
  };
  if (r?.consensus?.approved !== false) return [];
  const tests = r.differentialTest;
  const failed: StatusItem[] = [];
  // A sandbox error means there is no test result, which is not the contributor's.
  if (tests && tests.sandboxError !== true) {
    if (tests.upstreamSuitePassed === false) {
      failed.push({ message: 'The existing tests fail with this change.' });
    }
    if (tests.newTestsPassed === false) {
      failed.push({ message: 'The tests added by this pull request fail.' });
    }
  }
  const reviewers = Object.values(r.reviewers ?? {});
  const theirs = (of: typeof reviewers) =>
    of.flatMap((v) => v.findings ?? []).filter((f) => !NOT_THE_CONTRIBUTORS.test(f.message ?? ''));
  const serious = theirs(reviewers).filter(
    (f) => f.severity === 'critical' || f.severity === 'major',
  );
  const found =
    serious.length > 0 || failed.length > 0
      ? serious
      : theirs(reviewers.filter((v) => v.approved === false));
  return [...failed, ...found.map((f) => ({ path: f.path, message: f.message }))];
}

/** The reason the review stage stopped without a test result, when the report carries one. */
function sandboxStopMessage(report: unknown): string | undefined {
  const message = (report as { sandboxStop?: { message?: unknown } } | undefined)?.sandboxStop
    ?.message;
  return typeof message === 'string' && message ? message : undefined;
}

/** The state the workflow reports once its review jobs have ended. */
export function stateOfRun(run: RunOutcome): { state: ForkState; items?: StatusItem[] } {
  if (run.classifyResult !== 'success') return { state: 'blocked-on-us' };
  if (run.budgetAllowed === 'false') return { state: 'limit-reached' };
  if (run.degraded === 'true') return { state: 'blocked-on-us' };
  // A stopped sandbox is not a finding, but the contributor is told why it stopped.
  const stop = sandboxStopMessage(run.report);
  if (stop) return { state: 'blocked-on-us', items: [{ message: stop }] };
  const items = blockingFindings(run.report);
  if (items.length > 0) return { state: 'findings', items };
  return { state: run.signResult === 'success' ? 'waiting-approval' : 'blocked-on-us' };
}
