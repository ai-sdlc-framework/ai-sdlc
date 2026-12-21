/**
 * review-finalize — Steps 7b.5, 7c and 8, all deterministic.
 *
 * The model reports what each reviewer returned; this module then
 *
 *   - persists each reviewer's harness transcript + verdict under
 *     `.ai-sdlc/` through the sanctioned helper script (AISDLC-599: the
 *     coordinator persists, reviewers cannot write under `.ai-sdlc/**`),
 *   - emits one transcript leaf per reviewer that really ran (RFC-0042,
 *     AISDLC-573 nonce binding, AISDLC-616 ledger iteration), and
 *   - aggregates the verdicts into the gate decision.
 *
 * @module next-step/review-finalize
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { aggregateVerdicts, buildVerdictRecordDraft } from '../steps/08-aggregate-verdicts.js';
import type { AggregatedVerdict, ReviewerFinding, ReviewerVerdict, Severity } from '../types.js';
import type { IndependenceTier } from '../attestation/verdict-record.js';
import {
  coverageMissing,
  reviewerSetThreeAt,
  securityReviewAlwaysAt,
} from '../attestation/review-coverage.js';
import { readReviewChangedFiles, reviewBaseRef } from '../steps/07-build-review-prompts.js';
import { nonceMarkerLiteral } from '../attestation/harness-transcript.js';
import { writeRunFile } from './init.js';
import type { NextStepContext, NextStepState, ReviewedPaths } from './types.js';
import { DEFAULT_HARNESS } from '../harness-defaults.js';

/** What the model reports for one reviewer. */
export interface ReviewerReport {
  /** Agent that ran (`code-reviewer-codex`, ...). The role name is accepted too. */
  agent: string;
  /** Harness agent id returned by the Agent tool for THIS reviewer. */
  agentId?: string;
  approved: boolean;
  findings?: ReviewerFinding[];
  summary?: string;
  /** AISDLC-1333: the reviewer could not run (usage limit, not signed in, crash); not a verdict. */
  harnessFailed?: boolean;
  /** One-line cause when `harnessFailed`. */
  failureReason?: string;
  /** Text saying when to retry (for example a usage-limit reset time), when `harnessFailed`. */
  retryAfter?: string | null;
  /** Model the reporting agent ran on; recorded on the leaf when a fallback ran (AISDLC-911). */
  model?: string;
  /** Staged stages only (RFC-0052): the agent's final message, inline. */
  output?: string;
  /** Staged stages only: a file holding the agent's final message, written verbatim. */
  outputFile?: string;
}

const SEVERITIES: readonly Severity[] = ['critical', 'major', 'minor', 'suggestion'];

function asReport(raw: unknown, fallbackAgent?: string): ReviewerReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const agent = typeof r.agent === 'string' ? r.agent : fallbackAgent;
  if (!agent) return null;
  const nested =
    r.verdict && typeof r.verdict === 'object' ? (r.verdict as Record<string, unknown>) : r;
  const findings = Array.isArray(nested.findings)
    ? (nested.findings as unknown[]).flatMap((f) => {
        if (!f || typeof f !== 'object') return [];
        const o = f as Record<string, unknown>;
        const severity = SEVERITIES.includes(o.severity as Severity)
          ? (o.severity as Severity)
          : 'suggestion';
        return [
          {
            severity,
            message: typeof o.message === 'string' ? o.message : String(o.message ?? ''),
            ...(typeof o.file === 'string' ? { file: o.file } : {}),
            ...(typeof o.line === 'number' ? { line: o.line } : {}),
          } satisfies ReviewerFinding,
        ];
      })
    : [];
  const failed = nested.harnessFailed === true;
  return {
    agent,
    ...(failed
      ? {
          harnessFailed: true,
          failureReason:
            typeof nested.reason === 'string' && nested.reason !== ''
              ? nested.reason
              : 'no reason given',
          retryAfter: typeof nested.retryAfter === 'string' ? nested.retryAfter : null,
        }
      : {}),
    ...(typeof r.agentId === 'string' && r.agentId !== '' ? { agentId: r.agentId } : {}),
    approved: !failed && nested.approved === true,
    findings: failed ? [] : findings,
    ...(typeof nested.summary === 'string' ? { summary: nested.summary } : {}),
    ...(typeof r.output === 'string' ? { output: r.output } : {}),
    ...(typeof r.outputFile === 'string' ? { outputFile: r.outputFile } : {}),
  };
}

