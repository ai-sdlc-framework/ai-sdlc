/**
 * Step 10 — Finalize task: build acceptanceCriteriaCheck + finalSummary,
 * patch task frontmatter to Done, move file from tasks/ → completed/,
 * and create the chore commit.
 *
 * Mirrors `execute-orchestrator.md` Step 10. Skipped entirely if the
 * iteration cap was hit (`needsHumanAttention`) — the human flips Done
 * after they're satisfied via `/ai-sdlc complete <task-id>` or by hand.
 *
 * **Honest scope of this Phase 1 step:**
 *   - `acceptanceCriteriaCheck` + `finalSummary` rendering — fully implemented.
 *   - Task frontmatter status flip + filesystem move tasks/→completed/ — fully implemented.
 *   - Chore commit creation — fully implemented (uses injected runner).
 *
 * @module steps/10-finalize
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { findTaskFile, isTaskFileCompleted, parseTaskFile } from './01-validate.js';
import { ATTESTATION_ARTIFACT_PATHS } from '../attestation-artifacts.js';
import { patchFrontmatterStatus } from './04-flip-status.js';
import { checkFollowups, formatFollowupViolations } from '../backlog/followup-rule.js';
import { rewriteTaskReferences } from '../backlog/rewrite-references.js';
import { completeTaskAtomically } from '../cli/complete-task.js';
import { buildCommitMessage, completionSubject, loadCommitSettings } from './commit-message.js';
import { loadVerification } from './verification-config.js';
import { VERIFICATION_KEYS } from './verify-defaults.js';
import type {
  DeveloperReturn,
  FinalizeTaskOptions,
  FinalizeTaskResult,
  TaskSpec,
} from '../types.js';

export interface FinalizeStepOptions extends FinalizeTaskOptions {
  runner?: Runner;
  /** When true, skip the chore commit (useful in tests without a real git repo). */
  skipCommit?: boolean;
  /**
   * When true, use `completeTaskAtomically` (AISDLC-203) for the task move
   * instead of the raw `renameSync`-based `moveTaskToCompleted`.
   *
   * The atomic helper performs duplicate detection, atomic write+rename, and
   * post-move verification so the task ID ends up in exactly ONE backlog
   * location. This is the correct path for the Codex execution path (and any
   * other harness where multiple processes may operate on the same backlog
   * concurrently). The Claude Code `/ai-sdlc execute` path defaults to false
   * (backward-compatible) because it runs in a worktree isolation that already
   * ensures a single writer; switching it on is safe but not required there.
   *
   * AISDLC-202.3 — AC #3: Codex execution path Step 10 must use this flag.
   */
  useAtomicCompletion?: boolean;
  /**
   * AISDLC-393 — when `'gh-issue'`, skip the backlog frontmatter patch +
   * tasks/→completed/ move (no backlog file exists). Attestation signing +
   * chore commit (for the attestation envelope) still fire so the signing
   * path produces a valid envelope at HEAD before push. Final summary is
   * still built so the orchestrator's PR-body composition has it.
   */
  sourceKind?: 'backlog' | 'gh-issue';
  /**
   * AISDLC-738 — resumed task: when the task file is already in the worktree's
   * `backlog/completed/`, skip the Done flip and move (they landed with the
   * first PR); attestation signing and the chore commit still run.
   */
  resume?: boolean;
}

/**
 * AISDLC-1365 - the developer writes its summary before the pipeline pushes the branch, so a
 * "push refused, no PR is open" sentence goes stale the moment Step 11b opens the PR.
 */
export const SUMMARY_BEFORE_PUSH_MARKER =
  '> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.';

/** One bullet per verification key; an unconfigured key prints `skipped (not configured)`. */
export function verificationLines(projectRoot: string, developerReturn: DeveloperReturn): string {
  const cmds = loadVerification(projectRoot);
  return VERIFICATION_KEYS.map((k) =>
    cmds[k]
      ? `- \`${cmds[k]}\` — ${developerReturn.verificationSummaries?.[k] ?? developerReturn.verifications[k]}`
      : `- \`${k}\` — skipped (not configured)`,
  ).join('\n');
}

/**
 * The Verification line for the reviews that actually ran (AISDLC-1369): the
 * count and harness of each reported verdict, then the planned-harness note
 * when there is one. Never a hard-coded reviewer count.
 */
