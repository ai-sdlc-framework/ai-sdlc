/**
 * Coded PR reconciler (RFC-0054, AISDLC-829).
 *
 * The facts about open PRs are REST JSON and the decision is a table, so no model is
 * involved: this module lists open PRs, classifies each with `pr-state.ts`, keeps one
 * `landing/<pr>.json` record per PR (owner, state, action, history) and runs the one
 * action the table names. It is idempotent: the same facts twice give the same record
 * and no second action.
 *
 * Two action sets share the classifier: the task set (PRs with a task id, acted on
 * from `ready` on) and the docs set (filing, decision-sync and docs PRs, owned by the
 * machine from birth). The release-please PR is reported and never acted on.
 */

import { noteInterval, readIntervals } from './interval-log.js';
import { MAIN_HEALTH_FILENAME } from '../kpi/late-pr-events.js';
import { isWaitingForMain, WAITING_FOR_MAIN_REASON } from '../dispatch/red-main.js';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { now as clockNow } from '../clock.js';
import type { OnMainCheck } from './superseded.js';
import { buildCiRoundNote, writeCiRoundNote } from './ci-round.js';
import { orderRepairFirst } from '../kpi/mitigations.js';
import {
  gateRunListArgs,
  gateRunStateArgs,
  parseGateRunId,
  parseGateRunState,
} from './gate-run.js';
import {
  classifyPr,
  dropSupersededCancelled,
  type PrCheck,
  type PrFacts,
  type PrState,
} from './pr-state.js';
import { codeqlRunsOnPullRequests, draftHeldMessage, draftHoldQuery } from './mark-ready.js';
import { changesRequestedIn } from '../steps/pr-reviews.js';
import { REBASE_CONFLICT_CAUSE } from './playbook.js';
import { collectVerdicts, readInflightManifest, readQueuedManifest } from '../dispatch/board.js';
import { resolveTargetBranch } from '../steps/02-compute-branch.js';
import { DECISIONS_SYNC_BRANCH } from '../decisions/remote-persist.js';
import { completeLandedIterateNeeded } from '../dispatch/complete.js';
import { retireBlockedManifest, retireFailedVerdict } from '../dispatch/retire-landed.js';
import { clearRuling, readRuling } from '../dispatch/ruling.js';
import type { TaskRuling } from '../dispatch/types.js';
import { DOCS_BRANCH_PREFIXES } from './filing-branches.js';
import { cachedGh, GH_READ_TTL_MS } from './gh-read-cache.js';
import {
  disableAutoMergeArgs,
  isStandingTrustRefusal,
  PR_HOLD_LABEL,
} from '../governance/merge-if-eligible.js';
import { securityAlwaysFrom } from '../attestation/review-coverage.js';
import { loadIndependencePolicyAtSync } from '../attestation/independence-policy.js';
import { judgeVerdictRecord } from '../attestation/verdict-check.js';
import { LEAVES_FILE, RECORD_FILE, VerdictRecordSchema } from '../attestation/verdict-record.js';
import { isReviewAuthorityHold } from '../governance/rfc-review-authorities.js';
import { localDiffChangedFiles } from '../governance/local-pr-diff.js';
import type { CommandRunner } from './types.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';

/** Task set: one action per classifier state (RFC-0054 ownership table). */
export const TASK_ACTIONS: Record<PrState, string> = {
  merged: 'mark-landed',
  'manifest-branch-mismatch': 'rewrite-manifest',
  // `land-prep` (AISDLC-881) is not built yet: `reenter` runs its rebase for a BEHIND PR.
  'behind-or-dirty': 'land-prep',
  'needs-re-review': 'review-resume',
  'rate-limited': 'wait-and-rerun',
  'stale-verdict-check': 'rerun-stale-verdict-check',
  'real-failure': 'reenter',
  'cancelled-or-infra': 'retrigger-once',
  'ready-to-flip': 'flip-ready-takeover',
  'armed-clean': 'none',
  pending: 'none',
  'no-match': 'route-to-planner',
};

/** AISDLC-1202: reason logged when a failing check is not counted against a live claim. */
export const LIVE_CLAIM_NOTE = 'failure not counted: task is inflight with a live claim';

/** Docs set: one action per classifier state. */
export const DOCS_ACTIONS: Record<PrState, string> = {
  merged: 'mark-landed',
  'manifest-branch-mismatch': 'none',
  'behind-or-dirty': 'rebase-in-place',
  'needs-re-review': 'none',
  'rate-limited': 'wait-and-rerun',
  'stale-verdict-check': 'route-to-planner',
  'real-failure': 'route-to-planner',
  'cancelled-or-infra': 'retrigger-once',
  'ready-to-flip': 'none',
  'armed-clean': 'none',
  pending: 'none',
  'no-match': 'arm',
};

/** AISDLC-1385: note on a green approved draft someone converted back to draft. */
export const DRAFT_HOLD_NOTE = 'converted to draft by hand: held, not flipped ready';
/** AISDLC-1385: note when the convert-to-draft timeline could not be read; fail closed. */
export const DRAFT_TIMELINE_UNREAD_NOTE = 'draft timeline unread: not flipped ready';
/** AISDLC-1937: notes naming the unmet precondition of the ready flip (RFC-0054 OQ-7). */
export const CODEQL_NOT_GREEN_NOTE = 'CodeQL is not green on the head: not flipped ready';
export const REVIEWS_UNREAD_NOTE = 'reviews unread: not flipped ready';
export const CHANGES_REQUESTED_NOTE = 'changes requested: not flipped ready';

/** Docs action used instead of `route-to-planner` when the failing check is the DoR gate. */
export const DOCS_DOR_ACTION = 'rerun-dor';

export type PrKind = 'task' | 'docs' | 'decisions-sync' | 'deps' | 'release' | 'envelope';

const DRAFT_NO_CLAIM_REASON =
  'draft task PR with no live manifest on the board and no done verdict';

/** AISDLC-1717: a task PR stacked on another branch; followed by the branch names. */
const WRONG_BASE_REASON_PREFIX = 'base branch is';

/** AISDLC-1656: a run that stopped wanting more work; followed by the start of its verdict notes. */
const ITERATION_CAP_REASON_PREFIX = 'iteration cap hit:';
const ITERATION_CAP_NOTES_MAX = 200;

/** Facts for one PR as the reconciler gathers them. */
export interface ReconcilePr extends PrFacts {
  title?: string;
  headSha?: string;
  /** Every changed file is documentation, backlog or spec. */
  docsOnly?: boolean;
  /** The executor that holds the task, for the record's owner. */
  executor?: string;
  /** The executor is gone after signing: the machine takes over. */
  executorDead?: boolean;
  /** AISDLC-1595: when the base branch moved under this PR (the merge that made it DIRTY or BEHIND). */
  baseMovedAt?: string;
  /** Where the task's manifest sits on the board, when it has one. */
  manifestState?: 'queue' | 'inflight';
  /** AISDLC-1998: the task is inflight and no verdict is on the board: its run is still going. */
  liveClaim?: boolean;
  /** AISDLC-1998: the task's run ended on a rebase conflict and its failure record is on the board. */
  conflictStop?: boolean;
  /** AISDLC-1751: the task is parked until a check passes on main again. */
  waitingForMain?: boolean;
  /** AISDLC-1091: why no lane can act on this PR; the row is `unowned` and goes to the planner. */
  unownedReason?: string;
  /**
   * AISDLC-1139: a draft task PR with no live claim whose failed verdict records a signed
   * attestation (every reviewer approved); only the push is missing, so the machine owns it.
   */
  reclaimable?: boolean;
  /** AISDLC-1374: the repo has no GitHub auto-merge; the lander squashes a green CLEAN docs PR itself. */
  autoMergeUnavailable?: boolean;
  /** AISDLC-1232: reruns already recorded for this head in `reentered.json`. */
  staleRerunCount?: number;
  /**
   * AISDLC-1238: the head the previous automatic CI round started from, set when the diff from it
   * to this head touches only `backlog/**` and `.ai-sdlc/reviews/**` (the pipeline's own chore commits).
   */
  choreOnlySince?: string;
  /** AISDLC-1158: the commit the PR merged as, when the merge was read from GitHub. */
  mergeSha?: string;
  /** AISDLC-1386: the PR carries the hold label; nothing arms, flips or merges it. */
  held?: boolean;
  /** AISDLC-1385: login of the last actor who converted this PR back to draft. */
  convertedToDraftBy?: string;
  /** AISDLC-1385: the timeline read for a convert-to-draft event failed; the draft is not flipped. */
  draftTimelineUnread?: boolean;
  /** AISDLC-1937: CodeQL runs on pull requests here and no successful run is on the head. */
  codeqlNotGreen?: boolean;
  /** AISDLC-1937: a reviewer's latest review requests changes. */
  changesRequested?: boolean;
  /** AISDLC-1937: the reviews could not be read; the draft is not flipped. */
  reviewsUnread?: boolean;
}

export interface LandingEntry {
  ts: string;
  state: PrState;
  action: string;
  headSha?: string;
}

export interface LandingRecord {
  pr: number;
  kind: Exclude<PrKind, 'release'>;
  /** AISDLC-1177: head branch of the PR, so the sweep can tell a filing PR from a code PR. */
  headBranch?: string;
  taskId?: string;
  owner: string;
  state: PrState;
  action: string;
  headSha?: string;
  failingLine?: string;
  /** The planner ruling text that holds this PR (action `held`). */
  ruling?: string;
  /** Set when the same-head loop guard replaced the action with `route-to-planner`. */
  note?: string;
  /** Set when the last run of `action` failed; the next pass retries without a new history entry. */
  actionFailed?: boolean;
  /** AISDLC-1125: failed runs of `action` on this head; the second routes to the planner and stops retries. */
  failedAttempts?: number;
  /** `rate-limited` only: when the installation limit resets and the rerun may fire. */
  rateLimitResetAt?: string;
  /** `rate-limited` only: the head sha already rerun once; never rerun it again. */
  rerunHeadSha?: string;
  /** AISDLC-1092: when the action last ran or the state last changed; absent on older records. */
  lastActionAt?: string;
  /** AISDLC-1092: aged re-runs of `action` on this head; the head's attempts are capped. */
  agedAttempts?: number;
  /** AISDLC-1156: times a routing with no state change re-escalated as a stall, once per threshold window. */
  stalledRoutes?: number;
  delivered?: string;
  landed?: string;
  /** AISDLC-1158: the commit that landed, when known. */
  landedSha?: string;
  /** AISDLC-1397: issues commented on when the task PR landed; set once, never commented again. */
  issueComments?: number[];
  /** Set once the PR is confirmed closed without landing; the record is not re-checked. */
  closedUnlanded?: string;
  /** AISDLC-1454: the executor re-entry queued when land-prep was exhausted with no live claim. */
  reentry?: ReentryMark;
  /**
   * AISDLC-1449 (DEC-0440): the merge gate refused to arm this head because it changes an RFC
   * with declared review authorities. The head is never armed again; the operator merges by hand.
   * AISDLC-1387: also set for a standing trust refusal (`note` set, `title` the PR title then);
   * that hold lifts when the head or the title changes.
   */
  authorityHold?: { headSha: string; reason: string; note?: string; title?: string };
  /** AISDLC-1679: whether this routed PR's change already landed on main through another PR. */
  onMain?: OnMainCheck;
  /** AISDLC-1529: when the `ai-sdlc/hold` label's expiry passes (ISO); the date never lifts the label. */
  holdUntil?: string;
  /** AISDLC-1529: the held PR is green and clean on its last pass, so only the label keeps it unmerged. */
  heldReady?: boolean;
  history: LandingEntry[];
}

/** AISDLC-1454: one executor re-entry per head, queued when land-prep is exhausted. */
export interface ReentryMark {
  headSha: string;
  at: string;
  /** `queued`: one manifest is on the board; `failed`: the planner decides, then re-enters by hand. */
  status: 'queued' | 'failed';
  note?: string;
}

/** AISDLC-1454: the action that queues an executor re-entry for a conflicted PR. */
export const QUEUE_REENTRY_ACTION = 'queue-reentry';

/** The routing suffix that says how a conflicted PR will be pushed; never a dead end. */
export function reentryLine(mark: ReentryMark, pr: number, taskId: string): string {
  if (mark.status === 'queued') {
    return (
      `re-entry queued for an executor (it rebases and pushes from the task worktree); ` +
      `hand a conflict resolution to it with cli-dispatch reentry-note ${taskId} --note <text>`
    );
  }
  return (
    `re-entry could not be queued${mark.note ? ` (${mark.note})` : ''}; ` +
    `planner decision needed, then re-entry with cli-dispatch reenter ${pr} --executor-round`
  );
}

/** AISDLC-1998: note while a live run holds a conflicted PR; nothing is started or counted. */
export const LIVE_CONFLICT_NOTE =
  'conflicted with a live claim: the conflict round starts when the run ends';
/** AISDLC-1998: why a second conflict stop on one head goes to the planner. */
export const REPEAT_CONFLICT_NOTE =
  'the conflict round on this head stopped on rebase-conflict again';