/**
 * Accept `{reviewers:[...]}`, a bare array, or an object keyed by agent name.
 * Throws on text that is not JSON.
 */
export function parseReviewReports(text: string): ReviewerReport[] {
  const parsed: unknown = JSON.parse(text);
  const list: unknown[] = [];
  if (Array.isArray(parsed)) {
    list.push(...parsed);
  } else if (parsed && typeof parsed === 'object') {
    const o = parsed as Record<string, unknown>;
    if (Array.isArray(o.reviewers)) {
      list.push(...o.reviewers);
    } else {
      for (const [agent, v] of Object.entries(o)) {
        const r = asReport(v, agent);
        if (r) list.push(r);
      }
    }
  }
  return list.flatMap((x) => {
    const r = asReport(x);
    return r ? [r] : [];
  });
}

/**
 * Recover a reviewer's harness agent id from the `SubagentStart` markers when
 * the model did not report it. Refuses to guess: more than one distinct id for
 * the role (another task's reviewer, an earlier round) returns `null`.
 */
export function resolveAgentIdFromMarkers(worktreePath: string, agent: string): string | null {
  const roots = markerRoots(worktreePath);
  const bare = (t: unknown): string =>
    String(t ?? '')
      .split(':')
      .pop() ?? '';
  const found = new Set<string>();
  for (const root of roots) {
    const dir = join(root, '.ai-sdlc', 'subagent-sessions');
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
          agentType?: string;
          agentId?: string;
        };
        if (bare(m.agentType) === agent && m.agentId) found.add(m.agentId);
      } catch {
        // skip unreadable marker
      }
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

/**
 * AISDLC-995: fresh-context enforcer. A reviewer is refused when its agent id
 * was already used by an earlier reviewer of the round, or its marker's spawn
 * sequence is not greater than the previous reviewer's. Markers without a
 * `spawnSeq` (written before AISDLC-995) skip the sequence check only.
 * Returns agent name -> refusal message.
 */
export function detectReusedContexts(
  worktreePath: string,
  ordered: Array<{ agent: string; agentId: string }>,
): Map<string, string> {
  const refused = new Map<string, string>();
  const seqById = new Map<string, number>();
  for (const root of markerRoots(worktreePath)) {
    const dir = join(root, '.ai-sdlc', 'subagent-sessions');
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
          agentId?: string;
          spawnSeq?: unknown;
        };
        if (m.agentId && typeof m.spawnSeq === 'number') seqById.set(m.agentId, m.spawnSeq);
      } catch {
        // skip unreadable marker
      }
    }
  }
  const seen = new Map<string, string>();
  let prevSeq: number | null = null;
  let prevAgent = '';
  for (const { agent, agentId } of ordered) {
    const dup = seen.get(agentId);
    if (dup !== undefined) {
      refused.set(
        agent,
        `reviewer ${agent} reused agent id ${agentId} already used by ${dup}; context is not fresh`,
      );
    } else {
      seen.set(agentId, agent);
    }
    const seq = seqById.get(agentId);
    if (seq !== undefined) {
      if (prevSeq !== null && seq <= prevSeq && !refused.has(agent)) {
        refused.set(
          agent,
          `reviewer ${agent} spawn sequence ${seq} is not greater than ${prevAgent}'s ${prevSeq}; context is not fresh`,
        );
      }
      prevSeq = seq;
      prevAgent = agent;
    }
  }
  return refused;
}

