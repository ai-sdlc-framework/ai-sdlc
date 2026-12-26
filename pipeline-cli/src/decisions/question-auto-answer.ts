/**
 * `operator-question.auto-answer` around the judgment runtime (AISDLC-1445,
 * RFC-0049 section 5 Group D, OQ-8 to OQ-10):
 *
 *  - {@link autoAnswerEnforceGuard}: the conditions the runtime checks before it
 *    lets this judgment `enforce` (planner session, a digest delivered in the
 *    last 26 hours, no veto-rate demotion). Any failed condition yields `shadow`
 *    with the reason logged;
 *  - {@link recordAutoAnswer}: an enforced answer becomes a class (a) Decision
 *    Catalog record answered `--by judgment:<provider>@<model>`, so
 *    `cli-decisions answer DEC-NNNN <other option>` reverses it;
 *  - {@link buildAutoAnswerCorpus}: joins the shadow predictions in the judgment
 *    log to the operator's answers in the question-gate log by `questionId`,
 *    giving the JSONL `cli-judgment eval --corpus` reads.
 *
 * @module decisions/question-auto-answer
 */

import {
  FREE_TEXT_LABEL,
  OPERATOR_QUESTION_AUTO_ANSWER_ID,
  type JudgmentAnswer,
  type JudgmentLogEntry,
  type PromotionRecord,
} from '@ai-sdlc/reference';

import { now as clockNow } from '../clock.js';
import type { DecisionEvent, OperatorAnsweredEvent } from './decision-record.js';
import {
  DIGEST_FRESH_HOURS,
  QUESTION_GATE_CONTEXT_PREFIX,
  type GateLogRecord,
} from './digest-delivery.js';
import {
  appendDecisionEvent,
  makeDecisionOpenedEvent,
  makeOperatorAnsweredEvent,
  nextDecisionId,
  withEventLogLock,
} from './event-log.js';

/** Veto-rate demotion (OQ-8): more than this many reversals in the window demotes. */
export const VETO_MAX_REVERSALS = 2;
/** The number of most recent enforced answers the veto rate is measured over. */
export const VETO_WINDOW = 20;
/** Labels younger than this are not scored (OQ-8). */
export const LABEL_MIN_AGE_DAYS = 28;

const DAY_MS = 86_400_000;

// ── Enforce guard ────────────────────────────────────────────────────────────

/** One enforced answer and whether a later answer on its record chose another option. */
export interface EnforcedAnswer {
  decisionId: string;
  ts: string;
  chosenOptionId: string;
  reversed: boolean;
}

/**
 * Enforced answers in the event log, oldest first: the first `operator-answered`
 * event of a decision whose `by` is `judgment:...`. It counts as reversed when a
 * later `operator-answered` event on the same decision chose another option.
 */
export function enforcedAutoAnswers(events: readonly DecisionEvent[]): EnforcedAnswer[] {
  const byDecision = new Map<string, OperatorAnsweredEvent[]>();
  for (const ev of events) {
    if (ev.type !== 'operator-answered') continue;
    const list = byDecision.get(ev.decisionId) ?? [];
    list.push(ev as OperatorAnsweredEvent);
    byDecision.set(ev.decisionId, list);
  }
  const out: EnforcedAnswer[] = [];
  for (const [decisionId, list] of byDecision) {
    const sorted = [...list].sort((a, b) => a.ts.localeCompare(b.ts));
    const first = sorted[0]!;
    if (!(first.by ?? '').startsWith('judgment:')) continue;
    out.push({
      decisionId,
      ts: first.ts,
      chosenOptionId: first.chosenOptionId,
      reversed: sorted.slice(1).some((e) => e.chosenOptionId !== first.chosenOptionId),
    });
  }
  return out.sort((a, b) => a.ts.localeCompare(b.ts));
}

/** The promotion date of a record as epoch ms, or null when it carries none. */
function promotedAtMs(promotion: PromotionRecord | undefined): number | null {
  const raw = promotion?.promotedAt as unknown;
  const ms =
    raw instanceof Date ? raw.getTime() : typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  return Number.isNaN(ms) ? null : ms;
}

/**
 * True when more than {@link VETO_MAX_REVERSALS} of the last {@link VETO_WINDOW}
 * enforced answers since the promotion record was written were reversed. A new
 * promotion record (a later `promotedAt`) starts the count again.
 */