/** Dependabot head branches (AISDLC-1091). */
export const DEPS_BRANCH_PREFIX = 'dependabot/';
/** AISDLC-1548 (DEC-0475): `release.yml` envelope PR branches, ahead of the generic `ai-sdlc/` task rule. */
export const ENVELOPE_BRANCH_RE = /^ai-sdlc\/mcp-envelope-\d+\.\d+\.\d+/;
export { DOCS_BRANCH_PREFIXES };
const TASK_ID_IN_TEXT = new RegExp(`\\b${WORK_ITEM_ID_SOURCE}\\b`);
const RELEASE_RE = /^chore: release\b|^release-please--/i;

/** AISDLC-1529: every check passed (and there is at least one). */
function greenChecks(checks: readonly { conclusion?: string }[] | undefined): boolean {
  return (
    checks !== undefined && checks.length > 0 && checks.every((c) => c.conclusion === 'success')
  );
}

/** Decide what kind of PR this is. Pure. A PR with no task id is a docs PR. */
export function detectKind(f: { title?: string; headBranch?: string; taskId?: string }): PrKind {
  if (RELEASE_RE.test(f.title ?? '') || RELEASE_RE.test(f.headBranch ?? '')) return 'release';
  const branch = f.headBranch ?? '';
  if (branch === DECISIONS_SYNC_BRANCH) return 'decisions-sync';
  if (branch.startsWith(DEPS_BRANCH_PREFIX)) return 'deps';
  if (ENVELOPE_BRANCH_RE.test(branch)) return 'envelope';
  if (DOCS_BRANCH_PREFIXES.some((p) => branch.startsWith(p))) return 'docs';
  return f.taskId ? 'task' : 'docs';
}

/** Task id from a branch or title, when one is named. */
export function taskIdFrom(branch?: string, title?: string): string {
  const fromBranch = new RegExp(`^ai-sdlc/(${WORK_ITEM_ID_SOURCE})`, 'i').exec(branch ?? '');
  if (fromBranch?.[1]) return fromBranch[1].toUpperCase();
  return TASK_ID_IN_TEXT.exec(title ?? '')?.[0] ?? '';
}

export interface Decision {
  kind: PrKind;
  state: PrState;
  action: string;
  failingLine?: string;
  /** Ruling text, when the action is `held`. */
  ruling?: string;
  /** Why the action was replaced (same-head loop guard). */
  note?: string;
}

/** A planner ruling on the PR's task, with whether its `until` task has merged (AISDLC-903). */
export interface RulingFacts {
  ruling: TaskRuling;
  untilMerged: boolean;
}

/** Task states a ruling holds: the ones that would otherwise reach the planner or a fix round. */
const HELD_ACTIONS = new Set(['reenter', 'route-to-planner']);

/** Classify one PR and pick its action from the set that owns it. Pure. */
export /**
 * AISDLC-1508: the next action for an unowned PR, appended to the route note. `write-manifest`
 * has no role guard of its own (any caller may run it), but it only rewrites the branch of a
 * manifest that is already queued: with none it exits 1 ("no queued manifest"), so the note says so.
 */
function unownedRepair(f: ReconcilePr): string {
  // Checked first: the reason quotes verdict notes, which could match a later test.
  if (f.unownedReason?.startsWith(ITERATION_CAP_REASON_PREFIX)) {
    // Without a note, reenter refuses a `pending` or `no-match` PR, which a held draft usually is.
    return ` | repair: \`cli-dispatch reenter ${f.prNumber} --developer-round --note-file <absolute path>\` (a file naming the open finding)`;
  }
  if (f.unownedReason === DRAFT_NO_CLAIM_REASON && f.taskId) {
    return (
      ` | repair: \`cli-dispatch write-manifest --task-id ${f.taskId} --from-pr ${f.prNumber}\`` +
      ' (no role guard; it rewrites a queued manifest only and fails with "no queued manifest" when none exists,' +
      ' then the operator re-dispatches the task or lands the PR by hand)'
    );
  }
  if (f.unownedReason?.includes('names no task id')) {
    return ' | repair: file a task and push the work on a `<type>/<task-id>-...` branch, or the operator lands it by hand';
  }
  return '';
}

export function decide(
  f: ReconcilePr,
  record?: LandingRecord,
  ruled?: RulingFacts,
  maxSameHeadActions = 1,
  maxCiRounds = DEFAULT_MAX_CI_ROUNDS,
): Decision {
  const kind = detectKind({
    ...(f.title === undefined ? {} : { title: f.title }),
    ...(f.headBranch === undefined ? {} : { headBranch: f.headBranch }),
    taskId: f.taskId,
  });
  if (kind === 'release') return { kind, state: 'no-match', action: 'report-only' };
  const c = classifyPr(f);
  const base = {
    kind,
    state: c.state,
    ...(c.failingLine === undefined ? {} : { failingLine: c.failingLine }),
  };
  // AISDLC-1386: a held PR waits for a human; no arm, flip, merge or fix round runs on it.
  // An armed held PR would still merge on green (GitHub auto-merge), so it is disarmed first.
  if (f.held === true && !f.merged) {
    if (f.autoMergeArmed === true) return { ...base, action: 'disarm-held' };
    return { ...base, action: 'held', ruling: `label ${PR_HOLD_LABEL}` };
  }
  // AISDLC-1751: the dispatch tick re-enters it; a red draft PR starts no round meanwhile.
  if (f.waitingForMain === true && !f.merged) {
    return { ...base, action: 'held', ruling: WAITING_FOR_MAIN_REASON };
  }
  // No lane owns it: a written reason and the planner, never a silent `none`.
  if (f.unownedReason !== undefined && !f.merged) {
    return {
      ...base,
      action: 'route-to-planner',
      // The planner notice carries `failingLine`; without it this one would read just the state.
      ...(f.unownedReason.startsWith(WRONG_BASE_REASON_PREFIX)
        ? { failingLine: f.unownedReason }
        : {}),
      note: `unowned: ${f.unownedReason}${unownedRepair(f)}`,
    };
  }
  if (kind === 'task' && f.reclaimable === true && f.draft === true && !f.merged) {
    // Rewrite the manifest from the PR, then re-enter in push-only mode (AISDLC-821).
    const action = f.manifestState === undefined ? 'rewrite-manifest' : 'push-only-reenter';
    // The reenter already queued its manifest on this head: wait for the executor to claim
    // it instead of re-running reenter every tick (the guard never counts repeats in a row).
    if (
      action === 'push-only-reenter' &&
      record?.action === 'push-only-reenter' &&
      record.history.at(-1)?.headSha === f.headSha
    ) {
      return { ...base, action: 'none' };
    }
    return guardSameHead({ ...base, action }, f, record, maxSameHeadActions);
  }
  if (kind === 'docs' || kind === 'decisions-sync' || kind === 'deps' || kind === 'envelope') {
    const checks = f.checks ?? [];
    let action = DOCS_ACTIONS[c.state];
    if (kind === 'deps' && c.state === 'behind-or-dirty') action = 'update-branch';
    if (checks.some((k) => /dor/i.test(k.name) && k.conclusion === 'failure')) {
      if (c.state !== 'merged') action = DOCS_DOR_ACTION;
    } else if (c.state === 'no-match') {
      if (!(allGreen(checks) && f.mergeStateStatus === 'CLEAN' && !f.autoMergeArmed)) {
        action = 'route-to-planner';
      } else if (kind === 'docs' && f.autoMergeUnavailable === true) {
        // No auto-merge to arm: the lander squashes it once green and CLEAN (AISDLC-1374).
        action = 'none';
      }
    }
    return guardSameHead({ ...base, action }, f, record, maxSameHeadActions);
  }
  // A queued manifest with the wrong branch is repaired at once; an inflight one is reported.
  if (c.state === 'manifest-branch-mismatch' && f.manifestState !== undefined) {
    return { ...base, action: f.manifestState === 'queue' ? 'rewrite-manifest' : 'report-only' };
  }
  // Task set: the executor owns the PR until it is delivered (flipped ready); a stale
  // claim, or a dead executor after signing, hands it to the machine.
  const delivered = f.merged === true || f.draft === false || record?.delivered !== undefined;
  const takeover = f.executorDead === true;
  // AISDLC-1595: a conflicted task PR starts its round on the first tick that sees it DIRTY with no
  // live run. The round rebases and ships one atomic branch-plus-verdict push; land-prep cannot
  // carry a resolved conflict. A live run is left to end first (AISDLC-1998): Step 10.5 never
  // resolves a conflict, so there is nothing to hand it.
  if (c.state === 'behind-or-dirty' && f.mergeStateStatus === 'DIRTY' && f.taskId && !f.merged) {
    if (f.liveClaim === true) return { ...base, action: 'none', note: LIVE_CONFLICT_NOTE };
    // AISDLC-1998: one automatic round per head. A failed `reenter` keeps its own retry.
    if (
      f.conflictStop === true &&
      record !== undefined &&
      record.actionFailed !== true &&
      record.history.some((h) => h.action === QUEUE_REENTRY_ACTION && h.headSha === f.headSha)
    ) {
      return {
        ...base,
        action: 'route-to-planner',
        failingLine: REPEAT_CONFLICT_NOTE,
        note: REPEAT_CONFLICT_NOTE,
      };
    }
    return guardSameHead({ ...base, action: QUEUE_REENTRY_ACTION }, f, record, maxSameHeadActions);
  }
  if (!delivered && !takeover) return { ...base, action: 'none' };
  // AISDLC-1202: a red check on a PR whose task is inflight with a live claim is a round in progress
  // (the reviewers have not signed the new head); it is not counted as a failure and nothing runs.
  // AISDLC-1382: the same holds for a head no row matches (no verdict yet for it): not routed.
  if (
    (c.state === 'real-failure' || c.state === 'no-match') &&
    f.manifestState === 'inflight' &&
    !takeover
  ) {
    return { ...base, action: 'none', note: LIVE_CLAIM_NOTE };
  }
  // AISDLC-1232: one rerun per head; a second stale classification means the rerun did not turn green.
  if (c.state === 'stale-verdict-check' && (f.staleRerunCount ?? 0) >= 1) {
    return { ...base, action: 'route-to-planner', note: 'stale-verdict-check@2' };
  }
  let action = TASK_ACTIONS[c.state];
  // A green, CLEAN, unarmed ready task PR is armed by the reconciler (AISDLC-1091).
  if (c.state === 'no-match' && f.draft !== true && isGreenCleanUnarmed(f)) action = 'arm';
  if (ruled && c.state !== 'merged') {
    if (ruled.untilMerged) return { ...base, action: 'ready-to-requeue' };
    if (HELD_ACTIONS.has(action)) return { ...base, action: 'held', ruling: ruled.ruling.text };
  }
  // AISDLC-1385: converting to draft is the only stop GitHub gives a reviewer; never override it.
  if (action === 'flip-ready-takeover') {
    if (f.convertedToDraftBy !== undefined) {
      return {
        ...base,
        action: 'route-to-planner',
        failingLine: draftHeldMessage(f.convertedToDraftBy, f.prNumber),
        note: DRAFT_HOLD_NOTE,
      };
    }
    if (f.draftTimelineUnread === true) {
      return { ...base, action: 'none', note: DRAFT_TIMELINE_UNREAD_NOTE };
    }
    if (f.changesRequested === true) {
      return {
        ...base,
        action: 'route-to-planner',
        failingLine: CHANGES_REQUESTED_NOTE,
        note: CHANGES_REQUESTED_NOTE,
      };
    }
    if (f.reviewsUnread === true) return { ...base, action: 'none', note: REVIEWS_UNREAD_NOTE };
    if (f.codeqlNotGreen === true) {
      return { ...base, action: 'none', note: CODEQL_NOT_GREEN_NOTE };
    }
  }
  if (action === 'reenter' && c.state === 'real-failure') {
    const bounded = guardCiRounds({ ...base, action }, f, record, maxCiRounds);
    if (bounded) return bounded;
  }
  return guardSameHead({ ...base, action }, f, record, maxSameHeadActions);
}

/** AISDLC-1238: timestamp of the last ordered CI round, as a spreadable context fragment. */
function lastRoundAtOf(record: LandingRecord | undefined): { lastRoundAt?: string } {
  const last = [...(record?.history ?? [])]
    .reverse()
    .find((h) => h.action === 'reenter' && h.state === 'real-failure');
  return last ? { lastRoundAt: last.ts } : {};
}

/** AISDLC-1238: paths the pipeline's own chore commits touch. */
const CHORE_PATH_RE = /^(backlog\/|\.ai-sdlc\/reviews\/)/;

/** The previous round's head when the diff to `head` is chore-only; undefined otherwise or when unknown. */
function choreOnlySinceOf(
  run: CommandRunner,
  cwd: string,
  record: LandingRecord | undefined,
  head: string | undefined,
): string | undefined {
  if (!record || !head) return undefined;
  const last = [...record.history]
    .reverse()
    .find((h) => h.action === 'reenter' && h.state === 'real-failure');
  if (!last?.headSha || last.headSha === head) return undefined;
  const r = run(
    'gh',
    ['api', `repos/{owner}/{repo}/compare/${last.headSha}...${head}`, '--jq', '.files[].filename'],
    { cwd },
  );
  if (r.status !== 0) return undefined;
  const files = r.stdout.split('\n').filter((l) => l.trim() !== '');
  if (files.length === 0) return undefined;
  let all = files;
  // The compare API truncates at 300 files; take the complete list from a local diff (AISDLC-1505).
  if (files.length >= 300) {
    const local = localDiffChangedFiles(last.headSha, head, cwd);
    if (!('files' in local)) return undefined;
    all = local.files.flatMap((f) => (f.previousPath ? [f.path, f.previousPath] : [f.path]));
  }
  return all.every((x) => CHORE_PATH_RE.test(x)) ? last.headSha : undefined;
}