function markerRoots(worktreePath: string): string[] {
  const roots = [worktreePath];
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: worktreePath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const main = dirname(resolve(worktreePath, common));
    if (!roots.includes(main)) roots.push(main);
  } catch {
    // not a git checkout (tests): worktree only
  }
  return roots;
}

export type ReviewFinalizeResult =
  | { ok: true; verdict: AggregatedVerdict; warnings: string[] }
  /** `recoverable`: nothing was persisted yet, so re-sending a corrected report is safe. */
  | { ok: false; reason: string; recoverable?: boolean; rerun?: string[] };

/** AISDLC-1335: a reviewer whose transcript lacks the nonce marker may run again this many times. */
export const MAX_REVIEWER_RERUNS = 2;
/** `persist-reviewer-artifacts.sh` exit code for a transcript without the nonce marker. */
const EXIT_NO_NONCE_MARKER = 4;

function zeroCounts(): Record<Severity, number> {
  return { critical: 0, major: 0, minor: 0, suggestion: 0 };
}

/** The gate decision when no reviewer was selected (empty diff): APPROVED, zero findings. */
export function approvedWithoutReviewers(harnessNote: string): AggregatedVerdict {
  return {
    approved: true,
    counts: zeroCounts(),
    decision: 'APPROVED',
    verdicts: [],
    harnessNote,
    summary: 'No reviewers were selected for this diff; gate approved with zero findings.',
  };
}

/**
 * AISDLC-911: a planned `-codex` slot whose report came from the Claude-native
 * agent (codex quota exhausted) really ran on claude-code; label it truthfully.
 */
function resolveActual(
  sp: { agent: string; reviewer: string; harness: 'claude-code' | 'codex'; leafModel: string },
  report: ReviewerReport,
): { agent: string; harness: string; leafModel: string; plannedHarness?: string } {
  const fellBack =
    sp.harness === 'codex' &&
    sp.agent.endsWith('-codex') &&
    !report.agent.endsWith('-codex') &&
    report.agent === sp.reviewer;
  if (!fellBack) return { agent: sp.agent, harness: sp.harness, leafModel: sp.leafModel };
  return {
    agent: report.agent,
    harness: DEFAULT_HARNESS,
    leafModel: report.model ?? 'sonnet',
    plannedHarness: sp.harness,
  };
}

