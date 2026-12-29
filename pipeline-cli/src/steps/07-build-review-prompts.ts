/**
 * Step 7 — Build review prompts (default: 3 reviewers — code, test, security).
 *
 * Mirrors `execute-orchestrator.md` Step 7. Captures the PR diff + changed
 * file list, detects whether `codex` is installed (independence harness),
 * and produces reviewer-specific prompt strings that can be fed to parallel
 * `SubagentSpawner.spawn()` calls (Tier 2) or parallel Agent tool
 * invocations (Tier 1).
 *
 * AISDLC-617 — the reviewer SET is flag-driven via
 * `resolveReviewerSet()` (`steps/reviewer-set.ts`): the DEFAULT remains the
 * three reviewers above; `reviewerSet: code-test-merged` (opt-in, via
 * `AI_SDLC_REVIEWER_SET` or `.ai-sdlc/review-config.yaml`) swaps in exactly
 * two — `correctness-reviewer` (merged code+test remit) + `security-reviewer`
 * (unchanged, separate). With a judgment provider configured, `selectReviewerSet()`
 * may pick the merged set per PR (trusted work only, never past a path veto) and
 * `routeReviewers()` may add reviewers afterwards; neither ever shrinks a set. Do not
 * hardcode a reviewer count anywhere downstream of this step: always read
 * `prompts.length`.
 *
 * The reviewer subagents themselves run via the LLM dispatch boundary
 * (Step 7b) which is NOT part of this step.
 *
 * @module steps/07-build-review-prompts
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import type { BuildReviewPromptsResult, ReviewPrompt, ReviewerType, TaskSpec } from '../types.js';
import { resolveTargetBranch } from './02-compute-branch.js';
import { computeRequiredReviewers } from '../attestation/review-coverage.js';
import { reduceForReviewScope, selectReviewerSet } from './reviewer-set.js';
import { diffHasBinaryHunk } from './review-judgment-support.js';
import { routeReviewers } from './review-routing.js';
import { reviewScreenshots } from './review-screenshots.js';
import { buildJudgmentContext } from '../judgment/context.js';
import type { EvaluateJudgmentContext } from '@ai-sdlc/reference';
import { resolveModel } from '../routing/resolve-model.js';
import {
  resolveProjectRoot,
  routingArtifactsDir,
  routingRecordable,
} from '../routing/artifacts-dir.js';
import { taskClassFromBaseRef } from '../routing/task-class.js';
import { generateNonce } from '../attestation/staged-review.js';
import { verdictRefName } from '../attestation/verdict-record.js';
import { nonceMarkerLiteral } from '../attestation/harness-transcript.js';
import { diffHeaderPaths } from '../classifier/diff-header.js';
import {
  buildLaterRoundSection,
  reviewerReadsDelta,
  defaultGitRunner,
  formatRoundLogLine,
  planReviewRound,
  guardSkipPlan,
  type ReviewRoundPlan,
} from '../incremental-review/review-rounds.js';

export interface BuildReviewPromptsOptions {
  taskId: string;
  task: TaskSpec;
  branch: string;
  worktreePath: string;
  workDir: string;
  runner?: Runner;
  /** Override the codex-availability detection (test injection). */
  codexAvailable?: boolean;
  /** Override the resolved reviewer set (test injection / explicit caller choice). AISDLC-617. */
  reviewers?: ReviewerType[];
  /** Source of the work; only an explicit `backlog` is eligible for model exploration. */
  sourceKind?: 'backlog' | 'gh-issue';
  /** Review iteration (default 1). Missing means 1; NaN counts as a re-run (never relaxes review). */
  iteration?: number;
  /** Artifacts directory for the assignment log (defaults to $ARTIFACTS_DIR). */
  artifactsDir?: string;
  /** Project root anchoring the default artifacts dir (defaults to the worktree's parent repository). */
  projectRoot?: string;
  /**
   * Diff text embedded in the reviewer prompts in place of the full PR diff
   * (AISDLC-762: the incremental-review `delta-only` branch). Selection,
   * judgment and the file list still use the full diff.
   */
  promptDiff?: string;
  /**
   * Set false to resolve models without writing the assignment log or reporting
   * the routing capability (offline replay must leave no trace).
   */
  recordRouting?: boolean;
  /**
   * Judgment context for `review.reviewer-set` and `review.routing` (test injection).
   * Defaults to the context built from the trusted base-branch config; with no
   * provider configured the judgments are never evaluated and the reviewers are
   * exactly what the resolver returns.
   */
  judgment?: EvaluateJudgmentContext;
  /**
   * AISDLC-725: the round planner. Every prompt build goes through the shared
   * incremental decision; this hook exists only so tests can inject a plan.
   * Defaults to `planReviewRound` over the task worktree's local review state.
   */
  /** False when no reviewer of this build will run, so no screenshot is taken. */
  screenshots?: boolean;
  /** The next-step review path reuses a corroborated earlier approval for unchanged content. */
  allowSkip?: boolean;
  planRound?: (inputs: {
    taskId: string;
    worktreePath: string;
    baseRef: string;
  }) => ReviewRoundPlan;
}