function reviewsLine(verdict: FinalizeTaskOptions['verdict']): string {
  const n = verdict.verdicts.length;
  const noun = n === 1 ? 'review' : 'reviews';
  const harnesses = verdict.verdicts
    .map((v) =>
      v.plannedHarness && v.plannedHarness !== v.harness
        ? `${v.agentId}=${v.harness} (fell back from ${v.plannedHarness})`
        : `${v.agentId}=${v.harness}`,
    )
    .join(', ');
  const parts = [harnesses ? `harness: ${harnesses}` : '', verdict.harnessNote].filter(Boolean);
  return `- ${n} ${noun} approved${parts.length ? ` (${parts.join('; ')})` : ''}`;
}

/**
 * 1-based indices of criteria already ticked in the task file. A resumed task
 * carries its prior round's evidence in these checkboxes.
 */
export function acceptanceCriteriaFromTask(
  task: Pick<TaskSpec, 'acceptanceCriteria'> & Partial<Pick<TaskSpec, 'acceptanceCriteriaChecked'>>,
): number[] {
  const max = task.acceptanceCriteria.length;
  const checked = task.acceptanceCriteriaChecked ?? [];
  const out: number[] = [];
  for (let i = 0; i < max; i += 1) {
    if (checked[i]) out.push(i + 1);
  }
  return out;
}

/**
 * Normalise the developer's reported `acceptanceCriteriaMet` indices against the
 * task's criteria together with criteria already ticked in the task file: keep
 * only valid 1-based indices, dedupe, and sort. An empty list with no ticked
 * criteria stays empty — missing evidence is never filled in from the verdict.
 */
export function normalizeAcceptanceCriteriaMet(
  task: Pick<TaskSpec, 'acceptanceCriteria'> & Partial<Pick<TaskSpec, 'acceptanceCriteriaChecked'>>,
  acceptanceCriteriaMet: readonly number[],
): number[] {
  const max = task.acceptanceCriteria.length;
  const valid = new Set<number>(acceptanceCriteriaFromTask(task));
  for (const n of acceptanceCriteriaMet) {
    if (Number.isInteger(n) && n >= 1 && n <= max) valid.add(n);
  }
  return [...valid].sort((a, b) => a - b);
}

/** Union prior and current developer evidence, including criteria ticked in the task file. */
export function mergeAcceptanceCriteriaMet(
  task: Pick<TaskSpec, 'acceptanceCriteria'> & Partial<Pick<TaskSpec, 'acceptanceCriteriaChecked'>>,
  ...reports: Array<readonly number[] | undefined>
): number[] {
  return normalizeAcceptanceCriteriaMet(
    task,
    reports.flatMap((report) => report ?? []),
  );
}

/**
 * Criteria with no acceptance evidence (1-based indices). A task with zero
 * criteria has no outstanding criteria and is complete by definition.
 */
export function outstandingAcceptanceCriteria(
  task: Pick<TaskSpec, 'acceptanceCriteria'>,
  acceptanceCriteriaCheck: readonly number[],
): number[] {
  const checked = new Set(acceptanceCriteriaCheck);
  return task.acceptanceCriteria.map((_, i) => i + 1).filter((n) => !checked.has(n));
}

/**
 * Build the `finalSummary` markdown block per CLAUDE.md template + the
 * `acceptanceCriteriaCheck` index list derived from the developer's reported
 * `acceptanceCriteriaMet` and criteria already ticked in the task file (valid,
 * deduped, sorted). Empty evidence stays empty; it is never upgraded to "all
 * criteria met".
 *
 * Every heading is followed by a blank line, and the reviews line is set apart
 * from the verification list, so the completed task file stays prettier-clean
 * (AISDLC-1430).
 *
 * Pure — exported for unit tests.
 */
export function buildFinalSummary(opts: FinalizeTaskOptions): {
  finalSummary: string;
  acceptanceCriteriaCheck: number[];
} {
  const acceptanceCriteriaCheck = normalizeAcceptanceCriteriaMet(
    opts.task,
    opts.developerReturn.acceptanceCriteriaMet,
  );

  const filesBlock =
    opts.developerReturn.filesChanged.length > 0
      ? opts.developerReturn.filesChanged.map((f) => `- ${f}`).join('\n')
      : '- (none)';

  const reviewLine = reviewsLine(opts.verdict);

  const finalSummary =
    `## Summary\n\n${opts.prOpenedByPipeline ? `${SUMMARY_BEFORE_PUSH_MARKER}\n\n` : ''}${opts.developerReturn.summary}\n\n` +
    `## Changes\n\n${filesBlock}\n\n` +
    `## Design decisions\n\n${notesText(opts.developerReturn.notes)}\n\n` +
    `## Verification\n\n` +
    `${verificationLines(opts.workDir, opts.developerReturn)}\n\n` +
    `${reviewLine}\n\n` +
    `## Follow-up\n\n${followupsText(opts.developerReturn.followups)}\n`;

  return { finalSummary, acceptanceCriteriaCheck };
}