export async function finalizeReview(
  ctx: NextStepContext,
  state: NextStepState,
  newReports: ReviewerReport[],
): Promise<ReviewFinalizeResult> {
  const review = state.review;
  if (!review) return { ok: false, reason: 'review-finalize called with no review round in state' };
  // AISDLC-1335: after a single-reviewer re-run only that reviewer reports; keep the others.
  const reports: ReviewerReport[] = [
    ...(review.heldReports ?? []).filter((h) => !newReports.some((n) => n.agent === h.agent)),
    ...newReports,
  ];
  const warnings: string[] = [];
  // v6 is the default: a missing leaf fails the round here, not at signing. v5 needs no leaves.
  const v5Legacy = process.env.AI_SDLC_V5_LEGACY === '1';
  // Blocking verdicts only. The staged verdict (RFC-0052) is advisory per DEC-0149 and is
  // carried beside the aggregate, never in this list.
  const verdicts: ReviewerVerdict[] = [];
  const tiers: Record<string, IndependenceTier> = {};
  const wtAiSdlc = join(state.worktreePath, '.ai-sdlc');

  // AISDLC-1333: a reviewer whose harness failed produced no verdict. Nothing is persisted,
  // emitted or counted; the round asks for that reviewer's report again (capped retry path).
  const notRun = review.spawned.flatMap((sp) => {
    const report = reports.find((r) => r.agent === sp.agent || r.agent === sp.reviewer);
    return report?.harnessFailed ? [{ sp, report }] : [];
  });
  if (notRun.length > 0) {
    const parts = notRun.map(
      ({ sp, report }) =>
        `reviewer ${sp.agent} (harness ${sp.harness}) did not run: ${report.failureReason}; ` +
        `retry after ${report.retryAfter ?? 'unknown'}`,
    );
    return {
      ok: false,
      recoverable: true,
      reason: `Step 7b.5: the review did not run: ${parts.join('; ')}. No verdict was recorded; re-run the reviewer and report again.`,
    };
  }

  // Resolve every reviewer's harness agent id BEFORE touching disk, so a reporting slip
  // (a missing id) is fixable by re-sending the report with no half-persisted state.
  const agentIds = new Map<string, string>();
  for (const sp of review.spawned) {
    const report = reports.find((r) => r.agent === sp.agent || r.agent === sp.reviewer);
    if (!report) continue;
    const id =
      report.agentId ??
      resolveAgentIdFromMarkers(state.worktreePath, resolveActual(sp, report).agent);
    if (!id) {
      return {
        ok: false,
        recoverable: true,
        reason:
          `Step 7b.5: no harness agent id for ${sp.agent}; report the agentId the Agent tool ` +
          `returned for this reviewer (ambiguous or missing SubagentStart markers).`,
      };
    }
    agentIds.set(sp.agent, id);
  }
  const reused = detectReusedContexts(
    state.worktreePath,
    [...agentIds].map(([agent, agentId]) => ({ agent, agentId })),
  );

  // 7b.5 — persist transcript + verdict (coordinator side) for every reviewer first, so a
  // reviewer whose transcript lacks the nonce marker (exit 4) is asked to run again alone
  // before any leaf is emitted (AISDLC-1335). The marker check itself is never loosened.
  const needRerun: string[] = [];
  const rerunReports: ReviewerReport[] = [];
  for (const sp of review.spawned) {
    const report = reports.find((r) => r.agent === sp.agent || r.agent === sp.reviewer);
    if (!report || reused.get(sp.agent)) continue;
    const actual = resolveActual(sp, report);
    const agentId = agentIds.get(sp.agent)!;
    const verdictScratch = writeRunFile(
      ctx,
      `verdict-${actual.agent}.json`,
      JSON.stringify({
        approved: report.approved,
        findings: report.findings ?? [],
        summary: report.summary ?? '',
      }),
    );
    const persist = await ctx.runner(
      'bash',
      [
        join(ctx.pluginScriptsDir, 'persist-reviewer-artifacts.sh'),
        '--worktree',
        state.worktreePath,
        '--task-id',
        state.taskId,
        '--reviewer',
        actual.agent,
        '--agent-id',
        agentId,
        '--verdict-file',
        verdictScratch,
        '--nonce-marker',
        nonceMarkerLiteral(review.nonce),
      ],
      { cwd: ctx.workDir, allowFailure: true },
    );
    if (persist.code === 0) continue;
    const detail = (persist.stderr || persist.stdout).trim();
    if (persist.code !== EXIT_NO_NONCE_MARKER) {
      return {
        ok: false,
        reason: `Step 7b.5: persist-reviewer-artifacts failed for ${sp.agent}: ${detail}`,
      };
    }
    const attempts = (review.rerunAttempts ?? {})[sp.agent] ?? 0;
    if (attempts >= MAX_REVIEWER_RERUNS) {
      return {
        ok: false,
        reason:
          `Step 7b.5: persist-reviewer-artifacts failed for ${sp.agent} after ${attempts} re-runs ` +
          `(${attempts + 1} attempts): ${detail}`,
      };
    }
    review.rerunAttempts = { ...review.rerunAttempts, [sp.agent]: attempts + 1 };
    needRerun.push(sp.agent);
    rerunReports.push(report);
  }
  if (needRerun.length > 0) {
    review.rerun = needRerun;
    review.heldReports = reports.filter((r) => !rerunReports.includes(r));
    return {
      ok: false,
      rerun: needRerun,
      reason:
        `Step 7b.5: the transcript of ${needRerun.join(', ')} does not contain the nonce marker; ` +
        `run ${needRerun.join(', ')} again alone with the same prompt file`,
    };
  }
  delete review.rerun;
  delete review.heldReports;

  for (const sp of review.spawned) {
    const report = reports.find((r) => r.agent === sp.agent || r.agent === sp.reviewer);
    if (!report) {
      // A reviewer that never reported cannot approve: fail the gate loudly.
      verdicts.push({
        agentId: sp.agent,
        harness: sp.harness,
        approved: false,
        findings: [
          {
            severity: 'critical',
            message: `reviewer ${sp.agent} returned no verdict to the coordinator`,
          },
        ],
        summary: 'no verdict reported',
      });
      continue;
    }
    const refusal = reused.get(sp.agent);
    if (refusal) {
      // Same shape as the missing-reviewer path: a critical finding, round fails closed.
      verdicts.push({
        agentId: sp.agent,
        harness: sp.harness,
        approved: false,
        findings: [{ severity: 'critical', message: refusal }],
        summary: 'reviewer context not fresh',
      });
      continue;
    }
    const actual = resolveActual(sp, report);
    verdicts.push({
      agentId: actual.agent,
      harness: actual.harness,
      ...(actual.plannedHarness ? { plannedHarness: actual.plannedHarness } : {}),
      approved: report.approved,
      findings: report.findings ?? [],
      ...(report.summary !== undefined ? { summary: report.summary } : {}),
    });

    // 7c — one transcript leaf per reviewer that really ran.
    const transcript = join(wtAiSdlc, 'transcripts', state.taskIdLower, `${actual.agent}.jsonl`);
    const verdictFile = join(wtAiSdlc, 'verdicts', `${actual.agent}-${state.taskIdLower}.json`);
    if (!ctx.exists(transcript) || !ctx.exists(verdictFile)) {
      const msg = `Step 7c: transcript or verdict missing for ${sp.agent} after persistence; leaf not emitted`;
      if (!v5Legacy) return { ok: false, reason: msg };
      warnings.push(`${msg} (AI_SDLC_V5_LEGACY=1: v5 needs no leaves)`);
      continue;
    }
    const emit = await ctx.runner(
      'node',
      [
        join(ctx.cliBinDir, 'cli-attestation.mjs'),
        'emit-leaf',
        '--repo-root',
        state.worktreePath,
        '--task-id',
        state.taskId,
        '--reviewer',
        actual.agent,
        '--transcript-path',
        transcript,
        '--verdict-path',
        verdictFile,
        '--head-sha',
        review.headSha,
        '--harness',
        actual.harness,
        '--model',
        actual.leafModel,
        '--nonce',
        review.nonce,
        '--iteration',
        String(state.iteration),
      ],
      { cwd: ctx.workDir, allowFailure: true },
    );
    // RFC-0061 OQ-6: the tier emit-leaf derived (verdict-class.ts, run once) is read, not recomputed.
    const tierMatch = /independenceTier=(none|attested|isolated)\b/.exec(
      `${emit.stdout}\n${emit.stderr}`,
    );
    if (tierMatch) tiers[actual.agent] = tierMatch[1] as IndependenceTier;
    if (emit.code !== 0) {
      const msg = `Step 7c: emit-leaf for ${sp.agent} exited non-zero (${emit.stderr.trim()})`;
      if (!v5Legacy) return { ok: false, reason: msg };
      warnings.push(`${msg} (AI_SDLC_V5_LEGACY=1: v5 needs no leaves)`);
    }
  }

  // AISDLC-1674: the reissued record holds the earlier approvals beside this round's. A reviewer
  // that ran in this round speaks for itself.
  const bare = (name: string): string => name.replace(/-codex$/, '');
  const ranNow = new Set(review.spawned.map((sp) => bare(sp.reviewer)));
  for (const h of review.held ?? []) {
    if (ranNow.has(bare(h.name))) continue;
    tiers[h.name] = h.independenceTier;
    verdicts.push({
      agentId: h.name,
      harness: h.harness,
      approved: true,
      findings: [],
      summary: `Held by the verdict record of ${review.headSha}; not run in this round.`,
    });
  }

  const verdict = await aggregateRound(verdicts, review.harnessNote);
  await attachVerdictRecordDraft(ctx, state, verdict, tiers);
  // A staged round (RFC-0052) covers correctness through its synthesizer, not a named reviewer.
  const sets: CoverageSets = { ran: [], required: [], requirement: '' };
  const missing = review.staged ? [] : await enforceReviewerCoverage(ctx, state, verdict, sets);
  if (missing.length > 0)
    warnings.push(
      `coverage short: ran ${sets.ran.join(', ') || 'none'}; required ${sets.required.join(', ')} (${sets.requirement}); ` +
        `missing ${missing.join(', ')}; not approved`,
    );
  if (review.staged?.verdict) verdict.stagedAdvisory = review.staged.verdict;
  writeRunFile(ctx, 'aggregate.json', JSON.stringify(verdict, null, 2));
  return { ok: true, verdict, warnings };
}