/**
 * AISDLC-638.1: the fully qualified base ref the review diff is taken against. The target branch
 * comes from the TRUSTED `workDir` config, and the ref is fully qualified so a local branch or tag
 * named `origin/<target>` cannot shadow the remote-tracking ref.
 */
export function reviewBaseRef(workDir: string): string {
  return `refs/remotes/origin/${resolveTargetBranch(workDir)}`;
}

/**
 * The changed-path list of a review: `git diff --name-only` against `baseRef`, with literal
 * non-ASCII bytes, NUL-separated unquoted paths and both sides of a rename. Step 7 reads it once;
 * the coverage gate reuses that list and calls this helper only when HEAD moved since (AISDLC-1471),
 * so both sides classify the same paths. Returns `null` when git fails.
 */
export async function readReviewChangedFiles(
  runner: Runner,
  worktreePath: string,
  baseRef: string,
): Promise<string[] | null> {
  const res = await runner(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--name-only',
      '-z',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      `${baseRef}...HEAD`,
    ],
    { cwd: worktreePath, allowFailure: true },
  );
  return res.code === 0 ? res.stdout.split('\0').filter((p) => p !== '') : null;
}

export async function buildReviewPrompts(
  opts: BuildReviewPromptsOptions,
): Promise<BuildReviewPromptsResult> {
  const runner = opts.runner ?? defaultRunner;

  // AISDLC-606 — diff against the resolved integration branch (defaults to
  // `origin/main` when `spec.branching.targetBranch` is unset, so main-based
  // repos are byte-identical to pre-AISDLC-606 behavior).
  // AISDLC-638.1 — the target branch comes from the TRUSTED `workDir` config (never the PR
  // worktree's copy, which the PR controls), and the ref is fully qualified so a local
  // branch or tag of the same short name cannot shadow the remote-tracking ref.
  const baseRef = reviewBaseRef(opts.workDir);
  const baseRefSource = `trusted-workdir:${join(opts.workDir, '.ai-sdlc', 'pipeline.yaml')}`;

  // AISDLC-725: ONE shared incremental decision for every prompt build. A first round (no
  // recorded state) plans a full review; a later round plans a delta unless a forced-full
  // rule fires. `skip` is chosen only when the caller opts in with `allowSkip`.
  let roundPlan: ReviewRoundPlan = (
    opts.planRound ??
    ((i) =>
      planReviewRound({
        taskId: i.taskId,
        repoRoot: i.worktreePath,
        baseRef: i.baseRef,
        runGit: defaultGitRunner(),
        allowSkip: opts.allowSkip === true,
      }))
  )({ taskId: opts.taskId, worktreePath: opts.worktreePath, baseRef });
  console.log(`[ai-sdlc-progress] ${formatRoundLogLine(roundPlan)}`);

  // `--text` stops a `-diff` attribute hiding content behind a binary stub, but it also
  // means git never prints `Binary files ... differ`, so binary files are detected
  // separately (numstat below, and NUL / U+FFFD in the text). `--no-ext-diff` and
  // `--no-textconv` keep repo-configured drivers from rewriting what reviewers read.
  // `core.quotePath=false` keeps non-ASCII bytes literal; `-z` separates paths with NUL
  // and never quotes them; `--no-renames` lists both sides of a rename. The path rules
  // that veto a relaxation match on these plain paths.
  const diffResult = await runner(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--text',
      '--no-ext-diff',
      '--no-textconv',
      `${baseRef}...HEAD`,
    ],
    { cwd: opts.worktreePath, allowFailure: true },
  );
  const rawDiff = diffResult.code === 0 ? diffResult.stdout : '';

  // Without `--text`, git reports a binary file as `-\t-\t<path>`.
  const numstatResult = await runner(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--numstat',
      '-z',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      `${baseRef}...HEAD`,
    ],
    { cwd: opts.worktreePath, allowFailure: true },
  );
  const binaryPaths =
    numstatResult.code === 0 ? parseBinaryNumstat(numstatResult.stdout) : new Set<string>();
  const binaryStubbed = stubBinaryHunks(rawDiff, binaryPaths);
  const stubbed = binaryStubbed.stubbed;
  const listed = await readReviewChangedFiles(runner, opts.worktreePath, baseRef);
  const changedFiles = listed ?? [];
  // AISDLC-1510: lockfiles and `linguist-generated` files keep their path and line counts in
  // the prompt but not their body; the attribute is read from the TRUSTED base ref.
  const generatedPaths = await readGeneratedPaths(runner, opts.worktreePath, baseRef, changedFiles);
  const diff = stubGeneratedHunks(binaryStubbed.diff, generatedPaths);
  // The reviewers read the delta on a delta round; the judgments keep the FULL diff
  // (reviewer-set selection must see the whole change).
  const deltaReviewDiff =
    roundPlan.mode === 'delta' && roundPlan.deltaDiff !== null
      ? stubGeneratedHunks(stubBinaryHunks(roundPlan.deltaDiff, binaryPaths).diff, generatedPaths)
      : null;
  assertDiffWithinLimit(diff);
  if (deltaReviewDiff !== null) assertDiffWithinLimit(deltaReviewDiff);
  const binaryDiff = stubbed || binaryPaths.size > 0 || diffHasBinaryHunk(rawDiff);

  // A failed git call, or a diff that came back empty for a non-empty file list, means the
  // judgment would see file names alone. It must not relax review in that case.
  const diffUnavailable =
    diffResult.code !== 0 ||
    listed === null ||
    numstatResult.code !== 0 ||
    (changedFiles.length > 0 && diff.trim() === '');

  // Codex independence detection
  let codexAvailable = opts.codexAvailable;
  if (codexAvailable === undefined) {
    try {
      const which = await runner('which', ['codex'], { allowFailure: true });
      codexAvailable = which.code === 0 && which.stdout.trim().length > 0;
    } catch {
      codexAvailable = false;
    }
  }
  const harnessNote = codexAvailable
    ? ''
    : '⚠ INDEPENDENCE NOT ENFORCED (codex unavailable, fell back to claude-code)';

  // Optional review policy from .ai-sdlc/review-policy.md (project-specific calibration)
  const policyPath = join(opts.workDir, '.ai-sdlc', 'review-policy.md');
  const policy = existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : '';

  const acList = opts.task.acceptanceCriteria.map((ac, i) => `${i + 1}. ${ac}`).join('\n');

  // Resolved at most once per call (one git spawn), and only when a routing path needs it.
  let resolvedRoot: string | undefined;
  const projectRoot = (): string =>
    (resolvedRoot ??= opts.projectRoot ?? resolveProjectRoot(opts.worktreePath));

  // Offline replay (`recordRouting: false`) leaves no trace, so it never reaches a provider.
  const judgment =
    opts.recordRouting === false
      ? undefined
      : (opts.judgment ??
        buildJudgmentContext({
          workDir: opts.workDir,
          artifactsDir: routingArtifactsDir(projectRoot(), opts.artifactsDir),
          ...(opts.sourceKind ? { sourceKind: opts.sourceKind } : {}),
          taskId: opts.taskId,
        }));
  let reviewerSetRecord: BuildReviewPromptsResult['reviewerSet'];
  let reviewerSetMode: BuildReviewPromptsResult['reviewerSetMode'];
  let selected: ReviewerType[];
  let securityAlways: boolean | undefined;
  if (opts.reviewers) {
    // An explicit override is the caller's decision and is left untouched.
    selected = opts.reviewers;
  } else {
    const selection = await selectReviewerSet({
      workDir: opts.workDir,
      ...(opts.sourceKind ? { sourceKind: opts.sourceKind } : {}),
      taskId: opts.taskId,
      changedFiles,
      diff,
      diffUnavailable,
      binaryDiff,
      ...(opts.iteration !== undefined ? { iteration: opts.iteration } : {}),
      ...(judgment ? { judgment } : {}),
    });
    reviewerSetRecord = {
      set: selection.classifier.set,
      reason: selection.classifier.reason,
      triggeringPaths: selection.classifier.triggeringPaths,
    };
    // AISDLC-722: the choice is logged with the paths that triggered the full set.
    const paths = reviewerSetRecord.triggeringPaths;
    process.stderr.write(
      `[reviewer-set] ${selection.reviewers.join(', ')} (classifier: ${reviewerSetRecord.set}, ` +
        `reason: ${reviewerSetRecord.reason}${paths.length > 0 ? `, trust-chain paths: ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ', ...' : ''}` : ''})\n`,
    );
    reviewerSetMode = selection.mode;
    const requireThree = selection.classifier.reason === 'config:require-three';
    // AISDLC-723 / AISDLC-1468: test-only / docs-adjacent diffs run the correctness reviewer
    // alone, by the same rule (`reviewerSetForDiff`) the coverage gate reads, unless the
    // repository requires three always (`reviewerSet: three`) or `securityReview: always`.
    const scope = reduceForReviewScope({
      reviewers: selection.reviewers,
      changedFiles,
      diffUnavailable,
      requireThree,
      workDir: opts.workDir,
    });
    securityAlways = scope.securityAlways;
    if (selection.mode === 'staged') {
      // The staged set is a pipeline (risk map, plan, probes, synthesis) that `/ai-sdlc execute`
      // drives through `cli-staged-review`; these prompts are only the reviewer fan-out. A caller
      // that reaches here with the staged set in force would otherwise review with the standalone
      // security reviewer alone, so it gets the set the coverage rule requires for these paths
      // (AISDLC-1229): the same set the verdict gate checks, never a larger or smaller one.
      const required = computeRequiredReviewers({
        changedPaths: diffUnavailable ? null : changedFiles,
        requireThree,
        securityAlways,
      });
      process.stderr.write(
        `[reviewer-set] reviewerSet 'staged' is driven by /ai-sdlc execute; this path reviews with the coverage-rule set (${required.required.join(', ')})\n`,
      );
      selected = required.required as ReviewerType[];
    } else {
      selected = scope.reviewers;
    }
  }
  // review.routing runs after set selection and can only add reviewers.
  const reviewers = (
    await routeReviewers({
      reviewers: selected,
      changedFiles,
      diff,
      ...(opts.sourceKind ? { sourceKind: opts.sourceKind } : {}),
      taskId: opts.taskId,
      ...(judgment ? { judgment } : {}),
    })
  ).reviewers;

  // AISDLC-1196: a skip needs every required reviewer in the anchor and a verdict ref for HEAD.
  if (roundPlan.mode === 'skip') {
    let refExists = false;
    const headForRef = await runner('git', ['rev-parse', 'HEAD'], {
      cwd: opts.worktreePath,
      allowFailure: true,
    });
    if (headForRef.code === 0 && headForRef.stdout.trim()) {
      const ls = await runner(
        'git',
        ['ls-remote', 'origin', verdictRefName(headForRef.stdout.trim())],
        { cwd: opts.worktreePath, allowFailure: true },
      );
      refExists = ls.code === 0 && ls.stdout.trim() !== '';
    }
    roundPlan = guardSkipPlan(roundPlan, reviewers, refExists);
    if (roundPlan.mode !== 'skip') {
      console.log(`[ai-sdlc-progress] ${formatRoundLogLine(roundPlan)}`);
    }
  }

  // AISDLC-739: one diff-binding nonce per build, bound to the head SHA and embedded in
  // every prompt so a reviewer run outside the executor is bound by the same value
  // that `emit-leaf --nonce` consumes.
  const headResult = await runner('git', ['rev-parse', 'HEAD'], {
    cwd: opts.worktreePath,
    allowFailure: true,
  });
  const headSha = headResult.code === 0 ? headResult.stdout.trim() : '';
  const nonce = generateNonce(headSha);
  const nonceMarker = nonceMarkerLiteral(nonce);

  // AISDLC-1855: a change to the desktop app is also reviewed by looking at it. An offline replay
  // and a skipped round spawn no reviewer, so they capture nothing.
  const looks = reviewers.some((r) => SCREENSHOT_REVIEWERS.has(r));
  const screenshots =
    looks && opts.screenshots !== false && opts.recordRouting !== false && roundPlan.mode !== 'skip'
      ? await reviewScreenshots({
          worktreePath: opts.worktreePath,
          changedFiles,
          runner,
          trusted: opts.sourceKind === 'backlog',
        })
      : null;
  const note = screenshots?.note;
  const fullHarnessNote = [harnessNote, note].filter(Boolean).join('; ');

  const taskClass = taskClassFromBaseRef(opts.task);
  const prompts: ReviewPrompt[] = reviewers.map((reviewer) => {
    const routed = resolveModel({
      role: reviewer,
      taskClass,
      taskId: opts.taskId,
      sourceKind: opts.sourceKind,
      iteration: opts.iteration ?? 1,
      workDir: opts.workDir,
      artifactsDir: routingArtifactsDir(projectRoot(), opts.artifactsDir),
      record:
        opts.recordRouting !== false && routingRecordable(opts.worktreePath, opts.artifactsDir),
    });
    const readsDelta = reviewerReadsDelta(roundPlan, reviewer);
    return {
      reviewer,
      ...(routed.model !== undefined ? { model: routed.model } : {}),
      modelArm: routed.arm,
      baseRef,
      prompt: buildPrompt(reviewer, {
        taskId: opts.taskId,
        worktreePath: opts.worktreePath,
        baseRef,
        title: opts.task.title,
        description: opts.task.description,
        acList,
        // Delta per reviewer: only one with a recorded parseable earlier verdict reads the delta.
        diff: readsDelta && deltaReviewDiff !== null ? deltaReviewDiff : (opts.promptDiff ?? diff),
        diffLabel: readsDelta ? `Diff (since ${roundPlan.baseSha})` : 'Diff',
        roundSection: buildLaterRoundSection(roundPlan, reviewer),
        changedFiles,
        branch: opts.branch,
        policy,
        harnessNote,
        screenshotBlock: SCREENSHOT_REVIEWERS.has(reviewer) ? (screenshots?.section ?? '') : '',
        nonceMarker,
      }),
    };
  });

  return {
    prompts,
    baseRef,
    baseRefSource,
    diff,
    changedFiles,
    harnessNote: fullHarnessNote,
    ...(note ? { screenshotNote: note } : {}),
    diffUnavailable,
    nonce,
    headSha,
    ...(reviewerSetRecord ? { reviewerSet: reviewerSetRecord } : {}),
    ...(reviewerSetMode ? { reviewerSetMode } : {}),
    ...(securityAlways !== undefined ? { securityAlways } : {}),
    roundPlan,
  };
}