/** AISDLC-1231: default rounds of automatic CI repair on one PR before the planner is told. */
export const DEFAULT_MAX_CI_ROUNDS = 3;

/** States that end a run of CI failures: the PR was green on some head. */
const GREEN_STATES = new Set<PrState>(['armed-clean', 'ready-to-flip', 'merged']);

/** CI rounds already ordered on this PR since it was last green (history entries of `reenter`). */
export function ciRoundsOf(record: LandingRecord | undefined): number {
  let n = 0;
  for (let i = (record?.history.length ?? 0) - 1; i >= 0; i--) {
    const h = record!.history[i]!;
    if (GREEN_STATES.has(h.state)) break;
    if (h.action === 'reenter' && h.state === 'real-failure') n++;
  }
  return n;
}

/**
 * AISDLC-1231: a task PR with a red check gets a developer round automatically, bounded by
 * `maxCiRounds`. A fourth round, or a round on the head the previous round started from
 * (the executor pushed nothing), goes to the planner as `ci-rounds@<n>`. A round on this head
 * whose manifest is still queued has not started, so it is waited for.
 */
function guardCiRounds(
  d: Decision,
  f: ReconcilePr,
  record: LandingRecord | undefined,
  maxCiRounds: number,
): Decision | undefined {
  if (!record || !f.headSha) return undefined;
  // The round for this head is already ordered; the pass is the idempotent no-op.
  if (record.action === 'reenter' && record.headSha === f.headSha) return undefined;
  const lastRound = [...record.history]
    .reverse()
    .find((h) => h.action === 'reenter' && h.state === 'real-failure');
  const sameHead = lastRound !== undefined && lastRound.headSha === f.headSha;
  // AISDLC-1792: a later pass may have recorded another action; the queued round is still the
  // one ordered for this head.
  if (sameHead && f.manifestState === 'queue') return { ...d, action: 'none' };
  // AISDLC-1238: a head that differs from the last round's only by chore commits is no progress.
  if (f.choreOnlySince) {
    return {
      ...d,
      action: 'route-to-planner',
      note: `no content change since ${f.choreOnlySince.slice(0, 7)}`,
    };
  }
  const n = ciRoundsOf(record);
  if (n < maxCiRounds && !sameHead) return undefined;
  return { ...d, action: 'route-to-planner', note: `ci-rounds@${n + 1}` };
}

/** Actions that are not machine work on the PR, so the same-head guard never counts them. */
const GUARD_EXEMPT_ACTIONS = new Set([
  'none',
  'mark-landed',
  'route-to-planner',
  'report-only',
  'held',
  'ready-to-requeue',
  'wait-and-rerun',
]);

function isGreenCleanUnarmed(f: ReconcilePr): boolean {
  return allGreen(f.checks ?? []) && f.mergeStateStatus === 'CLEAN' && !f.autoMergeArmed;
}

/** Names of actions in the guard note: the PR-facing verb, not the table's internal one. */
const GUARD_LABELS: Record<string, string> = { 'land-prep': 'rebase' };

/**
 * Same-head loop guard (AISDLC-883). An action that was already taken on this head
 * and did not change it is not taken again: the PR goes to the planner with the
 * `(action, head)` pair and the count as the note. A new head SHA resets the guard.
 * Only a return to the action counts (the PR left it and came back on the same head);
 * the same facts seen twice in a row are the idempotent no-op above, not a repeat.
 */
function guardSameHead(
  d: Decision,
  f: ReconcilePr,
  record: LandingRecord | undefined,
  maxSameHeadActions: number,
): Decision {
  if (!record || !f.headSha || GUARD_EXEMPT_ACTIONS.has(d.action)) return d;
  if (record.action === d.action) return d;
  const prior = record.history.filter(
    (h) => h.action === d.action && h.headSha === f.headSha,
  ).length;
  if (prior < maxSameHeadActions) return d;
  const label = GUARD_LABELS[d.action] ?? d.action;
  return { ...d, action: 'route-to-planner', note: `${label}@${f.headSha} x${prior + 1}` };
}

/** What an action did. */
export interface ActionResult {
  ran: boolean;
  note?: string;
  /** The action's command exited non-zero; the next pass retries it. */
  failed?: boolean;
  /**
   * AISDLC-1449: the arm was refused because the PR changes an RFC with declared review
   * authorities (DEC-0440); the refusal text. Never retried: the PR goes to the planner.
   */
  hold?: string;
  /** AISDLC-1387: the routing note for `hold`; absent for a review-authority hold. */
  holdNote?: string;
}

/** Note on a PR routed to the planner by a review-authority hold (AISDLC-1449). */
export const AUTHORITY_HOLD_NOTE = 'review-authority hold: the operator merges by hand (DEC-0440)';

/** AISDLC-1387: note on a PR the merge gate refused on a trust fact; no arm until the PR changes. */
export const TRUST_REFUSAL_NOTE =
  'merge gate trust refusal: not armed again until the head or title changes';

/** The merge gate's refusal text in the CLI output, when it is a standing trust refusal. */
export function trustRefusalReason(stdout: string, stderr: string): string | undefined {
  const line = `${stdout}\n${stderr}`.split('\n').find((l) => isStandingTrustRefusal(l));
  if (line === undefined) return undefined;
  const marker = '| REFUSED | ';
  const at = line.indexOf(marker);
  return (at >= 0 ? line.slice(at + marker.length) : line).trim();
}

/** The merge gate's refusal text in the CLI output, when it is a review-authority hold. */
export function authorityHoldReason(stdout: string, stderr: string): string | undefined {
  const line = `${stdout}\n${stderr}`.split('\n').find((l) => isReviewAuthorityHold(l));
  if (line === undefined) return undefined;
  const marker = '| REFUSED | ';
  const at = line.indexOf(marker);
  return (at >= 0 ? line.slice(at + marker.length) : line).trim();
}

export interface ActionContext {
  pr: number;
  taskId: string;
  kind: Exclude<PrKind, 'release'>;
  action: string;
  state: PrState;
  headSha?: string;
  failingLine?: string;
  boardDir: string;
  /** AISDLC-1238: when the previous automatic CI round was ordered. */
  lastRoundAt?: string;
}

export type ActionExecutor = (ctx: ActionContext) => ActionResult;

/** The argv an action runs, or null when it is record-only or left to a session. Pure. */
export const RUN_ID_PLACEHOLDER = '{runId}';

export interface ActionCommand {
  file: string;
  args: string[];
  /** Stdout is the gate run id; it replaces `{runId}` in later commands. Empty means no run. */
  captureRunId?: boolean;
  /** AISDLC-1966: stdout is the newest gate run; a live or successful one ends the action. */
  onlyIfRerunNeeded?: boolean;
}

const COVERAGE_RE = /coverage/i;
const TEST_FAIL_RE = /\btests?\b.*\bfail|\bfail.*\btests?\b|\bnot ok\b/i;

/**
 * Note for a developer round when the failing line names a red that only new code fixes:
 * low patch coverage or a failing suite. Undefined for any other red.
 */
export function developerRoundNote(failingLine?: string): string | undefined {
  if (!failingLine) return undefined;
  if (COVERAGE_RE.test(failingLine)) {
    return `Add tests for the low-coverage file named in the failing line, then rerun coverage. Failing line: ${failingLine}`;
  }
  if (TEST_FAIL_RE.test(failingLine)) {
    return `Fix the failing test named in the failing line. Failing line: ${failingLine}`;
  }
  return undefined;
}

export function actionCommands(
  ctx: ActionContext,
  cliBin: string,
  /** AISDLC-1231: the written CI-round note; replaces the failing-line note. */
  noteFile?: string,
): ActionCommand[] | null {
  const dispatch = (...a: string[]) => ({
    file: 'node',
    args: [path.join(cliBin, 'cli-dispatch.mjs'), ...a, '--board-dir', ctx.boardDir],
  });
  // `reenter` classifies the PR itself and runs the machine action or writes the manifest.
  const reenter = () => dispatch('reenter', String(ctx.pr));
  switch (ctx.action) {
    case 'reenter': {
      // A red that only new code can fix needs the developer in the round (AISDLC-1093): an
      // unchanged patch id would otherwise resume as re-sign only.
      if (noteFile !== undefined) {
        return [dispatch('reenter', String(ctx.pr), '--developer-round', '--note-file', noteFile)];
      }
      const note = developerRoundNote(ctx.failingLine);
      if (note === undefined) return [reenter()];
      return [dispatch('reenter', String(ctx.pr), '--developer-round', '--note', note)];
    }
    case 'push-only-reenter':
      return [dispatch('reenter', String(ctx.pr), '--push-only')];
    case QUEUE_REENTRY_ACTION:
      // AISDLC-1454: an executor rebases in its own worktree and pushes under the lease control.
      return [dispatch('reenter', String(ctx.pr), '--executor-round')];
    case 'land-prep':
    case 'review-resume':
      return [reenter()];
    case 'rewrite-manifest':
      return [dispatch('write-manifest', '--task-id', ctx.taskId, '--from-pr', String(ctx.pr))];
    case 'flip-ready-takeover':
      // The flip is followed by the arm on the next pass (the PR is then ready, green and CLEAN).
      return [{ file: 'gh', args: ['pr', 'ready', String(ctx.pr)] }];
    case 'disarm-held':
      // AISDLC-1386: turns GitHub auto-merge off; never merges.
      return [{ file: 'gh', args: disableAutoMergeArgs(ctx.pr) }];
    case 'update-branch':
      return [{ file: 'gh', args: ['pr', 'update-branch', String(ctx.pr)] }];
    case 'rebase-in-place':
      return [
        {
          file: 'node',
          args: [path.join(cliBin, 'cli-file.mjs'), 'rebase', ctx.taskId || String(ctx.pr), '--pr'],
        },
      ];
    case 'arm': {
      // A task-kind PR with no task id has no sanctioned source kind: route it to the planner.
      if (
        ctx.kind !== 'decisions-sync' &&
        ctx.kind !== 'deps' &&
        ctx.kind !== 'envelope' &&
        ctx.kind !== 'docs' &&
        !ctx.taskId
      )
        return null;
      return [
        {
          file: 'node',
          args: [
            path.join(cliBin, 'cli-merge-if-eligible.mjs'),
            String(ctx.pr),
            '--source-kind',
            ctx.kind === 'decisions-sync'
              ? 'decisions-sync'
              : ctx.kind === 'deps'
                ? 'deps'
                : ctx.kind === 'envelope'
                  ? 'envelope'
                  : ctx.kind === 'docs'
                    ? 'docs'
                    : 'backlog',
            '--arm',
          ],
        },
      ];
    }
    case 'retrigger-once':
    case 'rerun-stale-verdict-check':
    case 'rerun-rate-limited':
    case 'rerun-dor':
      return ctx.headSha
        ? [
            // `gh run rerun` takes a run id, not a commit: look the gate run up first.
            {
              file: 'gh',
              args:
                ctx.action === 'retrigger-once'
                  ? gateRunStateArgs(ctx.headSha)
                  : gateRunListArgs(ctx.headSha),
              captureRunId: true,
              ...(ctx.action === 'retrigger-once' ? { onlyIfRerunNeeded: true } : {}),
            },
            { file: 'gh', args: ['run', 'rerun', RUN_ID_PLACEHOLDER, '--failed'] },
          ]
        : null;
    default:
      return null;
  }
}

/** First non-empty line; the CLI prints refusal reasons on stdout, so callers try both streams. */
function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l !== '') ?? ''
  );
}