/**
 * AISDLC-1471: the changed-path list the coverage gate classifies. It is the list Step 7 read for
 * this round (`state.review.reviewedPaths`), so the gate requires the set for the diff the
 * reviewers saw. Only when HEAD has moved since Step 7 is the list read again, through Step 7's
 * own helper (same fully qualified base ref, flags and worktree). An unreadable HEAD (a stale
 * `worktreePath`) cannot show a move, so the reviewed list stands. `securityAlways` (AISDLC-1468)
 * is Step 7's base-branch read when it recorded one, else read here from the same fully qualified
 * base ref (fails closed).
 */
export async function gateChangedPaths(
  ctx: NextStepContext,
  state: NextStepState,
): Promise<ReviewedPaths & { securityAlways: boolean }> {
  const reviewed = state.review?.reviewedPaths;
  const base = reviewBaseRef(ctx.workDir);
  const securityAlways = async (): Promise<boolean> =>
    reviewed?.securityAlways ??
    (await securityReviewAlwaysAt(ctx.runner, state.worktreePath, base));
  // AISDLC-1473: the configured `reviewerSet: three` (env, then base-branch config). It can only
  // add reviewers to what Step 7 recorded.
  const requireThree = async (): Promise<boolean> =>
    reviewed?.requireThree === true ||
    (await reviewerSetThreeAt(ctx.runner, state.worktreePath, base, ctx.env));
  const head = await ctx.runner('git', ['rev-parse', 'HEAD'], {
    cwd: state.worktreePath,
    allowFailure: true,
  });
  const current = head.code === 0 ? head.stdout.trim() : '';
  if (reviewed && reviewed.headSha !== '' && (current === '' || current === reviewed.headSha)) {
    return {
      ...reviewed,
      requireThree: await requireThree(),
      securityAlways: await securityAlways(),
    };
  }
  const paths = await readReviewChangedFiles(ctx.runner, state.worktreePath, base);
  return {
    headSha: current,
    paths,
    requireThree: await requireThree(),
    securityAlways: await securityAlways(),
  };
}