/** Paths git reports as binary (`-\t-\t<path>`) in `--numstat -z --no-renames` output. */
export function parseBinaryNumstat(out: string): Set<string> {
  const paths = new Set<string>();
  for (const rec of out.split('\0')) {
    const m = /^-\t-\t(.+)$/s.exec(rec);
    if (m) paths.add(m[1]);
  }
  return paths;
}

const MAX_LISTED_BINARY_CHARS = 200_000;

/**
 * Replace the diff section of every binary file (holding a NUL byte, or listed by
 * numstat and very large) with git's own one-line binary stub, so the prompt carries no NUL bytes and
 * no large binary payload.
 */
export function stubBinaryHunks(
  diff: string,
  binaryPaths: ReadonlySet<string>,
): { diff: string; stubbed: boolean } {
  if (diff === '') return { diff, stubbed: false };
  let stubbed = false;
  const sections = diff.split(/^(?=diff --git )/m).map((section) => {
    const headerLine = section.split('\n', 1)[0];
    const header = headerLine.startsWith('diff --git ')
      ? diffHeaderPaths(headerLine.slice('diff --git '.length))
      : undefined;
    // A NUL byte is what git itself treats as binary. A numstat-binary file with no NUL
    // (a `-diff` attribute) keeps its text, unless it is huge.
    const listed =
      header !== undefined && (binaryPaths.has(header.oldPath) || binaryPaths.has(header.newPath));
    const binary =
      section.includes('\u0000') || (listed && section.length > MAX_LISTED_BINARY_CHARS);
    if (!binary) return section;
    stubbed = true;
    if (!header) return 'Binary files a/(unreadable) and b/(unreadable) differ\n';
    return `${headerLine}\nBinary files a/${header.oldPath} and b/${header.newPath} differ\n`;
  });
  return { diff: sections.join(''), stubbed };
}

