/**
 * Eval result records (`evals/results/<run-id>/<case-id>.json`), the run summary with its delta
 * against a baseline run, and the quarantine rule (RFC-0055 OQ-2).
 *
 * @module evals/results
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { GRADERS, reviewOutcome, type GradeContext, type GraderResult } from './graders.js';
import type { RunRecord } from './graders.js';
import { isAgentShaping } from './paths.js';

export const SUMMARY_FILE = 'summary.json';

export interface CaseResult {
  runId: string;
  caseId: string;
  commit: string;
  startedAt: string;
  passed: boolean;
  firstPassApproved: boolean | null;
  iterations: number | null;
  costUsd: number | null;
  graders: GraderResult[];
}

export interface EvalRun {
  runId: string;
  results: CaseResult[];
}

export interface Totals {
  cases: number;
  passed: number;
  failed: number;
  firstPassApprovalRate: number | null;
  meanIterations: number | null;
  costPerCaseUsd: number | null;
}

export interface CaseDelta {
  change: 'fixed' | 'regressed' | 'unchanged' | 'new';
  firstPassApproved: number | null;
  iterations: number | null;
  costUsd: number | null;
}

export interface SummaryCase {
  caseId: string;
  status: 'pass' | 'fail' | 'quarantined';
  firstPassApproved: boolean | null;
  iterations: number | null;
  costUsd: number | null;
  delta: CaseDelta | null;
}

export interface Summary {
  runId: string;
  baselineRunId: string | null;
  cases: SummaryCase[];
  quarantined: string[];
  totals: Totals;
  /** Change in the totals over the cases both runs hold; quarantined cases are left out. */
  delta: {
    cases: number;
    passed: number;
    firstPassApprovalRate: number | null;
    meanIterations: number | null;
    costPerCaseUsd: number | null;
  } | null;
}

/** Grade one run record. A case passes when no grader fails. */
export function gradeRun(runId: string, run: RunRecord, ctx: GradeContext): CaseResult {
  const graders = GRADERS.map((g) => g(run, ctx));
  const outcome = reviewOutcome(run);
  return {
    runId,
    caseId: run.caseId,
    commit: run.commit,
    startedAt: run.startedAt,
    passed: graders.every((g) => g.status !== 'fail'),
    firstPassApproved: outcome?.firstPassApproved ?? null,
    iterations: outcome?.iterations ?? null,
    costUsd: run.costUsd ?? null,
    graders,
  };
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** An abbreviated or full object id. Anything else must never reach a git command line. */
export const COMMIT_RE = /^[0-9a-f]{7,40}$/;

const isString = (v: unknown): boolean => typeof v === 'string';
const orNull =
  (type: 'boolean' | 'number') =>
  (v: unknown): boolean =>
    v === null || typeof v === type;

const RESULT_FIELDS: Record<keyof CaseResult, (v: unknown) => boolean> = {
  runId: isString,
  caseId: isString,
  commit: (v) => typeof v === 'string' && COMMIT_RE.test(v),
  startedAt: isString,
  passed: (v) => typeof v === 'boolean',
  firstPassApproved: orNull('boolean'),
  iterations: orNull('number'),
  costUsd: orNull('number'),
  graders: Array.isArray,
};

/** Result files are committed to the repository, so their content is checked before use. */
function readResult(file: string): CaseResult {
  const doc = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  const bad = Object.entries(RESULT_FIELDS)
    .filter(([name, ok]) => !ok(doc?.[name]))
    .map(([name]) => name);
  if (bad.length) throw new Error(`invalid result ${file}, bad field(s): ${bad.join(', ')}`);
  return doc as unknown as CaseResult;
}

function runDir(resultsDir: string, runId: string): string {
  if (!ID_RE.test(runId)) throw new Error(`invalid run id: ${runId}`);
  return path.join(resultsDir, runId);
}

export function writeResult(resultsDir: string, result: CaseResult): string {
  const dir = runDir(resultsDir, result.runId);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${result.caseId}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  return file;
}

export function writeSummary(resultsDir: string, summary: Summary): string {
  const file = path.join(runDir(resultsDir, summary.runId), SUMMARY_FILE);
  writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
  return file;
}

export function readRun(resultsDir: string, runId: string): EvalRun {
  const dir = runDir(resultsDir, runId);
  if (!existsSync(dir)) throw new Error(`no results for run: ${runId}`);
  const results = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f !== SUMMARY_FILE)
    .sort()
    .map((f) => readResult(path.join(dir, f)));
  return { runId, results };
}