/**
 * RFC-0061 Phase 1 (Step 8): on APPROVED, attach the verdict record draft. The reviewer set the
 * policy requires is computed by the shared coverage rule over the paths Step 7 classified
 * ({@link gateChangedPaths}). Never throws: the v6 envelope path still gates during the shadow phase.
 */
export async function attachVerdictRecordDraft(
  ctx: NextStepContext,
  state: NextStepState,
  verdict: AggregatedVerdict,
  tiers: Readonly<Record<string, IndependenceTier>> = {},
): Promise<void> {
  if (!verdict.approved) return;
  try {
    const { paths, requireThree, securityAlways } = await gateChangedPaths(ctx, state);
    const draft = buildVerdictRecordDraft(verdict, {
      changedPaths: paths,
      requireThree,
      securityAlways,
      tiers,
    });
    if (draft) {
      draft.coverage = { ...draft.coverage, paths };
      verdict.verdictRecordDraft = draft;
    }
  } catch (err) {
    ctx.logger.warn(`verdict record draft not built (non-fatal): ${(err as Error).message}`);
  }
}

/**
 * Aggregate one round's verdicts. An empty list (the classifier selected no
 * reviewer for an empty diff) is APPROVED with zero findings; the generic
 * aggregator would otherwise read "no approvals" as a rejection.
 */