/** Lockfile basenames whose body is never embedded in a review prompt (AISDLC-1510). */
const LOCKFILE_BASENAMES: ReadonlySet<string> = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'go.sum',
  'poetry.lock',
  'Pipfile.lock',
  'composer.lock',
  'Gemfile.lock',
  'uv.lock',
  'pdm.lock',
  'mix.lock',
  'pubspec.lock',
  'packages.lock.json',
  'flake.lock',
]);

/** Largest diff (characters) a review prompt may embed once generated files are stubbed. */
export const MAX_REVIEW_DIFF_CHARS = 3_000_000;

function isLockfilePath(path: string): boolean {
  return LOCKFILE_BASENAMES.has(path.slice(path.lastIndexOf('/') + 1));
}

/**
 * Changed paths whose body is stubbed: lockfiles by name, and files the TRUSTED base ref marks
 * `linguist-generated` (read with `--source`, so a PR cannot hide hand-written code by adding the
 * attribute itself). A failed attribute read leaves only the lockfiles.
 */
export async function readGeneratedPaths(
  runner: Runner,
  worktreePath: string,
  baseRef: string,
  changedFiles: readonly string[],
): Promise<Set<string>> {
  const generated = new Set(changedFiles.filter(isLockfilePath));
  const rest = changedFiles.filter((p) => !generated.has(p));
  for (let i = 0; i < rest.length; i += 200) {
    const chunk = rest.slice(i, i + 200);
    const res = await runner(
      'git',
      ['check-attr', '-z', `--source=${baseRef}`, 'linguist-generated', '--', ...chunk],
      { cwd: worktreePath, allowFailure: true },
    );
    if (res.code !== 0) continue;
    const f = res.stdout.split('\0');
    for (let j = 0; j + 2 < f.length; j += 3) {
      const value = f[j + 2];
      if (value === 'set' || value === 'true') generated.add(f[j]);
    }
  }
  return generated;
}

