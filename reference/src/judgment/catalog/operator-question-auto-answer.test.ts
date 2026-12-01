/**
 * `operator-question.auto-answer` (AISDLC-1445): the definition, its exclusions
 * (no provider request), the runtime enforce guard and the OQ-8 promotion bar.
 */

import { describe, expect, it } from 'vitest';
import { FakeJudgmentProvider } from '../fake-provider.js';
import { resolveJudgmentConfig, type PromotionRecord } from '../config.js';
import {
  evaluateJudgment,
  promotionSatisfies,
  type JudgmentEvaluationRecord,
} from '../evaluate.js';
import { getJudgmentDefinition, validateJudgmentDefinitionSafety } from '../catalog.js';
import type { JudgmentAnswer } from '../types.js';
import {
  FREE_TEXT_LABEL,
  NONE_OF_THESE,
  OPERATOR_QUESTION_AUTO_ANSWER_ID,
  operatorQuestionAutoAnswerDefinition as def,
  type OperatorQuestionInput,
} from './operator-question-auto-answer.js';
import './index.js';

const INPUT: OperatorQuestionInput = {
  question: 'Which layout should the report use?',
  header: 'Layout',
  options: [
    { id: 'One page (Recommended)', description: 'Everything on one page.' },
    { id: 'Tabs', description: 'One tab per section.' },
  ],
  recommendedOptionId: 'One page (Recommended)',
};

const choice = (c: string, p: number): Extract<JudgmentAnswer, { type: 'choice' }> => ({
  type: 'choice',
  choice: c,
  probabilities: {
    'option-1': c === 'option-1' ? p : 1 - p,
    'option-2': c === 'option-2' ? p : 1 - p,
    [NONE_OF_THESE]: 0,
  },
  confidence: p,
});

const KEY = 'fake@fake-1';
const PROMOTED: PromotionRecord = {
  path: 'corpus',
  n: 60,
  actBandPrecision: 0.97,
  deviationN: 22,
  deviationAccuracy: 0.86,
  promotedAt: '2026-11-01',
};

function config(mode: 'shadow' | 'enforce', promotion: PromotionRecord | undefined = PROMOTED) {
  return resolveJudgmentConfig({
    spec: {
      provider: 'fake',
      model: 'fake-1',
      egress: { allow: ['agent-output'] },
      judgments: {
        [OPERATOR_QUESTION_AUTO_ANSWER_ID]: {
          mode,
          thresholds: { [KEY]: { answer: 0.9 } },
          promotion: promotion ? { [KEY]: promotion } : {},
        },
      },
    },
  });
}

function provider(answer: JudgmentAnswer = choice('option-1', 0.97)) {
  return new FakeJudgmentProvider().script('answer', answer);
}

async function run(
  input: OperatorQuestionInput,
  opts: {
    mode?: 'shadow' | 'enforce';
    promotion?: PromotionRecord;
    guard?: () => string | undefined;
    p?: FakeJudgmentProvider;
    sourceKind?: string;
  } = {},
) {
  const p = opts.p ?? provider();
  let rec: JudgmentEvaluationRecord | undefined;
  const outcome = await evaluateJudgment(def, input, {
    config: config(opts.mode ?? 'shadow', opts.promotion),
    getProvider: () => p,
    sourceKind: opts.sourceKind ?? 'backlog',
    subjectId: 'q-123',
    ...(opts.guard ? { enforceGuard: opts.guard } : {}),
    sinks: [{ record: (r) => void (rec = r) }],
  });
  return { outcome, rec: rec!, p };
}

describe('operator-question.auto-answer definition', () => {
  it('is a registered relax, bidirectional, agent-output judgment with none-of-these', () => {
    expect(getJudgmentDefinition(OPERATOR_QUESTION_AUTO_ANSWER_ID)).toBeDefined();
    expect(validateJudgmentDefinitionSafety(def)).toBeUndefined();
    expect(def.riskClass).toBe('relax');
    expect(def.direction).toBe('bidirectional');
    expect(def.egressClass).toBe('agent-output');
    const q = def.questions(INPUT).answer;
    expect(q.type).toBe('choice');
    expect(Object.keys((q as { options: object }).options)).toEqual([
      'option-1',
      'option-2',
      NONE_OF_THESE,
    ]);
    expect(def.buildState(INPUT)).toMatchObject({ question: INPUT.question, context: '' });
  });

  it('compose is pure and maps the choice back to the option label', () => {
    const ctx = { permissiveAllowed: true };
    const a = { answer: choice('option-2', 0.97) };
    const first = def.compose(a, INPUT, {}, ctx);
    expect(first).toEqual({
      kind: 'act',
      decision: { option: 'option-2', optionId: 'Tabs', probability: 0.97 },
    });
    expect(def.compose(a, INPUT, {}, ctx)).toEqual(first);
    expect(def.compose({ answer: choice(NONE_OF_THESE, 0.9) }, INPUT, {}, ctx)).toMatchObject({
      kind: 'escalate',
      reason: NONE_OF_THESE,
    });
    expect(def.compose({ answer: choice('option-1', 0.8) }, INPUT, {}, ctx)).toMatchObject({
      kind: 'escalate',
      reason: 'low-confidence',
    });
    expect(def.compose(a, INPUT, {}, { permissiveAllowed: false })).toMatchObject({
      kind: 'escalate',
      reason: 'answer-not-permitted',
    });
    expect(def.compose({}, INPUT, {}, ctx)).toMatchObject({ kind: 'abstain' });
    expect(
      def.compose({ answer: { ...choice('option-1', 0.97), choice: 'bogus' } }, INPUT, {}, ctx),
    ).toMatchObject({ kind: 'abstain' });
    expect(
      def.compose(
        { answer: { ...choice('option-3', 0.97), probabilities: { 'option-3': 0.97 } } },
        INPUT,
        {},
        ctx,
      ),
    ).toMatchObject({
      kind: 'abstain',
    });
    // Replay without the input still composes, without the label.
    expect(def.compose(a, undefined as unknown as OperatorQuestionInput, {}, ctx)).toEqual({
      kind: 'act',
      decision: { option: 'option-2', probability: 0.97 },
    });
  });

  it('agrees only with the same option label and never with a free-text answer', () => {
    const d = { option: 'option-2', optionId: 'Tabs', probability: 0.97 };
    expect(def.agrees!(d, 'Tabs')).toBe(true);
    expect(def.agrees!(d, 'One page (Recommended)')).toBe(false);
    expect(def.agrees!(d, FREE_TEXT_LABEL)).toBe(false);
    expect(def.agrees!({ option: 'option-2', probability: 1 }, 'Tabs')).toBe(false);
  });

  it('counts free text and non-recommended answers as deviations', () => {
    expect(def.isDeviation!(INPUT, FREE_TEXT_LABEL)).toBe(true);
    expect(def.isDeviation!(INPUT, 'Tabs')).toBe(true);
    expect(def.isDeviation!(INPUT, 'One page (Recommended)')).toBe(false);
    expect(def.isDeviation!({ ...INPUT, recommendedOptionId: null }, 'Tabs')).toBe(false);
  });
});