/** Default executor: runs the argv the action names through the injected runner. */
export function commandExecutor(run: CommandRunner, cwd: string, cliBin: string): ActionExecutor {
  return (ctx) => {
    // AISDLC-1231: a red check on a task PR is a developer round carrying the failing log.
    let noteFile: string | undefined;
    if (
      ctx.action === 'reenter' &&
      ctx.state === 'real-failure' &&
      ctx.kind === 'task' &&
      ctx.headSha
    ) {
      try {
        const trusted = allowedAuthors(run, cwd);
        const note = buildCiRoundNote(run, cwd, {
          pr: ctx.pr,
          ...(trusted === undefined ? {} : { trustedLogins: trusted }),
          headSha: ctx.headSha,
          ...(ctx.failingLine === undefined ? {} : { failingLine: ctx.failingLine }),
          ...(ctx.lastRoundAt === undefined ? {} : { since: ctx.lastRoundAt }),
        });
        noteFile = writeCiRoundNote(ctx.boardDir, ctx.pr, ctx.headSha, note);
      } catch {
        noteFile = undefined; // falls back to the plain reenter
      }
    }
    const cmds = actionCommands(ctx, cliBin, noteFile);
    if (!cmds) {
      return ctx.action === 'arm'
        ? { ran: false, note: 'route to planner: no task id and not the decisions-sync branch' }
        : { ran: false, note: 'record-only or left to a session' };
    }
    let runId: string | undefined;
    for (const c of cmds) {
      const args = c.args.map((a) => (a === RUN_ID_PLACEHOLDER && runId ? runId : a));
      const r = run(c.file, args, { cwd });
      if (r.status === 0 && c.captureRunId) {
        if (c.onlyIfRerunNeeded) {
          const gate = parseGateRunState(r.stdout);
          if (gate && !gate.needsRerun) return { ran: false, note: 'gate run needs no rerun' };
          runId = gate?.id;
        } else {
          runId = parseGateRunId(r.stdout);
        }
        if (!runId) return { ran: false, note: 'no gate run for head' };
        continue;
      }
      if (r.status !== 0) {
        const hold = ctx.action === 'arm' ? authorityHoldReason(r.stdout, r.stderr) : undefined;
        if (hold !== undefined) return { ran: true, hold, note: hold };
        // AISDLC-1387: a trust refusal is the gate's answer for this head, not a failed arm.
        const refusal = ctx.action === 'arm' ? trustRefusalReason(r.stdout, r.stderr) : undefined;
        if (refusal !== undefined) {
          return { ran: true, hold: refusal, holdNote: TRUST_REFUSAL_NOTE, note: refusal };
        }
        return {
          ran: true,
          failed: true,
          note: `${c.file} failed: ${firstLine(r.stderr) || firstLine(r.stdout)}`.trim(),
        };
      }
    }
    if (ctx.action === 'rerun-stale-verdict-check' && ctx.headSha) {
      recordGuard(ctx.boardDir, ctx.pr, {
        action: 'rerun',
        headSha: ctx.headSha,
        at: clockNow().toISOString(),
      });
    }
    return { ran: true };
  };
}

/**
 * AISDLC-1595: milliseconds from the base branch moving under a PR to its conflict round starting,
 * or undefined when either time is missing or unreadable.
 */
export function conflictRoundDelayMs(
  baseMovedAt: string | undefined,
  startedAt: string,
): number | undefined {
  const moved = Date.parse(baseMovedAt ?? '');
  const started = Date.parse(startedAt);
  return Number.isFinite(moved) && Number.isFinite(started) && started >= moved
    ? started - moved
    : undefined;
}

/** AISDLC-883: one entry per re-entry on a head, in `landing/<pr>/reentered.json`. */
export interface GuardEntry {
  action: string;
  headSha: string;
  at: string;
  /** Hash of the order's note, for a developer-round entry. */
  noteHash?: string;
  /** The answered catalog record that released the guard. */
  decision?: string;
}

function guardFile(boardDir: string, pr: number): string {
  return path.join(landingDir(boardDir), String(pr), 'reentered.json');
}

export function readGuard(boardDir: string, pr: number): GuardEntry[] {
  try {
    const v = JSON.parse(readFileSync(guardFile(boardDir, pr), 'utf-8')) as unknown;
    return Array.isArray(v) ? (v as GuardEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordGuard(boardDir: string, pr: number, entry: GuardEntry): void {
  const file = guardFile(boardDir, pr);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify([...readGuard(boardDir, pr), entry], null, 2) + '\n', 'utf-8');
  renameSync(tmp, file);
}

export function landingDir(boardDir: string): string {
  return path.join(boardDir, 'landing');
}

export function landingPath(boardDir: string, pr: number): string {
  return path.join(landingDir(boardDir), `${pr}.json`);
}

export function readLanding(boardDir: string, pr: number): LandingRecord | undefined {
  try {
    return JSON.parse(readFileSync(landingPath(boardDir, pr), 'utf-8')) as LandingRecord;
  } catch {
    return undefined;
  }
}

/** All landing records on the board, by PR number. */
export function listLanding(boardDir: string): LandingRecord[] {
  const dir = landingDir(boardDir);
  if (!existsSync(dir)) return [];
  const out: LandingRecord[] = [];
  for (const f of readdirSync(dir).filter((n) => /^\d+\.json$/.test(n))) {
    const r = readLanding(boardDir, Number.parseInt(f, 10));
    if (r) out.push(r);
  }
  return out.sort((a, b) => a.pr - b.pr);
}

export function writeLanding(boardDir: string, r: LandingRecord): void {
  mkdirSync(landingDir(boardDir), { recursive: true });
  const target = landingPath(boardDir, r.pr);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(r, null, 2) + '\n', 'utf-8');
  renameSync(tmp, target);
}

export interface ReconcileReport {
  records: LandingRecord[];
  /** PRs whose facts changed this pass and whose action is not `none`. */
  acted: { pr: number; action: string; ran: boolean; note?: string }[];
  /** PRs reported and never acted on (the release-please PR). */
  reported: { pr: number; title?: string }[];
  /** `route-to-planner` reports withheld this pass because the same key was already sent. */
  suppressed: number;
  /**
   * AISDLC-1156: routings that sat unchanged past `stuckAfterMinutes` and re-escalated as a stall (once
   * per threshold window), not as a repeated message.
   */
  stalls: { pr: number; headSha?: string; note: string; ageMinutes: number }[];
  /** AISDLC-1202: failing checks not counted because the task has a live claim, with the reason. */
  skippedFailures: { pr: number; taskId: string; reason: string }[];
  /** AISDLC-929: `main: RED at <sha>`, `main: green` or `main: unknown`; undefined when not checked. */
  main?: string;
  /** Set once per red sha: the item the tick routes to the planner. */
  routed?: { action: 'route-to-planner'; text: string };
  /** AISDLC-1316: the line sent to the planner when the docs site pin turned `skipped` or `failed`. */
  docsBump?: string;
}

/** Dedupe ledger for planner reports, persisted on the board (AISDLC-924). */
interface PlannerRoutes {
  /** Keys `pr|headSha|reason` already sent to the planner. */
  sent: string[];
  /** Reports withheld since the last tick summary. */
  suppressed: number;
  /** AISDLC-1190: keys the planner was actually told about; absent on records written before. */
  delivered?: string[];
}

function routesPath(boardDir: string): string {
  return path.join(landingDir(boardDir), 'planner-routes.json');
}

function readRoutes(boardDir: string): PlannerRoutes {
  try {
    const r = JSON.parse(readFileSync(routesPath(boardDir), 'utf-8')) as Partial<PlannerRoutes>;
    return {
      sent: r.sent ?? [],
      suppressed: r.suppressed ?? 0,
      ...(r.delivered ? { delivered: r.delivered } : {}),
    };
  } catch {
    return { sent: [], suppressed: 0 };
  }
}

/** Count of routed planner reports not yet delivered to the planner (held for retry). */
export function heldPlannerRouteCount(boardDir: string): number {
  const r = readRoutes(boardDir);
  const delivered = new Set(r.delivered ?? []);
  return r.sent.filter((k) => !delivered.has(k)).length;
}

function writeRoutes(boardDir: string, r: PlannerRoutes): void {
  mkdirSync(landingDir(boardDir), { recursive: true });
  const target = routesPath(boardDir);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(r, null, 2) + '\n', 'utf-8');
  renameSync(tmp, target);
}

/**
 * True the first time a (PR, head sha, reason) key is seen; later calls count a suppression.
 * AISDLC-1190: with a notifier the key counts as seen only once the planner was told, so a failed
 * send is retried next pass and keys recorded before the notifier existed are reported once.
 */
export function firstRoute(
  boardDir: string,
  pr: number,
  headSha: string | undefined,
  reason: string,
  notify?: (text: string) => void,
) {
  const routes = readRoutes(boardDir);
  const key = `${pr}|${headSha ?? ''}|${reason}`;
  const seen = notify ? (routes.delivered ?? []) : routes.sent;
  if (seen.includes(key)) {
    writeRoutes(boardDir, { ...routes, suppressed: routes.suppressed + 1 });
    return false;
  }
  const sent = routes.sent.includes(key) ? routes.sent : [...routes.sent, key];
  if (!notify) {
    writeRoutes(boardDir, { ...routes, sent });
    return true;
  }
  try {
    notify(plannerRouteLine(pr, headSha, reason));
    writeRoutes(boardDir, { ...routes, sent, delivered: [...(routes.delivered ?? []), key] });
  } catch {
    /* undelivered: the next pass retries */
  }
  return true;
}

/** The line the planner receives for a routed PR. */
export function plannerRouteLine(pr: number, headSha: string | undefined, reason: string): string {
  const head = headSha ? ` (head ${headSha.slice(0, 8)})` : '';
  return `PR #${pr} needs the planner: ${reason}${head}. See cli-hierarchy status.`;
}

/** Health of main's latest completed monitor run. */
export interface MainHealth {
  status: 'red' | 'green' | 'unknown';
  sha?: string;
  runUrl?: string;
}

/** The monitor's conclusion for the main head, read through `gh`. Unreadable or no completed run is `unknown`. */
export function gatherMainHealth(run: CommandRunner, cwd: string): MainHealth {
  const head = cachedGh(
    run,
    `main-sha|${cwd}`,
    ['api', 'repos/{owner}/{repo}/commits/main', '--jq', '.sha'],
    { cwd, events: true },
    GH_READ_TTL_MS,
  );
  const sha = head.status === 0 ? head.stdout.trim() : '';
  if (!sha) return { status: 'unknown' };
  // Keyed by sha: a completed run for a sha does not change; a new sha is a new key.
  const listed = cachedGh(
    run,
    `main-health|${cwd}|${sha}`,
    [
      'run',
      'list',
      '--workflow',
      'main-health-monitor.yml',
      '--commit',
      sha,
      '--status',
      'completed',
      '--limit',
      '1',
      '--json',
      'conclusion,url',
    ],
    { cwd, events: true },
    GH_READ_TTL_MS,
  );
  const runs =
    listed.status === 0 ? parse<{ conclusion?: string; url?: string }[]>(listed.stdout) : undefined;
  const latest = Array.isArray(runs) ? runs[0] : undefined;
  if (!latest?.conclusion) return { status: 'unknown', sha };
  if (latest.conclusion === 'success') return { status: 'green', sha };
  if (latest.conclusion === 'failure')
    return { status: 'red', sha, ...(latest.url ? { runUrl: latest.url } : {}) };
  return { status: 'unknown', sha };
}

function mainHealthPath(boardDir: string): string {
  return path.join(boardDir, MAIN_HEALTH_FILENAME);
}

/** Report main's health; a red sha is routed to the planner once. */
export function reportMainHealth(
  boardDir: string,
  health: MainHealth,
  notify?: (text: string) => void,
): Pick<ReconcileReport, 'main' | 'routed'> {
  if (health.status === 'unknown') return { main: 'main: unknown' };
  // AISDLC-1750: the red intervals, so a late PR can name the ones it sat through.
  noteInterval(boardDir, MAIN_HEALTH_FILENAME, health.status === 'red', clockNow());
  if (health.status === 'green') return { main: 'main: green' };
  const short = (health.sha ?? '').slice(0, 8);
  const text = `main: RED at ${short}${health.runUrl ? ` ${health.runUrl}` : ''}`;
  let seen: string | undefined;
  try {
    seen = (JSON.parse(readFileSync(mainHealthPath(boardDir), 'utf-8')) as { redSha?: string })
      .redSha;
  } catch {
    seen = undefined;
  }
  if (seen === health.sha) return { main: text };
  if (notify) {
    // AISDLC-1190: the sha is recorded only after the planner was told; a failed send retries.
    try {
      notify(text);
    } catch {
      return { main: text, routed: { action: 'route-to-planner', text } };
    }
  }
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(
    mainHealthPath(boardDir),
    JSON.stringify({
      redSha: health.sha,
      intervals: readIntervals(boardDir, MAIN_HEALTH_FILENAME),
    }) + '\n',
    'utf-8',
  );
  return { main: text, routed: { action: 'route-to-planner', text } };
}

/** AISDLC-1316: outcome of the latest completed docs-source-bump run. */
export type DocsBumpState = 'ok' | 'skipped' | 'failed';

export interface DocsBump {
  /** `unknown` (no run, or `gh` failed) records nothing. */
  state: DocsBumpState | 'unknown';
  runUrl?: string;
}

const DOCS_BUMP_PR_STEP = 'Open or update the bump PR in the site repository';

/** `skipped` when a green run skipped the bump step (site repo not visible to the token). */
export function gatherDocsBump(run: CommandRunner, cwd: string): DocsBump {
  const listed = cachedGh(
    run,
    `docs-bump-list|${cwd}`,
    [
      'run',
      'list',
      '--workflow',
      'docs-source-bump.yml',
      '--status',
      'completed',
      '--limit',
      '1',
      '--json',
      'databaseId,conclusion,url',
    ],
    { cwd, events: true },
    GH_READ_TTL_MS,
  );
  if (listed.status !== 0) return { state: 'unknown' };
  const latest = parse<{ databaseId?: number; conclusion?: string; url?: string }[]>(
    listed.stdout,
  )?.[0];
  if (!latest?.conclusion) return { state: 'unknown' };
  const url = latest.url ? { runUrl: latest.url } : {};
  if (latest.conclusion === 'failure') return { state: 'failed', ...url };
  if (latest.conclusion !== 'success') return { state: 'unknown' };
  const viewed = cachedGh(
    run,
    `docs-bump-view|${cwd}|${latest.databaseId}`,
    ['run', 'view', String(latest.databaseId), '--json', 'jobs'],
    { cwd },
  );
  if (viewed.status !== 0) return { state: 'unknown' };
  const jobs = parse<{ jobs?: { steps?: { name?: string; conclusion?: string }[] }[] }>(
    viewed.stdout,
  )?.jobs;
  const skipped = (jobs ?? []).some((j) =>
    (j.steps ?? []).some((st) => st.name === DOCS_BUMP_PR_STEP && st.conclusion === 'skipped'),
  );
  return { state: skipped ? 'skipped' : 'ok', ...url };
}