/**
 * Replace the body of every generated-file section with one line, keeping the `diff --git`
 * header: `<path>: generated, +A/-D lines, not embedded`.
 */
export function stubGeneratedHunks(diff: string, generatedPaths: ReadonlySet<string>): string {
  if (diff === '' || generatedPaths.size === 0) return diff;
  return diff
    .split(/^(?=diff --git )/m)
    .map((section) => {
      const headerLine = section.split('\n', 1)[0];
      if (!headerLine.startsWith('diff --git ')) return section;
      const header = diffHeaderPaths(headerLine.slice('diff --git '.length));
      if (!header) return section;
      // Judge the destination path only (the source for a deletion): a rename from a
      // generated path to a hand-written one must not hide the new file's content.
      const judged = header.newPath === '/dev/null' ? header.oldPath : header.newPath;
      if (!generatedPaths.has(judged)) return section;
      let added = 0;
      let removed = 0;
      let inHunk = false;
      for (const line of section.split('\n')) {
        if (line.startsWith('@@')) inHunk = true;
        else if (!inHunk) continue;
        else if (line.startsWith('+')) added++;
        else if (line.startsWith('-')) removed++;
      }
      const path = header.newPath === '/dev/null' ? header.oldPath : header.newPath;
      return `${headerLine}\n${path}: generated, +${added}/-${removed} lines, not embedded\n`;
    })
    .join('');
}