/**
 * Move a task file from `backlog/tasks/` to `backlog/completed/`,
 * matching the plugin's `task_complete` MCP tool semantics. Creates
 * the destination dir if it doesn't exist. Returns the new path.
 *
 * AISDLC-1727: `references` entries in the same tree that name the old path are
 * repointed; the changed files (relative to the tree root) are appended to
 * `updatedFiles`. Callers stage `backlog/tasks` + `backlog/completed`.
 */
export function moveTaskToCompleted(taskFilePath: string, updatedFiles: string[] = []): string {
  const fileName = basename(taskFilePath);
  const tasksDir = dirname(taskFilePath);
  // tasksDir is `<workDir>/backlog/tasks` — completed lives at sibling.
  const completedDir = join(dirname(tasksDir), 'completed');
  mkdirSync(completedDir, { recursive: true });
  const destPath = join(completedDir, fileName);
  renameSync(taskFilePath, destPath);
  updatedFiles.push(...rewriteTaskReferences(dirname(dirname(tasksDir)), fileName));
  return destPath;
}

export async function finalizeTask(opts: FinalizeStepOptions): Promise<FinalizeTaskResult> {
  if (opts.verdict.decision !== 'APPROVED') {
    return {
      finalSummary: '',
      acceptanceCriteriaCheck: [],
      outstandingAcceptanceCriteria: [],
      attestationPath: null,
      choreCommitSha: null,
      skipped: true,
    };
  }

  const runner = opts.runner ?? defaultRunner;

  const { finalSummary, acceptanceCriteriaCheck } = buildFinalSummary(opts);

  // AISDLC-997 - fail closed at finalize, not at the pre-push follow-up gate.
  const prefix = /^([A-Za-z][A-Za-z0-9]*)-/.exec(opts.taskId)?.[1];
  const followupCheck = checkFollowups(finalSummary, prefix ? { taskPrefix: prefix } : {});
  if (!followupCheck.ok) {
    throw new Error(
      `finalize: invalid Follow-up section for ${opts.taskId}\n` +
        formatFollowupViolations(followupCheck.violations, prefix ? { taskPrefix: prefix } : {}),
    );
  }

  // AISDLC-393 — GH-issue path skips steps 1-2 entirely (backlog file move
  // + frontmatter patch). The issue is the source of truth and closes via
  // `Closes #N` in the PR body. We still build the final summary above and
  // proceed to attestation signing + chore commit below so the signed
  // envelope lands at HEAD before push.
  const alreadyCompleted =
    opts.resume === true && isTaskFileCompleted(opts.taskId, opts.worktreePath);
  // Built before the task file moves, so a refused subject template changes nothing.
  let message = '';
  if (!opts.skipCommit) {
    const settings = loadCommitSettings(opts.workDir);
    message =
      opts.sourceKind === 'gh-issue'
        ? buildCommitMessage(
            settings,
            `chore: commit review records for ${opts.taskId}`,
            'Auto-generated by /ai-sdlc execute (GH-issue path). Reviews approved.',
          )
        : buildCommitMessage(
            settings,
            completionSubject(opts.taskId, settings),
            'Auto-generated by /ai-sdlc execute. Reviews approved; task lifecycle landed in this PR.',
          );
  }
  const referenceFilesUpdated: string[] = [];

  // Missing acceptance evidence keeps the task open. An APPROVED review verdict
  // is not evidence: every criterion must be reported in acceptanceCriteriaMet or
  // already ticked in the task file. A resumed task whose file already landed in
  // completed/ is left as-is.
  const outstanding = alreadyCompleted
    ? []
    : outstandingAcceptanceCriteria(opts.task, acceptanceCriteriaCheck);
  if (outstanding.length > 0) {
    return {
      finalSummary,
      acceptanceCriteriaCheck,
      outstandingAcceptanceCriteria: outstanding,
      attestationPath: null,
      choreCommitSha: null,
      skipped: true,
    };
  }

  if (opts.sourceKind !== 'gh-issue' && !alreadyCompleted) {
    // 1. Flip status to Done in the on-disk task file (key-preserving patch).
    // Prefer the worktree-local copy (that's what gets committed in the chore
    // commit). Fall back to the project workDir for environments where the
    // worktree isn't a real git checkout (e.g. integration tests, dry-run mode).
    const taskFile =
      findTaskFile(opts.taskId, opts.worktreePath) ?? findTaskFile(opts.taskId, opts.workDir);
    if (!taskFile) {
      throw new Error(
        `finalize: cannot locate task file for ${opts.taskId} under ${opts.worktreePath} or ${opts.workDir}`,
      );
    }

    // 2. Move tasks/ → completed/ using the appropriate strategy.
    //
    // `useAtomicCompletion` (AISDLC-202.3 AC #3): use `completeTaskAtomically`
    // (the AISDLC-203 shared helper) which performs an atomic write+rename with
    // duplicate detection and single-location verification. This is the required
    // path for the Codex execution path where multiple processes may operate on
    // the same backlog. `completeTaskAtomically` also patches the status to Done
    // internally, so we skip the manual patch below.
    //
    // Default (backward-compat): plain `renameSync`-based `moveTaskToCompleted`
    // followed by a manual status patch — this is the pre-202.3 Claude Code path.
    let completedPath: string;
    if (opts.useAtomicCompletion) {
      const result = completeTaskAtomically(opts.taskId, opts.worktreePath);
      completedPath = result.alreadyDone ? result.location : result.to;
      if (!result.alreadyDone) {
        referenceFilesUpdated.push(
          ...rewriteTaskReferences(opts.worktreePath, basename(completedPath)),
        );
      }
    } else {
      const raw = readFileSync(taskFile, 'utf8');
      const patched = patchFrontmatterStatus(raw, 'Done');
      writeFileSync(taskFile, patched, 'utf8');
      completedPath = moveTaskToCompleted(taskFile, referenceFilesUpdated);
    }
    // Re-parse to make sure the on-disk shape stayed valid (defensive).
    parseTaskFile(completedPath);
  }

  // 3. Chore commit (task move + review records). Skip in tests without a repo.
  //
  // AISDLC-393 — GH-issue path: no backlog dirs to add; with no review records
  // there is nothing to commit and the commit is skipped (choreCommitSha=null).
  let choreCommitSha: string | null = null;
  if (!opts.skipCommit) {
    const addArgs: string[] = ['add'];
    if (opts.sourceKind !== 'gh-issue') {
      addArgs.push('backlog/tasks', 'backlog/completed');
    }
    // AISDLC-1016: review records written during the review loop ride in this chore
    // commit, so the tree is clean before the Step 11 rebase.
    for (const p of ATTESTATION_ARTIFACT_PATHS) {
      if (existsSync(join(opts.worktreePath, p))) addArgs.push(p);
    }

    // For gh-issue with no attestation: skip the commit (nothing to stage).
    if (addArgs.length > 1) {
      await runner('git', addArgs, { cwd: opts.worktreePath, allowFailure: true });
      const commitResult = await runner('git', ['commit', '-m', message], {
        cwd: opts.worktreePath,
        allowFailure: true,
      });
      if (commitResult.code === 0) {
        const sha = await runner('git', ['rev-parse', '--short', 'HEAD'], {
          cwd: opts.worktreePath,
          allowFailure: true,
        });
        if (sha.code === 0) choreCommitSha = sha.stdout.trim();
      }
    }
  }

  return {
    finalSummary,
    acceptanceCriteriaCheck,
    outstandingAcceptanceCriteria: [],
    attestationPath: null,
    choreCommitSha,
    skipped: false,
    ...(referenceFilesUpdated.length > 0 ? { referenceFilesUpdated } : {}),
  };
}

function followupsText(followups: DeveloperReturn['followups']): string {
  if (!followups || followups.length === 0) return '(none)';
  return followups.map((f) => `- ${f}`).join('\n');
}

function notesText(notes: DeveloperReturn['notes']): string {
  if (notes === undefined) return '(none)';
  return typeof notes === 'string' ? notes : JSON.stringify(notes);
}

/** Workflow registry metadata (RFC-0056). */
export const FINALIZE_STEP: import('./step-meta.js').StepMeta = {
  id: 'finalize-task',
  inputs: 'local:verdict',
  outputs: 'backlog-task.v1',
};