function docsSitePinPath(boardDir: string): string {
  return path.join(boardDir, 'docs-site-pin.json');
}

/** The recorded state, or undefined when none was recorded. */
export function readDocsSitePin(
  boardDir: string,
): { state: DocsBumpState; runUrl?: string } | undefined {
  try {
    const rec = JSON.parse(readFileSync(docsSitePinPath(boardDir), 'utf-8')) as {
      state?: string;
      runUrl?: string;
    };
    if (rec.state === 'ok' || rec.state === 'skipped' || rec.state === 'failed')
      return { state: rec.state, ...(rec.runUrl ? { runUrl: rec.runUrl } : {}) };
  } catch {
    /* none recorded */
  }
  return undefined;
}

/**
 * Record the bump state; the planner gets one line only when the state changes to
 * `skipped` or `failed`. The state is recorded only after the planner was told.
 */
export function reportDocsBump(
  boardDir: string,
  bump: DocsBump,
  notify?: (text: string) => void,
): string | undefined {
  if (bump.state === 'unknown') return undefined;
  const prior = readDocsSitePin(boardDir)?.state;
  let text: string | undefined;
  if (prior !== bump.state && bump.state !== 'ok') {
    text = `docs site pin: ${bump.state}${bump.runUrl ? ` ${bump.runUrl}` : ''}. See cli-hierarchy status.`;
    if (notify) {
      try {
        notify(text);
      } catch {
        return text;
      }
    }
  }
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(
    docsSitePinPath(boardDir),
    JSON.stringify({ state: bump.state, ...(bump.runUrl ? { runUrl: bump.runUrl } : {}) }) + '\n',
    'utf-8',
  );
  return text;
}

/** One-line summary of the open landing records, for the tick's progress line. */
export function summariseLanding(boardDir: string): string {
  const open = listLanding(boardDir).filter((r) => !r.landed && !r.closedUnlanded);
  const line = open.map((r) => `#${r.pr} ${r.kind} ${r.state}`).join(', ');
  const limited = open.filter((r) => r.state === 'rate-limited');
  if (limited.length === 0) return line;
  const resets = limited
    .map((r) => r.rateLimitResetAt ?? '')
    .filter(Boolean)
    .sort();
  const reset = resets.length > 0 ? ` (reset ${resets[resets.length - 1]})` : '';
  return `${line}; rate-limited: ${limited.length}${reset}`;
}

/** Suppressed planner reports since the last call, as a summary suffix. Resets the count. */
export function takeSuppressedNote(boardDir: string): string {
  const routes = readRoutes(boardDir);
  if (routes.suppressed === 0) return '';
  writeRoutes(boardDir, { ...routes, suppressed: 0 });
  return `planner reports suppressed: ${routes.suppressed}`;
}

/** The installation limit resets hourly; wait this long from first sight before the rerun. */
export const RATE_LIMIT_WAIT_MS = 60 * 60 * 1000;

/** The quota resets on the hour: the next full hour after `now` (AISDLC-949). */
export function nextFullHour(now: Date): Date {
  return new Date((Math.floor(now.getTime() / RATE_LIMIT_WAIT_MS) + 1) * RATE_LIMIT_WAIT_MS);
}

/** AISDLC-1092: an open PR with no state change this long is re-evaluated. */
export const AGING_WINDOW_MS = 6 * 60 * 60 * 1000;
/** AISDLC-1092: attempts per head (first run plus aged re-runs) before the planner is told. */
export const MAX_AGED_ATTEMPTS = 3;
const AGING_EXEMPT_ACTIONS = new Set([
  'none',
  'mark-landed',
  'held',
  'ready-to-requeue',
  'wait-and-rerun',
  'superseded-close',
]);

/** AISDLC-1156 (DEC-0291): a routing with no state change this long re-escalates as a stall. */
export const DEFAULT_ROUTE_STUCK_MINUTES = 60;

/** When the record last acted or changed state: `lastActionAt`, else the last history entry. */
export function recordLastActionAt(r: LandingRecord): string | undefined {
  return r.lastActionAt ?? r.history[r.history.length - 1]?.ts;
}

export interface ReconcileOpts {
  boardDir: string;
  execute: ActionExecutor;
  now?: () => Date;
  /** AISDLC-929: main's health this pass, when the caller read it. */
  mainHealth?: MainHealth;
  /** `loopGuard.maxSameHeadActions` from `.ai-sdlc/pr-lifecycle.yaml`; default 1. */
  maxSameHeadActions?: number;
  /** `loopGuard.maxCiRounds` from `.ai-sdlc/pr-lifecycle.yaml`; default 3 (AISDLC-1231). */
  maxCiRounds?: number;
  /**
   * AISDLC-1011 (DEC-0266): asked for a PR that would otherwise go to the planner.
   * Returns the superseding PR number when it closed the PR, `not-superseded` when it read
   * everything and the PR stays, and undefined when a read, comment or close failed.
   * `not-superseded` is kept (AISDLC-1833): no new call until the head or main moves.
   */
  closeSuperseded?: (pr: number) => number | 'not-superseded' | undefined;
  /** AISDLC-1833: the commit of main this pass; undefined when unreadable, so nothing is kept. */
  mainSha?: () => string | undefined;
  /**
   * AISDLC-1679: read-only check of a routed open PR against main (`checkOnMain`). The result
   * replaces the record's `onMain`; undefined clears it.
   */
  checkOnMain?: (pr: number, headSha: string, prior?: OnMainCheck) => OnMainCheck | undefined;
  /** AISDLC-1534: PRs an open KPI episode moves to the front of this pass, oldest first. */
  repairFirst?: readonly number[];
  /** AISDLC-1156: minutes a `route-to-planner` may sit unchanged before it re-escalates as a stall; default 60. */
  stuckAfterMinutes?: number;
  /** AISDLC-1190: delivers a routed PR or a red main to the planner session; throws when it cannot. */
  notifyPlanner?: (text: string) => void;
  /** AISDLC-1316: latest docs-source-bump outcome. */
  docsBump?: DocsBump;
  /** AISDLC-1242: enqueues a landed filing's task from its brief; returns the planner line, or undefined when it left the task alone. */
  enqueueFiled?: (pr: number, headBranch: string | undefined) => string | undefined;
  /**
   * AISDLC-1428: task ids under `backlog/completed/` on `origin/main`, undefined when unreadable.
   * Read at most once a pass, only when a landed task PR would retire a verdict or manifest.
   */
  completedOnMain?: () => ReadonlyMap<string, string> | undefined;
  /**
   * AISDLC-1397: comments on each issue the landed task PR refers to (`Refs #N`) with the PR
   * number and merge sha. Returns the issues commented on, or undefined when the PR body could
   * not be read. Called once per landed task PR; it never closes an issue.
   */
  commentLandedIssues?: (
    pr: number,
    mergeSha: string | undefined,
    taskId: string | undefined,
  ) => number[] | undefined;
}

/**
 * AISDLC-1454: land-prep is exhausted on a conflicted task PR. When no live executor holds
 * the claim, queue ONE executor re-entry for the head (a resume, so it sorts at resume
 * priority); the planner decides a semantic conflict but never pushes the task branch.
 * Returns the record (with the mark) and the routing suffix, or no suffix when it left it.
 */
function conflictReentry(
  f: ReconcilePr,
  d: Decision,
  rec: LandingRecord,
  opts: ReconcileOpts,
  ts: string,
): { record: LandingRecord; suffix?: string } {
  if (d.kind !== 'task' || d.action !== 'land-prep' || d.state !== 'behind-or-dirty') {
    return { record: rec };
  }
  if (!f.taskId || (f.manifestState === 'inflight' && f.executorDead !== true)) {
    return { record: rec };
  }
  const headSha = f.headSha ?? '';
  if (rec.reentry && rec.reentry.headSha === headSha) {
    return { record: rec, suffix: reentryLine(rec.reentry, f.prNumber, f.taskId) };
  }
  let mark: ReentryMark;
  if (f.manifestState === 'queue') {
    mark = { headSha, at: ts, status: 'queued', note: 'a manifest was already queued' };
  } else {
    const r = opts.execute({
      pr: f.prNumber,
      taskId: f.taskId,
      kind: d.kind,
      action: QUEUE_REENTRY_ACTION,
      state: d.state,
      ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
      boardDir: opts.boardDir,
    });
    mark =
      r.ran && !r.failed
        ? { headSha, at: ts, status: 'queued' }
        : { headSha, at: ts, status: 'failed', ...(r.note ? { note: r.note } : {}) };
  }
  const record: LandingRecord = { ...rec, reentry: mark };
  writeLanding(opts.boardDir, record);
  return { record, suffix: reentryLine(mark, f.prNumber, f.taskId) };
}

function supersededCheckFile(boardDir: string, pr: number): string {
  return path.join(landingDir(boardDir), String(pr), 'superseded-check.json');
}

/**
 * AISDLC-1833: ask `close` once per head and main. A kept `not-superseded` answers without a
 * call; it has its own file, so rebuilding the landing record never drops it.
 */
function supersededBy(
  f: ReconcilePr,
  close: NonNullable<ReconcileOpts['closeSuperseded']>,
  opts: ReconcileOpts,
): number | undefined {
  const mainSha = f.headSha === undefined ? undefined : opts.mainSha?.();
  const key = mainSha === undefined ? undefined : JSON.stringify({ headSha: f.headSha, mainSha });
  const file = supersededCheckFile(opts.boardDir, f.prNumber);
  if (key !== undefined && existsSync(file) && readFileSync(file, 'utf-8') === key) {
    return undefined;
  }
  const answer = close(f.prNumber);
  if (answer !== 'not-superseded') return answer;
  if (key !== undefined) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, key, 'utf-8');
  }
  return undefined;
}