export function vetoRateDemoted(
  events: readonly DecisionEvent[],
  promotion: PromotionRecord | undefined,
): boolean {
  const since = promotedAtMs(promotion);
  const answers = enforcedAutoAnswers(events).filter(
    (a) => since === null || Date.parse(a.ts) >= since,
  );
  const window = answers.slice(-VETO_WINDOW);
  return window.filter((a) => a.reversed).length > VETO_MAX_REVERSALS;
}

export interface EnforceGuardDeps {
  env: Record<string, string | undefined>;
  /** When the last operator digest was delivered (AISDLC-1446), or null. */
  lastDeliveryAt: () => string | null;
  /** The decision event log. */
  readEvents: () => readonly DecisionEvent[];
  now: () => Date;
}

/**
 * The runtime's `enforceGuard` for this judgment: the reason it must run as
 * `shadow`, or undefined. Checked in order: the session role (OQ-10), the
 * digest freshness (OQ-9), the veto rate (OQ-8).
 */
export function autoAnswerEnforceGuard(deps: EnforceGuardDeps) {
  return (info: { promotion?: PromotionRecord }): string | undefined => {
    if (deps.env.AI_SDLC_HIERARCHY_ROLE !== 'planner') return 'not-planner-session';
    const at = deps.lastDeliveryAt();
    const atMs = at ? Date.parse(at) : Number.NaN;
    if (Number.isNaN(atMs) || deps.now().getTime() - atMs > DIGEST_FRESH_HOURS * 3_600_000) {
      return 'digest-not-delivered';
    }
    if (vetoRateDemoted(deps.readEvents(), info.promotion)) return 'veto-rate-demoted';
    return undefined;
  };
}

// ── Decision record of an enforced answer ────────────────────────────────────

export interface AutoAnswerRecordInput {
  workDir: string;
  questionId: string;
  question: string;
  /** The question's options as the operator saw them (label, description). */
  options: ReadonlyArray<{ id: string; description: string }>;
  /** Index of the chosen option in `options`. */
  chosenIndex: number;
  probability: number;
  /** `<provider>@<model>`. */
  providerModelKey: string;
  recommendedOptionId?: string | null;
  sessionName?: string;
  now?: Date;
}

/** Option ids of an auto-answer record: `option-1` ... (a label is not a valid id). */
const recordOptionId = (i: number): string => `option-${i + 1}`;

/**
 * Write an enforced answer as a class (a) decision: one `decision-opened` and
 * one `operator-answered` event by `judgment:<provider>@<model>`, the
 * probability in the rationale. Returns the decision id. Throws when the log
 * cannot be written; the caller then asks the operator instead.
 */
export function recordAutoAnswer(input: AutoAnswerRecordInput): string {
  if (!input.options[input.chosenIndex]) throw new Error('chosen option out of range');
  const options = input.options.map((o, i) => ({
    id: recordOptionId(i),
    description: o.description ? `${o.id}: ${o.description}` : o.id,
  }));
  const recIndex = input.options.findIndex((o) => o.id === input.recommendedOptionId);
  const now = input.now ?? clockNow();
  const opts = { workDir: input.workDir };
  return withEventLogLock(opts, () => {
    const decisionId = nextDecisionId(opts);
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId,
        source: 'ad-hoc',
        scope: 'operator-question',
        summary: input.question,
        body:
          'Class: (a)\n\nAnswered in place by the operator-question.auto-answer judgment ' +
          '(RFC-0049 section 5 Group D). Reverse it with `cli-decisions answer ' +
          `${decisionId} <other option>\`.`,
        reversible: true,
        options,
        // The session's own recommendation, else the option the judgment chose.
        recommendedOptionId: recordOptionId(recIndex >= 0 ? recIndex : input.chosenIndex),
        recommendationReason:
          recIndex >= 0
            ? 'The session that asked recommended it.'
            : `The judgment chose it with probability ${input.probability.toFixed(4)}.`,
        contextRef: `${QUESTION_GATE_CONTEXT_PREFIX}${input.questionId}`,
        by: `judgment:${input.providerModelKey}`,
        now,
      }),
      opts,
    );
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        decisionId,
        chosenOptionId: recordOptionId(input.chosenIndex),
        rationale: `auto-answered by ${OPERATOR_QUESTION_AUTO_ANSWER_ID}, probability ${input.probability.toFixed(4)}`,
        contextRef: `${QUESTION_GATE_CONTEXT_PREFIX}${input.questionId}`,
        ...(input.sessionName ? { surfacingAgent: input.sessionName } : {}),
        by: `judgment:${input.providerModelKey}`,
        now,
      }),
      opts,
    );
    return decisionId;
  });
}

