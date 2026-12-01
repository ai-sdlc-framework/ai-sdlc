/**
 * `operator-question.auto-answer` (RFC-0049 section 5 Group D, amendment of
 * 2026-11-26; AISDLC-1445): may a question a session is about to put to the
 * operator be answered in place with one of its own options?
 *
 * One Choice over the question's options plus `none-of-these`. `none-of-these`,
 * a low-confidence answer and any answer on untrusted work all escalate to the
 * operator, which is the incumbent: the question is asked as today. Answering
 * is the permissive outcome, so the definition is `relax`.
 *
 * Two kinds of question are never sent to the provider (`precheck`): a question
 * carrying a class-(c) marker and an RFC Open Question. Both flags are computed
 * by the AISDLC-1443 question gate with its exported detectors
 * (`classCMarkers`, `isRfcOpenQuestion` in `ai-sdlc-plugin/hooks/lib/question-gate.js`)
 * and passed in; this module keeps no second copy of either detector.
 *
 * Promotion needs more than the `relax` corpus bar (OQ-8): a deviation set of at
 * least 20 labels, where the operator did not pick the recommended option or
 * answered in free text, scored at 80% or better, counting only labels at least
 * 28 days old. The runtime also refuses `enforce` unless the caller's guard
 * clears it (`requiresEnforceGuard`: planner session, a delivered digest, no
 * veto-rate demotion; OQ-9, OQ-10).
 */

import type { JudgmentDefinition } from '../definition.js';
import type { JsonValue, JudgmentQuestion } from '../types.js';
import { choiceAnswer, thresholdOf } from './common.js';

export const OPERATOR_QUESTION_AUTO_ANSWER_ID = 'operator-question.auto-answer';

/** The choice that means "ask the operator". */
export const NONE_OF_THESE = 'none-of-these';

/** Corpus label of a free-text ("Other") operator answer: a deviation with the label unknown. */
export const FREE_TEXT_LABEL = '<free-text>';

/** Minimum probability of the chosen option before the judgment answers. */
export const AUTO_ANSWER_DEFAULT_THRESHOLD = 0.95;

/** Most options an AskUserQuestion question carries. */
export const AUTO_ANSWER_MAX_OPTIONS = 4;

export interface OperatorQuestionInput {
  /** The question text. */
  question: string;
  header?: string;
  /** The question's own options; `id` is the option label as the operator sees it. */
  options: ReadonlyArray<{ id: string; description: string }>;
  /** The option the session marked `(Recommended)` (AISDLC-1447), or null. */
  recommendedOptionId?: string | null;
  /** Recent session text, already selected by the caller to fit the state budget. */
  context?: string;
  /** Decision records the question gate shortlisted as related. */
  decisions?: ReadonlyArray<{ id: string; summary: string }>;
  /** Class-(c) markers the gate found (`classCMarkers`); any marker excludes the question. */
  classCMarkers?: readonly string[];
  /** The gate's `isRfcOpenQuestion` verdict; true excludes the question. */
  rfcOpenQuestion?: boolean;
}

export interface AutoAnswerDecision {
  /** The choice key, `option-<n>` (1-based). */
  option: string;
  /** The option label; absent when the input is not available (log replay). */
  optionId?: string;
  probability: number;
}

const optionKey = (i: number): string => `option-${i + 1}`;

function validOptions(input: OperatorQuestionInput): boolean {
  return (
    Array.isArray(input.options) &&
    input.options.length >= 2 &&
    input.options.length <= AUTO_ANSWER_MAX_OPTIONS
  );
}

export const operatorQuestionAutoAnswerDefinition: JudgmentDefinition<
  OperatorQuestionInput,
  AutoAnswerDecision
> = {
  id: OPERATOR_QUESTION_AUTO_ANSWER_ID,
  version: 1,
  // The question and the session context are agent output (RFC section 5 Group D).
  egressClass: 'agent-output',
  direction: 'bidirectional',
  riskClass: 'relax',
  // An answered question stands in for an operator decision; it reduces review.
  reducesReview: true,
  reducingOutcomes: ['answer'],
  requiresEnforceGuard: true,
  deviationBar: { minN: 20, minAccuracy: 0.8 },
  labelMinAgeDays: 28,
  precheck(input) {
    if (!input || typeof input.question !== 'string' || input.question.trim() === '') {
      return 'no-question';
    }
    if (input.classCMarkers && input.classCMarkers.length > 0) return 'excluded:class-c';
    if (input.rfcOpenQuestion === true) return 'excluded:rfc-open-question';
    if (!validOptions(input)) return 'unsupported-options';
    return undefined;
  },
  buildState(input): JsonValue {
    return {
      question: input.question,
      header: input.header ?? '',
      options: input.options.map((o) => ({ label: o.id, description: o.description })),
      context: input.context ?? '',
      decisions: (input.decisions ?? []).map((d) => ({ id: d.id, summary: d.summary })),
    };
  },
  questions(input): Record<string, JudgmentQuestion> {
    const options: Record<string, string> = {};
    (input.options ?? []).forEach((o, i) => {
      options[optionKey(i)] = o.description ? `${o.id}: ${o.description}` : o.id;
    });
    options[NONE_OF_THESE] =
      'None of these: the operator would choose differently, the answer depends on something only the operator knows, or the state does not say enough to tell.';
    return {
      answer: {
        type: 'choice',
        instructions:
          'The state is a question a session is about to ask its operator, with its options, the recent session context and related decision records. ' +
          'Pick the option the operator would choose. Pick none-of-these unless the state makes the operator choice clear.',
        options,
      },
    };
  },
  compose(answers, input, thresholds, ctx) {
    const a = choiceAnswer(answers, 'answer');
    if (!a) return { kind: 'abstain', reason: 'missing-answer' };
    if (a.choice === NONE_OF_THESE) {
      return { kind: 'escalate', to: 'operator', reason: NONE_OF_THESE };
    }
    const m = /^option-(\d+)$/.exec(a.choice);
    if (!m) return { kind: 'abstain', reason: 'missing-answer' };
    const index = Number(m[1]) - 1;
    const p = a.probabilities[a.choice] ?? 0;
    if (p < thresholdOf(thresholds, 'answer', AUTO_ANSWER_DEFAULT_THRESHOLD)) {
      return { kind: 'escalate', to: 'operator', reason: 'low-confidence' };
    }
    if (!ctx.permissiveAllowed) {
      return { kind: 'escalate', to: 'operator', reason: 'answer-not-permitted' };
    }
    const options = input?.options;
    if (options && !options[index]) return { kind: 'abstain', reason: 'missing-answer' };
    return {
      kind: 'act',
      decision: {
        option: a.choice,
        ...(options ? { optionId: options[index].id } : {}),
        probability: p,
      },
    };
  },
  /** The label is the operator's option label, or {@link FREE_TEXT_LABEL}, which never agrees. */
  agrees(decision, label) {
    return (
      typeof label === 'string' &&
      label !== FREE_TEXT_LABEL &&
      decision.optionId !== undefined &&
      decision.optionId === label
    );
  },
  /** A free-text answer, or an answer other than the recommended option (OQ-8). */
  isDeviation(input, label) {
    if (label === FREE_TEXT_LABEL) return true;
    const rec = input?.recommendedOptionId;
    return typeof rec === 'string' && rec !== '' && label !== rec;
  },
};