/** Reconcile a set of PR facts: update the records and run the actions. Idempotent. */
export function reconcile(facts: readonly ReconcilePr[], opts: ReconcileOpts): ReconcileReport {
  const now = opts.now ?? clockNow;
  const report: ReconcileReport = {
    records: [],
    acted: [],
    reported: [],
    suppressed: 0,
    stalls: [],
    skippedFailures: [],
  };
  const stuckMs = (opts.stuckAfterMinutes ?? DEFAULT_ROUTE_STUCK_MINUTES) * 60_000;
  if (opts.mainHealth)
    Object.assign(report, reportMainHealth(opts.boardDir, opts.mainHealth, opts.notifyPlanner));
  if (opts.docsBump) {
    const line = reportDocsBump(opts.boardDir, opts.docsBump, opts.notifyPlanner);
    if (line) report.docsBump = line;
  }
  const routeOnce = (pr: number, headSha: string | undefined, reason: string): boolean => {
    const first = firstRoute(opts.boardDir, pr, headSha, reason, opts.notifyPlanner);
    if (!first) report.suppressed++;
    return first;
  };
  let completedRead: { map: ReadonlyMap<string, string> | undefined } | undefined;
  const completedOnMain = (): ReadonlyMap<string, string> | undefined => {
    completedRead ??= { map: opts.completedOnMain?.() };
    return completedRead.map;
  };
  for (const f of orderRepairFirst(facts, opts.repairFirst)) {
    const existing = readLanding(opts.boardDir, f.prNumber);
    const ruled = rulingFacts(opts.boardDir, f, facts);
    let d = decide(f, existing, ruled, opts.maxSameHeadActions, opts.maxCiRounds);
    // AISDLC-1449: a head the merge gate held for review authorities is never armed again; the
    // arm (or the same-head guard's `arm@<head>` routing of it) keeps the one hold routing.
    const hold = existing?.authorityHold;
    const wouldArm =
      d.action === 'arm' || (d.action === 'route-to-planner' && d.note?.startsWith('arm@'));
    if (
      wouldArm &&
      hold !== undefined &&
      hold.headSha === f.headSha &&
      (hold.title === undefined || hold.title === f.title)
    ) {
      const note = hold.note ?? AUTHORITY_HOLD_NOTE;
      d = { ...d, action: 'route-to-planner', failingLine: hold.reason, note };
    }
    if (d.note === LIVE_CLAIM_NOTE) {
      report.skippedFailures.push({ pr: f.prNumber, taskId: f.taskId, reason: d.note });
      console.error(`[reconcile] PR #${f.prNumber} ${f.taskId}: ${d.note}`);
    }
    if (d.action === 'route-to-planner' && opts.closeSuperseded && f.merged !== true) {
      const by = supersededBy(f, opts.closeSuperseded, opts);
      if (by !== undefined) {
        d = { ...d, action: 'superseded-close', note: `superseded by #${by}` };
        const ts0 = now().toISOString();
        const closedRecord: LandingRecord = {
          pr: f.prNumber,
          kind: d.kind === 'release' ? 'docs' : d.kind,
          ...(f.taskId ? { taskId: f.taskId } : {}),
          owner: 'machine',
          state: d.state,
          action: d.action,
          ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
          note: d.note ?? '',
          closedUnlanded: ts0,
          history: [
            ...(existing?.history ?? []),
            {
              ts: ts0,
              state: d.state,
              action: d.action,
              ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
            },
          ],
        };
        writeLanding(opts.boardDir, closedRecord);
        report.records.push(closedRecord);
        report.acted.push({ pr: f.prNumber, action: d.action, ran: true, note: d.note ?? '' });
        continue;
      }
    }
    // The hold is lifted: drop the ruling so it is not carried past the task it waited on.
    if (d.action === 'ready-to-requeue') {
      try {
        clearRuling(opts.boardDir, f.taskId);
      } catch {
        /* the task went inflight meanwhile; the ruling is dropped when it next finishes */
      }
    }
    if (d.kind === 'release') {
      report.reported.push({
        pr: f.prNumber,
        ...(f.title === undefined ? {} : { title: f.title }),
      });
      continue;
    }
    const ts = now().toISOString();
    const delivered = f.merged === true || f.draft === false;
    const machineOwned =
      d.kind === 'docs' ||
      d.kind === 'decisions-sync' ||
      d.kind === 'deps' ||
      d.kind === 'envelope' ||
      delivered ||
      existing?.owner === 'machine' ||
      (f.executorDead === true && d.action !== 'none');
    const owner =
      f.unownedReason !== undefined && !f.merged
        ? 'unowned'
        : machineOwned
          ? 'machine'
          : `executor:${f.executor ?? 'unknown'}`;
    const unchanged =
      existing !== undefined &&
      existing.state === d.state &&
      existing.action === d.action &&
      existing.ruling === d.ruling &&
      existing.headSha === f.headSha &&
      existing.owner === owner;
    if (unchanged && existing.actionFailed === true && d.action !== 'none') {
      // AISDLC-1125: a failed action is retried once on an unchanged head; a second failure routes
      // to the planner once and the head is terminal (a changed head writes a fresh record).
      const failures = existing.failedAttempts ?? 1;
      const routeFailed = (n: number, suffix?: string): void => {
        const tail = suffix ? `; ${suffix}` : '';
        if (routeOnce(f.prNumber, f.headSha, `${d.action} failed x${n}${tail}`)) {
          report.acted.push({
            pr: f.prNumber,
            action: 'route-to-planner',
            ran: false,
            note: `${d.action}@${f.headSha ?? ''} failed x${n}, no more retries${tail}`,
          });
        }
      };
      const lastAt = Date.parse(recordLastActionAt(existing) ?? '');
      const agedOut =
        (existing.agedAttempts ?? 1) >= MAX_AGED_ATTEMPTS &&
        !AGING_EXEMPT_ACTIONS.has(d.action) &&
        Number.isFinite(lastAt) &&
        now().getTime() - lastAt >= AGING_WINDOW_MS;
      if (failures >= 2 || agedOut) {
        const q = conflictReentry(f, d, existing, opts, ts);
        routeFailed(Math.max(failures, 2), q.suffix);
        report.records.push(q.record);
        continue;
      }
      const retry = opts.execute({
        pr: f.prNumber,
        taskId: f.taskId,
        kind: d.kind,
        action: d.action,
        state: d.state,
        ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
        ...(d.failingLine === undefined ? {} : { failingLine: d.failingLine }),
        boardDir: opts.boardDir,
      });
      const { actionFailed: _drop, failedAttempts: _n, ...rest } = existing;
      let updated: LandingRecord = retry.failed
        ? { ...rest, actionFailed: true, failedAttempts: failures + 1, lastActionAt: ts }
        : rest;
      writeLanding(opts.boardDir, updated);
      report.acted.push({
        pr: f.prNumber,
        action: d.action,
        ran: retry.ran,
        ...(retry.note ? { note: retry.note } : {}),
      });
      if (retry.failed) {
        const q = conflictReentry(f, d, updated, opts, ts);
        updated = q.record;
        routeFailed(failures + 1, q.suffix);
      }
      report.records.push(updated);
      continue;
    }
    if (unchanged && d.action === 'wait-and-rerun') {
      // One rerun per head sha, after the recorded reset time.
      const due =
        existing.rateLimitResetAt !== undefined &&
        Date.parse(existing.rateLimitResetAt) <= now().getTime();
      if (due && f.headSha !== undefined && existing.rerunHeadSha !== f.headSha) {
        const r = opts.execute({
          pr: f.prNumber,
          taskId: f.taskId,
          kind: d.kind,
          action: 'rerun-rate-limited',
          state: d.state,
          headSha: f.headSha,
          boardDir: opts.boardDir,
        });
        const updated: LandingRecord = {
          ...existing,
          rerunHeadSha: f.headSha,
          ...(r.failed ? { actionFailed: true, failedAttempts: 1 } : {}),
        };
        writeLanding(opts.boardDir, updated);
        report.records.push(updated);
        report.acted.push({
          pr: f.prNumber,
          action: 'rerun-rate-limited',
          ran: r.ran,
          ...(r.note ? { note: r.note } : {}),
        });
        continue;
      }
      report.records.push(existing);
      continue;
    }
    if (
      unchanged &&
      d.action === 'route-to-planner' &&
      !existing.landed &&
      !existing.closedUnlanded
    ) {
      // AISDLC-1156 (DEC-0291, RFC-0051 section 8 amendment): route-to-planner is not a terminal state.
      // The first sighting is the one message (a routing record is written on every first route, the
      // #2282 case); a routing unchanged for stuckAfterMinutes re-escalates once per window as a stall.
      // Incidents: #2246 (AISDLC-1136), #2282 (AISDLC-1153).
      if (routeOnce(f.prNumber, f.headSha, d.failingLine ?? d.state)) {
        report.acted.push({ pr: f.prNumber, action: d.action, ran: false });
        report.records.push(existing);
        continue;
      }
      const last = Date.parse(recordLastActionAt(existing) ?? '');
      if (Number.isFinite(last) && now().getTime() - last >= stuckMs) {
        const updated: LandingRecord = {
          ...existing,
          lastActionAt: ts,
          stalledRoutes: (existing.stalledRoutes ?? 0) + 1,
        };
        writeLanding(opts.boardDir, updated);
        report.records.push(updated);
        const ageMinutes = Math.floor((now().getTime() - last) / 60_000);
        const note = d.note ?? d.failingLine ?? d.state;
        report.stalls.push({
          pr: f.prNumber,
          ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
          note,
          ageMinutes,
        });
        // The dispatch module forwards `route-to-planner` entries of `acted`: one line per window.
        report.acted.push({
          pr: f.prNumber,
          action: 'route-to-planner',
          ran: false,
          note: `stalled ${ageMinutes} min: ${note}`,
        });
        continue;
      }
      report.records.push(existing);
      continue;
    }
    if (
      unchanged &&
      !AGING_EXEMPT_ACTIONS.has(d.action) &&
      !existing.landed &&
      !existing.closedUnlanded &&
      existing.actionFailed !== true
    ) {
      const last = Date.parse(recordLastActionAt(existing) ?? '');
      if (Number.isFinite(last) && now().getTime() - last >= AGING_WINDOW_MS) {
        const attempts = existing.agedAttempts ?? 1;
        if (attempts >= MAX_AGED_ATTEMPTS) {
          if (routeOnce(f.prNumber, f.headSha, `aged ${d.action} x${attempts}`)) {
            report.acted.push({
              pr: f.prNumber,
              action: 'route-to-planner',
              ran: false,
              note: `${d.action}@${f.headSha ?? ''} x${attempts} aged, no more retries`,
            });
          }
          report.records.push(existing);
          continue;
        }
        const aged = opts.execute({
          pr: f.prNumber,
          taskId: f.taskId,
          kind: d.kind,
          action: d.action,
          state: d.state,
          ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
          ...(d.failingLine === undefined ? {} : { failingLine: d.failingLine }),
          boardDir: opts.boardDir,
        });
        const updated: LandingRecord = {
          ...existing,
          lastActionAt: ts,
          agedAttempts: attempts + 1,
          ...(aged.failed ? { actionFailed: true, failedAttempts: 1 } : {}),
        };
        writeLanding(opts.boardDir, updated);
        report.records.push(updated);
        report.acted.push({
          pr: f.prNumber,
          action: d.action,
          ran: aged.ran,
          ...(aged.note ? { note: aged.note } : {}),
        });
        continue;
      }
    }
    if (unchanged) {
      if (
        d.action === 'route-to-planner' &&
        routeOnce(f.prNumber, f.headSha, d.failingLine ?? d.state)
      ) {
        report.acted.push({ pr: f.prNumber, action: d.action, ran: false });
      }
      report.records.push(existing);
      continue;
    }
    const entry: LandingEntry = {
      ts,
      state: d.state,
      action: d.action,
      ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
    };
    const deliveredAt =
      existing?.delivered ??
      (delivered ||
      d.kind === 'docs' ||
      d.kind === 'decisions-sync' ||
      d.kind === 'deps' ||
      d.kind === 'envelope'
        ? ts
        : undefined);
    const landedAt = existing?.landed ?? (d.state === 'merged' ? ts : undefined);
    const landedSha = existing?.landedSha ?? (d.state === 'merged' ? f.mergeSha : undefined);
    // AISDLC-1428: a fact with no head branch (a PR that merged between ticks) keeps the kind
    // and branch the record already had, so a filing PR never turns into a task landing.
    const headBranch = f.headBranch || existing?.headBranch;
    const kind = !f.headBranch && existing?.kind ? existing.kind : d.kind;
    const record: LandingRecord = {
      pr: f.prNumber,
      kind,
      ...(headBranch ? { headBranch } : {}),
      ...(f.taskId ? { taskId: f.taskId } : {}),
      owner,
      state: d.state,
      action: d.action,
      ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
      ...(d.failingLine === undefined ? {} : { failingLine: d.failingLine }),
      ...(d.state === 'rate-limited'
        ? {
            rateLimitResetAt: nextFullHour(now()).toISOString(),
          }
        : {}),
      ...(d.ruling === undefined ? {} : { ruling: d.ruling }),
      ...(d.note === undefined ? {} : { note: d.note }),
      lastActionAt: ts,
      ...(deliveredAt === undefined ? {} : { delivered: deliveredAt }),
      ...(landedAt === undefined ? {} : { landed: landedAt }),
      ...(landedSha === undefined ? {} : { landedSha }),
      // AISDLC-1397: a rebuilt record keeps its issue comments, so a landing never comments twice.
      ...(existing?.issueComments === undefined ? {} : { issueComments: existing.issueComments }),
      // AISDLC-1529: a rebuilt record keeps the hold date set by `pr-hold --until`.
      ...(existing?.holdUntil === undefined ? {} : { holdUntil: existing.holdUntil }),
      // AISDLC-1679: kept so that an unchanged head and main are not read again.
      ...(existing?.onMain === undefined ? {} : { onMain: existing.onMain }),
      ...(f.held === true && !f.draft && f.mergeStateStatus === 'CLEAN' && greenChecks(f.checks)
        ? { heldReady: true }
        : {}),
      history: [...(existing?.history ?? []), entry],
    };
    let result: ActionResult = { ran: false };
    if (d.action === QUEUE_REENTRY_ACTION && d.state === 'behind-or-dirty') {
      const delay = conflictRoundDelayMs(f.baseMovedAt, ts);
      console.error(
        `[reconcile] PR #${f.prNumber} ${f.taskId ?? ''}: conflict round started` +
          (delay === undefined ? '' : `, ${Math.round(delay / 1000)}s after the base moved`),
      );
    }
    if (!['none', 'mark-landed', 'held', 'ready-to-requeue', 'wait-and-rerun'].includes(d.action)) {
      result = opts.execute({
        pr: f.prNumber,
        taskId: f.taskId,
        kind: d.kind,
        action: d.action,
        state: d.state,
        ...(f.headSha === undefined ? {} : { headSha: f.headSha }),
        ...(d.failingLine === undefined ? {} : { failingLine: d.failingLine }),
        boardDir: opts.boardDir,
        ...lastRoundAtOf(existing),
      });
    }
    if (result.failed) {
      record.actionFailed = true;
      record.failedAttempts = 1;
    }
    if (result.hold !== undefined) {
      // AISDLC-1449: the refusal reaches the planner now, once, as the routing reason.
      const note = result.holdNote ?? AUTHORITY_HOLD_NOTE;
      d = { ...d, action: 'route-to-planner', failingLine: result.hold, note };
      record.action = d.action;
      record.failingLine = result.hold;
      record.note = note;
      // AISDLC-1387: a refused arm is not an arm on this head; the same-head guard must not
      // count it once a new title lifts the trust hold.
      if (result.holdNote !== undefined) entry.action = d.action;
      if (f.headSha !== undefined) {
        record.authorityHold = {
          headSha: f.headSha,
          reason: result.hold,
          // AISDLC-1387: a trust refusal also lifts when the title changes (a task id added).
          ...(result.holdNote === undefined
            ? {}
            : { note: result.holdNote, ...(f.title === undefined ? {} : { title: f.title }) }),
        };
      }
    }
    if (
      d.state === 'merged' &&
      kind === 'task' &&
      existing?.issueComments === undefined &&
      opts.commentLandedIssues
    ) {
      try {
        const commented = opts.commentLandedIssues(f.prNumber, landedSha, f.taskId);
        if (commented !== undefined) record.issueComments = commented;
      } catch {
        /* a comment is a courtesy to the reporter; it never stops the pass */
      }
    }
    writeLanding(opts.boardDir, record);
    report.records.push(record);
    // AISDLC-1242: a filing that just landed enqueues its task from the brief and tells the planner once.
    if (d.state === 'merged' && existing?.landed === undefined && opts.enqueueFiled) {
      const line = opts.enqueueFiled(f.prNumber, f.headBranch);
      if (line !== undefined) {
        report.acted.push({ pr: f.prNumber, action: 'auto-enqueue', ran: true, note: line });
        try {
          opts.notifyPlanner?.(line);
        } catch {
          /* the task is on the board; the planner sees it in status */
        }
      }
    }
    // Landing retires the task's failed verdict (AISDLC-1158).
    if (d.state === 'merged' && f.taskId && landedAt !== undefined) {
      const sha = landedSha ?? f.headSha;
      try {
        const completed = kind === 'task' ? completedOnMain() : undefined;
        const retireInput = {
          taskId: f.taskId,
          landedAt,
          ...(sha === undefined ? {} : { landedSha: sha }),
          prNumber: f.prNumber,
          kind,
          ...(headBranch ? { headBranch } : {}),
          ...(completed === undefined ? {} : { completedOnMain: completed }),
        };
        retireFailedVerdict(opts.boardDir, retireInput);
        // AISDLC-1204: a landed task parked in blocked/ is done, not requeueable.
        retireBlockedManifest(opts.boardDir, retireInput);
      } catch {
        /* the sweep (cli-dispatch retire-landed) retries it */
      }
    }
    // A merged PR completes an iterate-needed task and frees its slot (AISDLC-1030).
    if (
      d.state === 'merged' &&
      f.taskId &&
      completeLandedIterateNeeded(opts.boardDir, f.taskId, f.prNumber, now)
    ) {
      report.acted.push({
        pr: f.prNumber,
        action: 'auto-complete',
        ran: true,
        note: `${f.taskId} completed as success: PR merged while iterate-needed`,
      });
    }
    const withheld =
      d.action === 'route-to-planner' &&
      !routeOnce(f.prNumber, f.headSha, d.failingLine ?? d.state);
    if (d.action !== 'none' && !withheld) {
      report.acted.push({
        pr: f.prNumber,
        action: d.action,
        ran: result.ran,
        ...(d.ruling === undefined ? {} : { note: `held: ${d.ruling}` }),
        ...(result.note || d.note ? { note: d.note ?? result.note } : {}),
      });
    }
  }
  if (opts.checkOnMain) recordOnMain(facts, opts.boardDir, opts.checkOnMain, report);
  return report;
}