// ── Corpus export ────────────────────────────────────────────────────────────

/** A `labelled` record the AISDLC-1445 PostToolUse hook appends to the gate log. */
export interface GateLabelRecord extends GateLogRecord {
  check: 'label';
  outcome: 'labelled' | 'unlabelled';
  questionCount?: number;
  questionIndex?: number;
  label?: string | null;
  freeText?: boolean;
  deviation?: boolean;
  optionLabels?: string[];
  recommendedOptionId?: string | null;
}

/** One eval row: the prediction's answers, the operator's answer, and when it was labelled. */
export interface AutoAnswerCorpusRow {
  questionId: string;
  labelledAt: string;
  deviation: boolean;
  input: {
    question: string;
    options: { id: string; description: string }[];
    recommendedOptionId: string | null;
  };
  label: string;
  answers: Record<string, JudgmentAnswer>;
}

export interface AutoAnswerCorpus {
  rows: AutoAnswerCorpusRow[];
  /** Shadow predictions with answers. */
  predictions: number;
  /** Joined pairs left out because the label is younger than the minimum age. */
  tooYoung: number;
  /** Predictions whose question was dismissed, or never labelled. */
  unlabelled: number;
}

const isLabelRecord = (r: GateLogRecord): r is GateLabelRecord =>
  (r as GateLabelRecord).check === 'label' && typeof r.questionId === 'string';

/**
 * Join shadow predictions to operator labels by `questionId`. Only single-question
 * calls are joined (a prediction is made for one question). A free-text answer
 * becomes {@link FREE_TEXT_LABEL}. Labels younger than `minAgeDays` are counted
 * in `tooYoung` and left out.
 */
export function buildAutoAnswerCorpus(opts: {
  predictions: readonly JudgmentLogEntry[];
  gate: readonly GateLogRecord[];
  now: Date;
  minAgeDays?: number;
}): AutoAnswerCorpus {
  const minAge = (opts.minAgeDays ?? LABEL_MIN_AGE_DAYS) * DAY_MS;
  const labels = new Map<string, GateLabelRecord>();
  for (const r of opts.gate) {
    if (isLabelRecord(r) && (r.questionCount ?? 1) === 1) labels.set(r.questionId!, r);
  }
  const preds = new Map<string, JudgmentLogEntry>();
  for (const e of opts.predictions) {
    if (e.judgmentId === OPERATOR_QUESTION_AUTO_ANSWER_ID && e.subjectId && e.answers) {
      if (!preds.has(e.subjectId)) preds.set(e.subjectId, e);
    }
  }
  const out: AutoAnswerCorpus = { rows: [], predictions: preds.size, tooYoung: 0, unlabelled: 0 };
  for (const [questionId, e] of preds) {
    const l = labels.get(questionId);
    if (!l || l.outcome !== 'labelled' || !Array.isArray(l.optionLabels)) {
      out.unlabelled += 1;
      continue;
    }
    if (opts.now.getTime() - Date.parse(l.ts) < minAge) {
      out.tooYoung += 1;
      continue;
    }
    const label = l.freeText ? FREE_TEXT_LABEL : (l.label ?? FREE_TEXT_LABEL);
    out.rows.push({
      questionId,
      labelledAt: l.ts,
      deviation: l.deviation === true,
      input: {
        question: l.questionHead ?? '',
        options: l.optionLabels.map((id) => ({ id, description: '' })),
        recommendedOptionId: l.recommendedOptionId ?? null,
      },
      label,
      answers: e.answers!,
    });
  }
  return out;
}

/** The corpus as eval JSONL. */
export function autoAnswerCorpusJsonl(corpus: AutoAnswerCorpus): string {
  return corpus.rows.map((r) => JSON.stringify(r)).join('\n') + (corpus.rows.length ? '\n' : '');
}