describe('exclusions run before any provider call', () => {
  it.each([
    [{ ...INPUT, classCMarkers: ['money'] }, 'excluded:class-c'],
    [{ ...INPUT, rfcOpenQuestion: true }, 'excluded:rfc-open-question'],
    [{ ...INPUT, options: INPUT.options.slice(0, 1) }, 'unsupported-options'],
    [{ ...INPUT, question: ' ' }, 'no-question'],
  ])('abstains with no request made (%#)', async (input, reason) => {
    const { outcome, p, rec } = await run(input, { mode: 'enforce', guard: () => undefined });
    expect(outcome).toEqual({ kind: 'abstain', reason });
    expect(p.requests).toHaveLength(0);
    expect(rec.called).toBe(false);
  });
});

describe('runtime modes', () => {
  it('shadow: the caller gets abstain(shadow), the answers and the subject id are logged', async () => {
    const { outcome, rec, p } = await run(INPUT);
    expect(outcome).toEqual({ kind: 'abstain', reason: 'shadow' });
    expect(p.requests).toHaveLength(1);
    expect(rec.subjectId).toBe('q-123');
    expect(rec.answers?.answer).toBeDefined();
  });

  it('enforce without a guard runs as shadow (enforce-guard-missing)', async () => {
    const { outcome, rec } = await run(INPUT, { mode: 'enforce' });
    expect(outcome).toEqual({ kind: 'abstain', reason: 'shadow' });
    expect(rec.downgradeReason).toBe('enforce-guard-missing');
  });

  it('enforce with a guard that names a reason runs as shadow with that reason', async () => {
    for (const reason of ['not-planner-session', 'digest-not-delivered', 'veto-rate-demoted']) {
      const { outcome, rec } = await run(INPUT, { mode: 'enforce', guard: () => reason });
      expect(outcome).toEqual({ kind: 'abstain', reason: 'shadow' });
      expect(rec.downgradeReason).toBe(reason);
      expect(rec.configuredMode).toBe('enforce');
    }
    const thrown = await run(INPUT, {
      mode: 'enforce',
      guard: () => {
        throw new Error('boom');
      },
    });
    expect(thrown.rec.downgradeReason).toBe('enforce-guard-error');
  });

  it('enforce with the guard clear and a full promotion record answers', async () => {
    const { outcome, rec } = await run(INPUT, { mode: 'enforce', guard: () => undefined });
    expect(outcome).toEqual({
      kind: 'act',
      decision: { option: 'option-1', optionId: 'One page (Recommended)', probability: 0.97 },
    });
    expect(rec.mode).toBe('enforce');
  });

  it('enforce with a promotion record lacking the deviation test runs as shadow', async () => {
    const { rec } = await run(INPUT, {
      mode: 'enforce',
      promotion: { path: 'corpus', n: 60, actBandPrecision: 0.97 },
      guard: () => undefined,
    });
    expect(rec.downgradeReason).toBe('no-promotion');
  });

  it('untrusted work never gets an answer', async () => {
    const { outcome } = await run(INPUT, {
      mode: 'enforce',
      guard: () => undefined,
      sourceKind: 'untrusted-external',
    });
    expect(outcome).toMatchObject({ kind: 'escalate', reason: 'answer-not-permitted' });
  });
});

describe('promotion bar with a deviation test (OQ-8)', () => {
  const bar = def.deviationBar;
  it('needs n, precision and the deviation set', () => {
    expect(promotionSatisfies('relax', PROMOTED, bar)).toBe(true);
    expect(promotionSatisfies('relax', { ...PROMOTED, deviationN: 19 }, bar)).toBe(false);
    expect(promotionSatisfies('relax', { ...PROMOTED, deviationAccuracy: 0.79 }, bar)).toBe(false);
    expect(promotionSatisfies('relax', { ...PROMOTED, actBandPrecision: 0.94 }, bar)).toBe(false);
    expect(promotionSatisfies('seam', { path: 'override', evidence: 'x' }, bar)).toBe(false);
    expect(promotionSatisfies('seam', { path: 'override', evidence: 'x' })).toBe(true);
  });

  it('rejects a deviation bar without isDeviation', () => {
    expect(validateJudgmentDefinitionSafety({ ...def, isDeviation: undefined })).toMatch(
      /rule \(e\)/,
    );
  });
});