/** AISDLC-1679: note on each routed open PR's record whether main already holds its change. */
function recordOnMain(
  facts: readonly ReconcilePr[],
  boardDir: string,
  check: NonNullable<ReconcileOpts['checkOnMain']>,
  report: ReconcileReport,
): void {
  for (const f of facts) {
    if (f.merged === true || f.headSha === undefined) continue;
    const r = readLanding(boardDir, f.prNumber);
    if (r?.action !== 'route-to-planner' || r.landed || r.closedUnlanded) continue;
    const onMain = check(f.prNumber, f.headSha, r.onMain);
    if (onMain === r.onMain) continue;
    const { onMain: _old, ...rest } = r;
    const updated: LandingRecord = onMain === undefined ? rest : { ...rest, onMain };
    writeLanding(boardDir, updated);
    report.records = report.records.map((x) => (x.pr === updated.pr ? updated : x));
  }
}

/** The ruling on the PR's task, and whether the task it waits on has merged. */
function rulingFacts(
  boardDir: string,
  f: ReconcilePr,
  all: readonly ReconcilePr[],
): RulingFacts | undefined {
  if (!f.taskId) return undefined;
  const ruling = readRuling(boardDir, f.taskId);
  if (!ruling) return undefined;
  const until = ruling.until;
  const untilMerged =
    until !== undefined &&
    (all.some((o) => o.taskId === until && o.merged === true) ||
      listLanding(boardDir).some((r) => r.taskId === until && r.landed !== undefined));
  return { ruling, untilMerged };
}

// ---------------------------------------------------------------------------
// Gathering facts through `gh`
// ---------------------------------------------------------------------------

interface ListedPr {
  number: number;
  title?: string;
  headRefName?: string;
  headRefOid?: string;
  isDraft?: boolean;
  mergeStateStatus?: string;
  autoMergeRequest?: unknown;
  files?: { path: string }[];
  isCrossRepository?: boolean;
  baseRefName?: string;
  author?: { login?: string };
  labels?: { name?: string }[];
}

/** PR number in a `.../pull/<n>` URL. */
function prNumberFromUrl(url?: string | null): number | undefined {
  const m = /\/pull\/(\d+)/.exec(url ?? '');
  return m ? Number(m[1]) : undefined;
}

/**
 * Authors whose PRs the reconciler may act on: `AI_SDLC_RECONCILE_AUTHORS` (comma
 * separated) when set, else the authenticated `gh` user. Undefined when neither is known.
 */