/** Fail the review step, naming the largest files, when the stubbed diff is still too big. */
export function assertDiffWithinLimit(diff: string, limit = MAX_REVIEW_DIFF_CHARS): void {
  if (diff.length <= limit) return;
  const sizes = diff
    .split(/^(?=diff --git )/m)
    .map((section) => {
      const headerLine = section.split('\n', 1)[0];
      const header = headerLine.startsWith('diff --git ')
        ? diffHeaderPaths(headerLine.slice('diff --git '.length))
        : undefined;
      return { path: header?.newPath ?? '(unreadable)', size: section.length };
    })
    .sort((a, b) => b.size - a.size)
    .slice(0, 5);
  throw new Error(
    `review diff is ${diff.length} characters after stubbing lockfiles and generated files, over the ${limit} limit; largest files: ` +
      sizes.map((s) => `${s.path} (${s.size})`).join(', '),
  );
}

interface PromptInputs {
  taskId: string;
  /** Absolute task worktree path; reviewers start in the parent checkout and write only here (AISDLC-1334). */
  worktreePath: string;
  /** The ref the diff is taken against; the Codex bridges read the conventions from it. */
  baseRef: string;
  title: string;
  description: string;
  acList: string;
  diff: string;
  /** Heading of the diff section (a delta round names its base commit). */
  diffLabel: string;
  /** AISDLC-725: later-round section (delta framing, prior findings); '' on a first round. */
  roundSection: string;
  changedFiles: string[];
  branch: string;
  policy: string;
  harnessNote: string;
  /** AISDLC-1855: screenshots of the desktop app; '' for every other diff. */
  screenshotBlock: string;
  nonceMarker: string;
}