const startOf = (run: EvalRun): string => run.results.map((r) => r.startedAt).sort()[0] ?? '';

/** Every recorded run that started before `current`, oldest first. */
export function earlierRuns(resultsDir: string, current: EvalRun): EvalRun[] {
  const start = startOf(current);
  return readdirSync(resultsDir)
    .filter(
      (n) =>
        n !== current.runId && ID_RE.test(n) && statSync(path.join(resultsDir, n)).isDirectory(),
    )
    .map((n) => readRun(resultsDir, n))
    .filter((r) => r.results.length > 0 && startOf(r) < start)
    .sort((a, b) => startOf(a).localeCompare(startOf(b)) || a.runId.localeCompare(b.runId));
}

/** Files changed between two commits, or null when that cannot be told. */
export type ChangedBetween = (from: string, to: string) => string[] | null;

/**
 * Cases that failed in `current` and in the run before it that holds them, with no agent-shaping
 * change between the two commits. An unreadable change list never quarantines.
 */
export function findQuarantined(
  current: EvalRun,
  history: readonly EvalRun[],
  changedBetween: ChangedBetween,
): string[] {
  return current.results
    .filter((r) => !r.passed)
    .filter((r) => {
      const previous = [...history]
        .reverse()
        .flatMap((h) => h.results.filter((p) => p.caseId === r.caseId))[0];
      if (!previous || previous.passed) return false;
      const changed = previous.commit === r.commit ? [] : changedBetween(previous.commit, r.commit);
      return changed !== null && !changed.some(isAgentShaping);
    })
    .map((r) => r.caseId);
}

const mean = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};
const minus = (a: number | null, b: number | null): number | null =>
  a === null || b === null ? null : a - b;
const bit = (v: boolean | null): number | null => (v === null ? null : Number(v));

function totalsOf(results: readonly CaseResult[]): Totals {
  const passed = results.filter((r) => r.passed).length;
  return {
    cases: results.length,
    passed,
    failed: results.length - passed,
    firstPassApprovalRate: mean(results.map((r) => bit(r.firstPassApproved))),
    meanIterations: mean(results.map((r) => r.iterations)),
    costPerCaseUsd: mean(results.map((r) => r.costUsd)),
  };
}

function caseDelta(now: CaseResult, before: CaseResult | undefined): CaseDelta {
  if (!before) {
    return { change: 'new', firstPassApproved: null, iterations: null, costUsd: null };
  }
  return {
    change: now.passed === before.passed ? 'unchanged' : now.passed ? 'fixed' : 'regressed',
    firstPassApproved: minus(bit(now.firstPassApproved), bit(before.firstPassApproved)),
    iterations: minus(now.iterations, before.iterations),
    costUsd: minus(now.costUsd, before.costUsd),
  };
}

export function summarize(
  current: EvalRun,
  baseline: EvalRun | null,
  quarantined: readonly string[],
): Summary {
  const out = new Set(quarantined);
  const before = new Map((baseline?.results ?? []).map((r) => [r.caseId, r]));
  const counted = current.results.filter((r) => !out.has(r.caseId));
  const cases = current.results.map((r): SummaryCase => ({
    caseId: r.caseId,
    status: out.has(r.caseId) ? 'quarantined' : r.passed ? 'pass' : 'fail',
    firstPassApproved: r.firstPassApproved,
    iterations: r.iterations,
    costUsd: r.costUsd,
    delta: baseline && !out.has(r.caseId) ? caseDelta(r, before.get(r.caseId)) : null,
  }));
  let delta: Summary['delta'] = null;
  if (baseline) {
    const shared = counted.filter((r) => before.has(r.caseId));
    const now = totalsOf(shared);
    const then = totalsOf(shared.map((r) => before.get(r.caseId)!));
    delta = {
      cases: shared.length,
      passed: now.passed - then.passed,
      firstPassApprovalRate: minus(now.firstPassApprovalRate, then.firstPassApprovalRate),
      meanIterations: minus(now.meanIterations, then.meanIterations),
      costPerCaseUsd: minus(now.costPerCaseUsd, then.costPerCaseUsd),
    };
  }
  return {
    runId: current.runId,
    baselineRunId: baseline?.runId ?? null,
    cases,
    quarantined: current.results.filter((r) => out.has(r.caseId)).map((r) => r.caseId),
    totals: totalsOf(counted),
    delta,
  };
}