export function allowedAuthors(
  run: CommandRunner,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Set<string> | undefined {
  const fromEnv = (env['AI_SDLC_RECONCILE_AUTHORS'] ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (fromEnv.length > 0) return new Set(fromEnv);
  const me = cachedGh(run, `login|${cwd}`, ['api', 'user', '--jq', '.login'], { cwd }, 60 * 60_000);
  const login = me.status === 0 ? me.stdout.trim().toLowerCase() : '';
  return login ? new Set([login]) : undefined;
}

/**
 * True when the task's own board record names this PR: a verdict or resume
 * feedback carrying the PR number, or an inflight manifest whose branch is the PR head. A PR
 * that merely names a task id in its branch or title is not enough.
 */
export function prBelongsToTask(
  boardDir: string,
  taskId: string,
  prNumber: number,
  headBranch: string | undefined,
  verdicts: readonly { taskId: string; prNumber?: number; prUrl?: string | null }[],
): boolean {
  const id = taskId.toLowerCase();
  for (const v of verdicts) {
    if (v.taskId.toLowerCase() !== id) continue;
    if (v.prNumber === prNumber || prNumberFromUrl(v.prUrl) === prNumber) return true;
  }
  const manifest = readInflightManifest(boardDir, taskId);
  if (manifest?.resume?.prNumber === prNumber) return true;
  const branch = manifest?.branch;
  if (branch !== undefined && headBranch !== undefined && branch === headBranch) return true;
  // A queued manifest holding the short form of the head (`<branch>-<slug>`) still owns the PR.
  const queued = readQueuedManifest(boardDir, taskId);
  if (queued?.resume?.prNumber === prNumber) return true;
  if (
    queued?.branch !== undefined &&
    headBranch !== undefined &&
    headBranch.startsWith(`${queued.branch}-`)
  ) {
    return true;
  }
  // Reenter moves the verdict to history; the landing record keeps the tie (AISDLC-1094).
  return readLanding(boardDir, prNumber)?.taskId?.toLowerCase() === id;
}

interface RollupItem {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string;
  state?: string;
  description?: string;
  title?: string;
  detailsUrl?: string;
  startedAt?: string;
  completedAt?: string;
  workflowName?: string;
}

function parse<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

const DEPS_LOGINS = ['dependabot[bot]', 'app/dependabot', 'dependabot'];
const DOCS_FILE_RE = /^(backlog|docs|spec)\/|^\.ai-sdlc\/_decisions\/|\.md$/;

/** Normalise one check from the rollup. */
export function normaliseCheck(c: RollupItem): PrCheck {
  const raw = (c.conclusion || c.state || '').toUpperCase();
  const finished = c.status === undefined || c.status.toUpperCase() === 'COMPLETED';
  let conclusion: PrCheck['conclusion'] = 'pending';
  if (finished) {
    if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(raw)) conclusion = 'success';
    else if (raw === 'CANCELLED') conclusion = 'cancelled';
    else if (['STARTUP_FAILURE', 'TIMED_OUT', 'STALE'].includes(raw)) conclusion = 'infra';
    else if (['FAILURE', 'ERROR', 'ACTION_REQUIRED'].includes(raw)) conclusion = 'failure';
  }
  const summary = c.description ?? c.title;
  const t0 = Date.parse(c.startedAt ?? '');
  const t1 = Date.parse(c.completedAt ?? '');
  const runId = /\/actions\/runs\/(\d+)/.exec(c.detailsUrl ?? '')?.[1];
  return {
    name: c.name ?? c.context ?? '',
    conclusion,
    ...(Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0
      ? { durationSec: Math.round((t1 - t0) / 1000) }
      : {}),
    ...(raw === 'SKIPPED' ? { skipped: true } : {}),
    ...(summary ? { summary } : {}),
    ...(c.detailsUrl ? { detailsUrl: c.detailsUrl } : {}),
    ...(Number.isFinite(t1) ? { completedAt: new Date(t1).toISOString() } : {}),
    ...(runId ? { runId: Number(runId) } : {}),
    ...(c.workflowName ? { workflowName: c.workflowName } : {}),
  };
}

const VERDICT_CHECK_NAME = 'Review verdict (code PRs)';

/** Red checks that a missing verdict record alone produces: the job, the rollup, the status. */
const VERDICT_ONLY_CHECKS = [VERDICT_CHECK_NAME, 'ai-sdlc/pr-ready', 'ai-sdlc/attestation'];

/** `gh pr list` returns at most this many files per PR; a full page may be cut short. */
const PR_FILES_PAGE = 100;

/**
 * AISDLC-1232 / AISDLC-1832: the `verdict-check` job is red, nothing else failed, and the head's
 * verdict record is valid now, so a rerun of the job is enough. The record's commit date says
 * nothing about when the ref arrived, so it is not read. Fail-closed on any lookup error.
 */
function verdictValidDespiteRedCheck(
  run: CommandRunner,
  cwd: string,
  pr: {
    number: number;
    headSha: string;
    baseRef: string;
    files: readonly string[];
  },
  checks: readonly PrCheck[],
): boolean {
  const red = dropSupersededCancelled(checks).filter((c) => c.conclusion === 'failure');
  if (!red.some((c) => c.name === VERDICT_CHECK_NAME)) return false;
  if (red.some((c) => !VERDICT_ONLY_CHECKS.includes(c.name))) return false;
  // AISDLC-1440: a missing ref (404) is cached briefly, so one sha is not asked about every tick.
  const ref = cachedGh(
    run,
    `verdict-ref|${cwd}|${pr.headSha}`,
    ['api', `repos/{owner}/{repo}/git/ref/ai-sdlc/verdicts/${pr.headSha}`, '--jq', '.object.sha'],
    { cwd },
    GH_READ_TTL_MS,
  );
  const sha = ref.status === 0 ? ref.stdout.trim() : '';
  if (!sha) return false;
  // A commit's files never change.
  const read = (file: string): string | undefined => {
    const r = cachedGh(
      run,
      `verdict-file|${cwd}|${sha}|${file}`,
      [
        'api',
        '-H',
        'Accept: application/vnd.github.raw+json',
        `repos/{owner}/{repo}/contents/${file}?ref=${sha}`,
      ],
      { cwd },
    );
    return r.status === 0 ? r.stdout : undefined;
  };
  const text = read(RECORD_FILE);
  const leaves = read(LEAVES_FILE);
  if (text === undefined || leaves === undefined) return false;
  const record = VerdictRecordSchema.safeParse(parse<unknown>(text));
  if (!record.success) return false;
  const config = run('git', ['show', `origin/${pr.baseRef}:.ai-sdlc/review-config.yaml`], { cwd });
  // AISDLC-1933.1: a rerun cannot turn a record below the base policy's tier green.
  let requiredTier;
  try {
    requiredTier = loadIndependencePolicyAtSync((args) => {
      const r = run('git', args, { cwd });
      return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
    }, `origin/${pr.baseRef}`).requiredTier;
  } catch {
    return false;
  }
  return judgeVerdictRecord(record.data, leaves, {
    requiredTier,
    headSha: pr.headSha,
    pullRequest: pr.number,
    changedPaths: pr.files.length > 0 && pr.files.length < PR_FILES_PAGE ? pr.files : null,
    securityAlways: securityAlwaysFrom({
      code: config.status ?? 1,
      stdout: config.stdout,
      stderr: config.stderr,
    }),
  }).ok;
}

/** AISDLC-953: first annotation message of a failed job, when the rollup gave no summary. */
function fillSummaryFromAnnotations(run: CommandRunner, cwd: string, checks: PrCheck[]): void {
  for (const c of checks) {
    if (c.conclusion !== 'failure' || c.summary || c.name === 'ai-sdlc/pr-ready') continue;
    const jid = /\/job\/(\d+)/.exec(c.detailsUrl ?? '')?.[1];
    if (!jid) continue;
    const r = cachedGh(
      run,
      `annotations|${cwd}|${jid}`,
      ['api', `repos/{owner}/{repo}/check-runs/${jid}/annotations`, '--jq', '.[].message'],
      { cwd },
    );
    const msg = r.status === 0 ? r.stdout.split('\n').find((l) => l.trim()) : undefined;
    if (msg) c.summary = msg.trim().slice(0, 300);
  }
}

/** Green over the rows that count: those of a replaced run are dropped (AISDLC-1968). */
function allGreen(checks: readonly PrCheck[]): boolean {
  const live = dropSupersededCancelled(checks);
  return live.length > 0 && live.every((c) => c.conclusion === 'success');
}

/** AISDLC-1385: {@link draftHoldQuery} run with the reconciler's sync runner. */
export function convertedToDraftOf(
  run: CommandRunner,
  cwd: string,
  pr: number,
): string | undefined | null {
  const query = draftHoldQuery(pr);
  const r = run('gh', query.args, { cwd });
  return query.read(r.status, r.stdout);
}

/** A CodeQL check run: the code scanning result, or an `Analyze (<language>)` job. */
const CODEQL_CHECK_RE = /^(codeql|analyze\b)/i;

/**
 * AISDLC-1937: the preconditions of the ready flip that `flipReady` also applies, read for a
 * draft about to be taken over. A repo whose pull requests start no CodeQL run has none to
 * wait for (DEC-0290). Reviews are read uncached: a stale answer would override a reviewer.
 */
function flipBlockers(
  run: CommandRunner,
  cwd: string,
  pr: number,
  checks: readonly PrCheck[],
): Pick<ReconcilePr, 'codeqlNotGreen' | 'changesRequested' | 'reviewsUnread'> {
  const codeql = dropSupersededCancelled(checks).filter((c) => CODEQL_CHECK_RE.test(c.name));
  const codeqlGreen =
    codeql.length > 0 && codeql.every((c) => c.conclusion === 'success' && c.skipped !== true);
  const r = run('gh', ['api', '--paginate', `repos/{owner}/{repo}/pulls/${pr}/reviews`], { cwd });
  const changes = r.status === 0 ? changesRequestedIn(r.stdout) : null;
  return {
    ...(!codeqlGreen && codeqlRunsOnPullRequests(cwd) ? { codeqlNotGreen: true } : {}),
    ...(changes === true ? { changesRequested: true } : {}),
    ...(changes === null ? { reviewsUnread: true } : {}),
  };
}

/** List open PRs and their checks. Returns undefined when GitHub cannot be read. */
export function gatherFacts(
  run: CommandRunner,
  cwd: string,
  boardDir: string,
  /** AISDLC-1758: receives the open fork PRs, which no action here ever touches. */
  forks?: { number: number; headSha?: string; isDraft?: boolean }[],
): ReconcilePr[] | undefined {
  const listed = run(
    'gh',
    [
      'pr',
      'list',
      '--state',
      'open',
      '--limit',
      '100',
      '--json',
      'number,title,headRefName,headRefOid,baseRefName,isDraft,mergeStateStatus,autoMergeRequest,files,isCrossRepository,author,labels',
    ],
    { cwd },
  );
  const prs = listed.status === 0 ? parse<ListedPr[]>(listed.stdout) : undefined;
  if (!Array.isArray(prs)) return undefined;
  const allowed = allowedAuthors(run, cwd);
  if (!allowed) return undefined;
  // One probe per pass, and only when a docs PR needs the answer (AISDLC-1374).
  let autoMergeProbed: boolean | undefined;
  const autoMergeIsUnavailable = (): boolean => {
    autoMergeProbed ??= (() => {
      const r = cachedGh(
        run,
        `auto-merge|${cwd}`,
        ['repo', 'view', '--json', 'autoMergeAllowed', '--jq', '.autoMergeAllowed'],
        { cwd },
        GH_READ_TTL_MS,
      );
      return r.status === 0 && r.stdout.trim() === 'false';
    })();
    return autoMergeProbed;
  };
  const verdicts = collectVerdicts(boardDir);
  const target = resolveTargetBranch(cwd);
  const facts: ReconcilePr[] = [];
  for (const p of prs) {
    // A fork PR can name any task id; never act on one. The fork pass (land-forks) takes it.
    if (p.isCrossRepository !== false) {
      if (p.isCrossRepository === true) {
        forks?.push({
          number: p.number,
          ...(p.headRefOid === undefined ? {} : { headSha: p.headRefOid }),
          isDraft: p.isDraft === true,
        });
      }
      continue;
    }
    const taskId = taskIdFrom(p.headRefName, p.title);
    const kind = detectKind({
      ...(p.title === undefined ? {} : { title: p.title }),
      ...(p.headRefName === undefined ? {} : { headBranch: p.headRefName }),
      taskId,
    });
    const login = (p.author?.login ?? '').toLowerCase();
    let unownedReason: string | undefined;
    if (kind === 'deps') {
      if (!DEPS_LOGINS.includes(login)) unownedReason = `dependabot/ branch opened by "${login}"`;
    } else if (kind !== 'release') {
      if (!allowed.has(login)) {
        unownedReason = `author "${login}" is not on the reconcile allow-list`;
      } else if (
        kind === 'docs' &&
        !taskId &&
        !DOCS_BRANCH_PREFIXES.some((x) => (p.headRefName ?? '').startsWith(x))
      ) {
        unownedReason = `branch "${p.headRefName ?? ''}" names no task id and is not a docs-lane branch, so no source kind can land it`;
      } else if (kind === 'task' && p.baseRefName && p.baseRefName !== target) {
        // AISDLC-1717: a stacked PR sat `pending` with no action and nobody was told.
        unownedReason = `${WRONG_BASE_REASON_PREFIX} "${p.baseRefName}", not ${target}, so the merge gate refuses it`;
      }
    }
    const view = run('gh', ['pr', 'view', String(p.number), '--json', 'statusCheckRollup'], {
      cwd,
    });
    const rollup =
      view.status === 0 ? parse<{ statusCheckRollup?: RollupItem[] }>(view.stdout) : undefined;
    const files = p.files?.map((x) => x.path) ?? [];
    const checks = (rollup?.statusCheckRollup ?? []).map(normaliseCheck);
    fillSummaryFromAnnotations(run, cwd, checks);
    const staleVerdictCheck =
      kind === 'task' && p.headRefOid !== undefined
        ? verdictValidDespiteRedCheck(
            run,
            cwd,
            { number: p.number, headSha: p.headRefOid, baseRef: p.baseRefName ?? target, files },
            checks,
          )
        : false;
    const queuedManifest = kind === 'task' ? readQueuedManifest(boardDir, taskId) : undefined;
    const inflightManifest = kind === 'task' ? readInflightManifest(boardDir, taskId) : undefined;
    const onBoard = inflightManifest ?? queuedManifest;
    const isDraft = p.isDraft === true;
    let executorDead = false;
    let approvedVerdict = false;
    let reclaimable = false;
    const taskVerdicts =
      kind === 'task'
        ? verdicts.filter((v) => v.taskId.toLowerCase() === taskId.toLowerCase())
        : [];
    const liveClaim = inflightManifest !== undefined && taskVerdicts.length === 0;
    // AISDLC-1998: only while GitHub reports the conflict (or has not computed it yet); any other
    // state has no round to start here, so the draft stays unowned and reaches the planner.
    const conflictStop =
      onBoard === undefined &&
      (p.mergeStateStatus === 'DIRTY' || p.mergeStateStatus === 'UNKNOWN') &&
      taskVerdicts.some((v) => v.outcome === 'failed' && v.cause === REBASE_CONFLICT_CAUSE);
    if (kind === 'task' && isDraft && unownedReason === undefined) {
      // A draft whose task is done and has no live claim: the executor is gone, the machine owns it.
      const done = verdicts.some(
        (v) => v.taskId.toLowerCase() === taskId.toLowerCase() && v.outcome === 'success',
      );
      if (done && !inflightManifest) {
        executorDead = true;
        approvedVerdict = true;
      } else if (
        !inflightManifest &&
        verdicts.some(
          (v) =>
            v.taskId.toLowerCase() === taskId.toLowerCase() &&
            v.outcome === 'failed' &&
            typeof v.signedAt === 'string' &&
            v.signedAt !== '',
        )
      ) {
        // AISDLC-1139: the failed verdict records a signed attestation, so reviewers approved.
        reclaimable = true;
      } else if (!onBoard && !conflictStop) {
        // AISDLC-1656: only the planner decides on a re-entry; give it the run's open finding.
        const last = collectVerdicts(boardDir, { includeFailed: false })
          .filter((v) => v.taskId.toLowerCase() === taskId.toLowerCase())
          .pop();
        unownedReason =
          last?.outcome === 'iterate-needed'
            ? `${ITERATION_CAP_REASON_PREFIX} ${(last.notes ?? '').replace(/\s+/g, ' ').trim().slice(0, ITERATION_CAP_NOTES_MAX)}`
            : DRAFT_NO_CLAIM_REASON;
      }
    }
    const flippable = executorDead && approvedVerdict && allGreen(checks);
    const draftHold = flippable ? convertedToDraftOf(run, cwd, p.number) : undefined;
    const redCheck = checks.some((k) => k.conclusion === 'failure');
    const choreOnlySince =
      kind === 'task' && redCheck && !isDraft
        ? choreOnlySinceOf(run, cwd, readLanding(boardDir, p.number), p.headRefOid)
        : undefined;
    facts.push({
      ...(taskId && isWaitingForMain(boardDir, taskId) ? { waitingForMain: true } : {}),
      ...(choreOnlySince === undefined ? {} : { choreOnlySince }),
      ...(reclaimable ? { reclaimable } : {}),
      ...(liveClaim ? { liveClaim } : {}),
      ...(conflictStop ? { conflictStop } : {}),
      ...(unownedReason === undefined ? {} : { unownedReason }),
      ...(executorDead ? { executorDead, approvedVerdict } : {}),
      ...(draftHold === null ? { draftTimelineUnread: true } : {}),
      ...(typeof draftHold === 'string' ? { convertedToDraftBy: draftHold } : {}),
      ...(flippable ? flipBlockers(run, cwd, p.number, checks) : {}),
      ...(inflightManifest?.workerId ? { executor: inflightManifest.workerId } : {}),
      ...(onBoard?.branch === undefined
        ? {}
        : {
            manifestBranch: onBoard.branch,
            manifestState: inflightManifest ? ('inflight' as const) : ('queue' as const),
          }),
      prNumber: p.number,
      taskId: kind === 'deps' || kind === 'envelope' ? '' : taskId,
      ...(p.title === undefined ? {} : { title: p.title }),
      ...(p.headRefName === undefined ? {} : { headBranch: p.headRefName }),
      ...(p.headRefOid === undefined ? {} : { headSha: p.headRefOid }),
      ...(staleVerdictCheck
        ? {
            staleVerdictCheck,
            staleRerunCount: readGuard(boardDir, p.number).filter(
              (e) => e.action === 'rerun' && e.headSha === p.headRefOid,
            ).length,
          }
        : {}),
      draft: isDraft,
      ...(p.mergeStateStatus === undefined ? {} : { mergeStateStatus: p.mergeStateStatus }),
      autoMergeArmed: p.autoMergeRequest != null,
      ...(p.labels?.some((l) => l.name === PR_HOLD_LABEL) ? { held: true } : {}),
      ...(kind === 'docs' && autoMergeIsUnavailable() ? { autoMergeUnavailable: true } : {}),
      changedFiles: files,
      docsOnly: files.length > 0 && files.every((x) => DOCS_FILE_RE.test(x)),
      checks,
    });
  }
  // A record not yet landed whose PR left the open list: ask whether it merged.
  const open = new Set(facts.map((x) => x.prNumber));
  for (const r of listLanding(boardDir)) {
    if (r.landed || r.closedUnlanded || open.has(r.pr)) continue;
    const v = run('gh', ['pr', 'view', String(r.pr), '--json', 'state,mergeCommit'], {
      cwd,
    });
    const viewed =
      v.status === 0
        ? parse<{ state?: string; mergeCommit?: { oid?: string } | null }>(v.stdout)
        : undefined;
    const state = viewed?.state;
    if (state === 'CLOSED') {
      // Closed without landing: one confirmation, then the record expires (AISDLC-959).
      writeLanding(boardDir, { ...r, closedUnlanded: clockNow().toISOString() });
      continue;
    }
    if (state === 'MERGED') {
      facts.push({
        prNumber: r.pr,
        taskId: r.taskId ?? '',
        merged: true,
        // AISDLC-1428: the record's branch keeps a filing PR in the docs lane once it merged.
        ...(r.headBranch ? { headBranch: r.headBranch } : {}),
        ...(r.headSha ? { headSha: r.headSha } : {}),
        ...(viewed?.mergeCommit?.oid ? { mergeSha: viewed.mergeCommit.oid } : {}),
      });
    }
  }
  return facts;
}