/** The reviewers that judge what a change looks like. */
const SCREENSHOT_REVIEWERS: ReadonlySet<ReviewerType> = new Set([
  'code-reviewer',
  'correctness-reviewer',
]);

function buildPrompt(reviewer: ReviewerType, inputs: PromptInputs): string {
  const policyBlock = inputs.policy
    ? `\n## Project review policy (.ai-sdlc/review-policy.md)\n\n${inputs.policy}\n`
    : '';
  const harnessBlock = inputs.harnessNote ? `\n${inputs.harnessNote}\n` : '';
  const filesBlock = inputs.changedFiles.length
    ? inputs.changedFiles.map((f) => `- ${f}`).join('\n')
    : '(none)';

  return (
    `You are the ${reviewer} for backlog task ${inputs.taskId}.\n\n` +
    `## Attribution\n` +
    `task id: ${inputs.taskId}\n` +
    `worktree: ${resolvePath(inputs.worktreePath)}\n` +
    `base ref: ${inputs.baseRef}\n` +
    `You start in the parent checkout, not this worktree. Write only under the worktree above, by absolute path; never write into your working directory.\n\n` +
    `## Task\n${inputs.title}\n\n` +
    `## Description\n${inputs.description}\n\n` +
    `## Acceptance criteria\n${inputs.acList}\n\n` +
    `## Branch / base\nbranch: ${inputs.branch} → main\n\n` +
    `## Changed files\n${filesBlock}\n` +
    policyBlock +
    harnessBlock +
    (inputs.roundSection ? `\n${inputs.roundSection}\n` : '') +
    `\n## ${inputs.diffLabel}\n\n\`\`\`diff\n${inputs.diff}\n\`\`\`\n\n` +
    (inputs.screenshotBlock ? `${inputs.screenshotBlock}\n\n` : '') +
    `Return a verdict JSON: { approved: boolean, findings: [...], summary: string }.\n\n` +
    `${inputs.nonceMarker}\n`
  );
}

/** Workflow registry metadata (RFC-0056). */
export const BUILD_REVIEW_PROMPTS_STEP: import('./step-meta.js').StepMeta = {
  id: 'build-review-prompts',
  inputs: 'local:developer-return',
  outputs: 'review-plan.v1',
};
