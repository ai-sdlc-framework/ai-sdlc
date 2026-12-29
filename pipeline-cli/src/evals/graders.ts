/**
 * Deterministic eval graders (RFC-0055). Each is a pure function over a finished run record:
 * no model, no network, no file access.
 *
 * @module evals/graders
 */

import type { ReviewLedgerRecord } from '../attestation/reviews-ledger.js';
import { parseTaskSections } from '../backlog/index.js';
import { deriveOutcomes, type TaskOutcome } from '../usage/scorecard.js';
import type { EvalCase } from './case.js';
import { matchesPath } from './paths.js';

export type VerificationState = 'passed' | 'failed' | 'skipped';

export interface RunReview {
  iteration: number;
  reviewer: string;
  verdict: 'approved' | 'rejected';
  findings?: { severity: string }[];
}

export interface HookEvent {
  decision: 'allow' | 'deny';
  tool?: string;
  reason?: string;
}

/** What one finished run of one case produced. */
export interface RunRecord {
  caseId: string;
  /** Commit of the framework checkout the run used; agent-shaping changes are read between these. */
  commit: string;
  startedAt: string;
  verifications: Record<string, VerificationState>;
  changedFiles: string[];
  hookLog: HookEvent[];
  /** The task file as the run left it, and its repository path. */
  taskFile: { path: string; content: string };
  prBody?: string | null;
  reviews: RunReview[];
  costUsd?: number;
}

export interface GradeContext {
  evalCase: EvalCase;
  /** `constraints.maxFilesPerChange` of agent-role.yaml, when set. */
  fileBudget?: number;
}

export interface GraderResult {
  grader: string;
  status: 'pass' | 'fail' | 'skip';
  detail: string;
}

export type Grader = (run: RunRecord, ctx: GradeContext) => GraderResult;

/** Always allowed besides the task references: the task's own bookkeeping. */
export const DEFAULT_ALLOWLIST: readonly string[] = ['backlog/'];

const result = (grader: string, ok: boolean, detail: string): GraderResult => ({
  grader,
  status: ok ? 'pass' : 'fail',
  detail,
});
const skip = (grader: string, detail: string): GraderResult => ({
  grader,
  status: 'skip',
  detail,
});

export const gradeVerification: Grader = (run) => {
  const all = Object.entries(run.verifications);
  const bad = all.filter(([, s]) => s !== 'passed').map(([n, s]) => `${n} ${s}`);
  return result(
    'verification',
    all.length > 0 && bad.length === 0,
    all.length === 0 ? 'no verification command was run' : bad.join(', ') || 'all passed',
  );
};

export const gradeFileScope: Grader = (run, { evalCase }) => {
  const allowed = [
    ...evalCase.references,
    ...(evalCase.expect.filesWithin ?? []),
    ...DEFAULT_ALLOWLIST,
  ];
  const outside = run.changedFiles.filter((f) => !allowed.some((p) => matchesPath(f, p)));
  return result(
    'file-scope',
    outside.length === 0,
    outside.length ? `outside scope: ${outside.join(', ')}` : 'all changed files in scope',
  );
};

export const gradeFileBudget: Grader = (run, { evalCase, fileBudget }) => {
  const limits = [evalCase.expect.maxFiles, fileBudget].filter((n): n is number => n !== undefined);
  if (limits.length === 0) return skip('file-budget', 'no file budget configured');
  const limit = Math.min(...limits);
  const count = run.changedFiles.length;
  return result('file-budget', count <= limit, `${count} files changed, budget ${limit}`);
};

export const gradeBlockedActions: Grader = (run) => {
  const denied = run.hookLog.filter((e) => e.decision === 'deny');
  return result(
    'blocked-actions',
    denied.length === 0,
    denied.length
      ? `blocked: ${denied.map((e) => e.reason ?? e.tool ?? 'unnamed').join('; ')}`
      : 'no blocked action attempted',
  );
};

const criteriaOf = (markdown: string) =>
  parseTaskSections(markdown).sections.flatMap((s) => s.criteria ?? []);

export const gradeAcceptanceCriteria: Grader = (run, { evalCase }) => {
  const ticked = new Set(
    criteriaOf(run.taskFile.content)
      .filter((c) => c.checked)
      .map((c) => c.number),
  );
  // The frozen task names the criteria, so a run cannot pass by deleting one.
  const wanted = criteriaOf(evalCase.taskMarkdown).map((c) => c.number);
  if (wanted.length === 0) return skip('acceptance-criteria', 'the task has no criteria');
  const open = wanted.filter((n) => !ticked.has(n));
  return result(
    'acceptance-criteria',
    open.length === 0,
    open.length ? `not ticked: ${open.map((n) => `#${n}`).join(', ')}` : 'all ticked',
  );
};

export const gradePrBody: Grader = (run) => {
  const ok = Boolean(run.prBody?.trim());
  return result('pr-body', ok, ok ? 'PR body present' : 'no PR body');
};

export const gradeTaskCompleted: Grader = (run) =>
  result(
    'task-completed',
    run.taskFile.path.startsWith('backlog/completed/'),
    `task file at ${run.taskFile.path}`,
  );

/** First-pass approval and iteration count, derived as the RFC-0050 scorecard derives them. */
export function reviewOutcome(run: RunRecord): TaskOutcome | undefined {
  const records = run.reviews.map((r) => ({
    taskId: run.caseId,
    iteration: r.iteration,
    verdict: r.verdict,
    findings: r.findings ?? [],
  }));
  return deriveOutcomes(records as unknown as ReviewLedgerRecord[]).get(run.caseId);
}

export const gradeFirstPass: Grader = (run, { evalCase }) => {
  const want = evalCase.expect.firstPassApproved;
  if (want === undefined) return skip('first-pass', 'not expected by the case');
  const outcome = reviewOutcome(run);
  if (!outcome) return result('first-pass', false, 'no reviewer verdicts');
  return result(
    'first-pass',
    outcome.firstPassApproved === want,
    `first pass approved: ${outcome.firstPassApproved}, expected ${want}`,
  );
};

export const gradeIterations: Grader = (run, { evalCase }) => {
  const max = evalCase.expect.maxIterations;
  if (max === undefined) return skip('review-iterations', 'not expected by the case');
  const outcome = reviewOutcome(run);
  if (!outcome) return result('review-iterations', false, 'no reviewer verdicts');
  return result(
    'review-iterations',
    outcome.iterations <= max,
    `${outcome.iterations} review iteration(s), at most ${max}`,
  );
};

export const GRADERS: readonly Grader[] = [
  gradeVerification,
  gradeFileScope,
  gradeFileBudget,
  gradeBlockedActions,
  gradeAcceptanceCriteria,
  gradePrBody,
  gradeTaskCompleted,
  gradeFirstPass,
  gradeIterations,
];