export async function aggregateRound(
  verdicts: ReviewerVerdict[],
  harnessNote: string,
): Promise<AggregatedVerdict> {
  if (verdicts.length === 0) return approvedWithoutReviewers(harnessNote);
  return aggregateVerdicts({ verdicts, harnessNote });
}

/**
 * AISDLC-1197: an aggregate whose approvals leave the required reviewer set uncovered is not
 * approved. Build the draft when missing (resumed rounds skip finalizeReview), and when
 * `coverage.satisfied` is false turn the verdict into CHANGES_REQUESTED naming the missing
 * roles, so the round iterates instead of shipping a verdict the gate will refuse.
 * Returns the missing roles (empty when covered).
 */
export interface CoverageSets {
  /** Reviewers whose verdicts were in the aggregate. */
  ran: string[];
  /** Reviewers the coverage rule requires for the touched paths. */
  required: string[];
  /** AISDLC-1471: why that set was required (classifier reason and the paths it read). */
  requirement: string;
}

export async function enforceReviewerCoverage(
  ctx: NextStepContext,
  state: NextStepState,
  verdict: AggregatedVerdict,
  sets?: CoverageSets,
): Promise<string[]> {
  // A round with no reviewers selected (empty diff) is approved by construction.
  if (!verdict.approved || verdict.verdicts.length === 0) return [];
  if (!verdict.verdictRecordDraft) await attachVerdictRecordDraft(ctx, state, verdict);
  const draft = verdict.verdictRecordDraft;
  if (!draft || draft.coverage.satisfied) return [];
  // AISDLC-1473: the same role predicate that set `coverage.satisfied`.
  const missing = coverageMissing(
    draft.coverage.required,
    draft.reviewers.filter((r) => r.verdict === 'approved').map((r) => r.name),
  );
  if (missing.length === 0) return [];
  if (sets) {
    sets.ran = verdict.verdicts.map((v) => v.agentId);
    sets.required = [...draft.coverage.required];
    sets.requirement = describeRequirement(draft.coverage);
  }
  const message =
    `required reviewers did not approve this head: missing ${missing.join(', ')}; ` +
    `required ${draft.coverage.required.join(', ')} (${describeRequirement(draft.coverage)}); ` +
    'run them before approval';
  verdict.approved = false;
  verdict.decision = 'CHANGES_REQUESTED';
  verdict.counts = { ...verdict.counts, critical: verdict.counts.critical + 1 };
  verdict.verdicts = [
    ...verdict.verdicts,
    {
      agentId: 'coverage-gate',
      harness: DEFAULT_HARNESS,
      approved: false,
      findings: [{ severity: 'critical', message }],
      summary: message,
    },
  ];
  verdict.summary = `${verdict.summary}\nVerdict: CHANGES_REQUESTED - ${message}`;
  delete verdict.verdictRecordDraft;
  return missing;
}

const LISTED_PATHS = 10;

/** AISDLC-1471: the classifier reason and the paths it classified, for a refusal message. */
export function describeRequirement(coverage: {
  reason?: string;
  paths?: readonly string[] | null;
}): string {
  const reason = `reason: ${coverage.reason ?? 'unknown'}`;
  const paths = coverage.paths;
  if (paths === undefined) return reason;
  if (paths === null) return `${reason}; paths: unreadable`;
  if (paths.length === 0) return `${reason}; paths: none`;
  const more = paths.length > LISTED_PATHS ? `, ... (${paths.length} total)` : '';
  return `${reason}; paths: ${paths.slice(0, LISTED_PATHS).join(', ')}${more}`;
}
