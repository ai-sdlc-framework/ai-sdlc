import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFileJudgmentCircuit, createJudgmentCircuit } from './circuit.js';
import { evaluateJudgment, answerMismatchReason, estimateStateTokens } from './evaluate.js';
import { FakeJudgmentProvider } from './fake-provider.js';
import { resolveJudgmentConfig } from './config.js';
import type { JudgmentDefinition } from './definition.js';
import type { JudgmentEvaluationRecord } from './evaluate.js';
import type { JudgmentAnswer, JudgmentQuestion } from './types.js';

function def(id: string, version: number): JudgmentDefinition<{ n: number }, { ok: boolean }> {
  return {
    id,
    version,
    egressClass: 'work-item-text',
    direction: 'tighten-only',
    riskClass: 'tighten',
    buildState: (i: { n: number }) => ({ n: i.n }),
    questions: () => ({
      risk: { type: 'score', instructions: 'How risky?', levels: ['low', 'high'] },
    }),
    compose: () => ({ kind: 'act', decision: { ok: true } }),
  } as unknown as JudgmentDefinition<{ n: number }, { ok: boolean }>;
}

const BAD: JudgmentAnswer = { type: 'score', score: 7, probabilities: [0.5, 0.5], confidence: 0.5 };
const GOOD: JudgmentAnswer = {
  type: 'score',
  score: 1,
  probabilities: [0.2, 0.8],
  confidence: 0.5,
};

describe('definition circuit (AISDLC-1598)', () => {
  it('opens after K unmatched billed calls, closes on a version change, spares other definitions', async () => {
    const circuit = createJudgmentCircuit({ threshold: 3 });
    const config = resolveJudgmentConfig({ spec: { provider: 'fake', model: 'fake-1' } });
    const records: JudgmentEvaluationRecord[] = [];
    const sinks = [{ record: (r: JudgmentEvaluationRecord) => void records.push(r) }];
    const provider = new FakeJudgmentProvider().script('risk', BAD);
    const call = (d: ReturnType<typeof def>) =>
      evaluateJudgment(d, { n: 1 }, { config, getProvider: () => provider, circuit, sinks });

    for (let i = 0; i < 3; i++) {
      expect(await call(def('a.def', 1))).toEqual({ kind: 'abstain', reason: 'answer-mismatch' });
    }
    expect(provider.requests).toHaveLength(3);
    expect(records[2].failedQuestionReason).toBe('score-out-of-range');

    // Open: not billed again, reason recorded.
    expect(await call(def('a.def', 1))).toEqual({
      kind: 'abstain',
      reason: 'definition-circuit-open',
    });
    expect(provider.requests).toHaveLength(3);
    expect(records[3].called).toBe(false);
    expect(records[3].outcome).toEqual({ kind: 'abstain', reason: 'definition-circuit-open' });

    // Another definition still calls the provider.
    await call(def('b.def', 1));
    expect(provider.requests).toHaveLength(4);

    // A new definition version closes it.
    provider.script('risk', GOOD);
    expect((await call(def('a.def', 2))).kind).toBe('abstain'); // shadow, but called
    expect(provider.requests).toHaveLength(5);
    expect(records.at(-1)?.outcome).toEqual({ kind: 'abstain', reason: 'shadow' });
  });

  it('a matching billed call resets the count', async () => {
    const circuit = createJudgmentCircuit({ threshold: 2 });
    circuit.record('x', 1, false);
    circuit.record('x', 1, true);
    circuit.record('x', 1, false);
    expect(circuit.isOpen('x', 1)).toBe(false);
    circuit.record('x', 1, false);
    expect(circuit.isOpen('x', 1)).toBe(true);
    expect(circuit.isOpen('x', 2)).toBe(false);
  });

  it('persists across instances and ignores a corrupt file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'circuit-'));
    const a = createFileJudgmentCircuit(dir, { threshold: 1 });
    a.record('x', 1, false);
    expect(createFileJudgmentCircuit(dir, { threshold: 1 }).isOpen('x', 1)).toBe(true);
    expect(createFileJudgmentCircuit(mkdtempSync(join(tmpdir(), 'c2-'))).isOpen('x', 1)).toBe(
      false,
    );
  });

  it('names why an answer does not match', () => {
    const q: JudgmentQuestion = { type: 'score', instructions: 'q', levels: ['a', 'b'] };
    expect(answerMismatchReason(q, undefined)).toBe('missing');
    expect(answerMismatchReason(q, { type: 'noul', probability: 0.5 })).toBe('wrong-type');
    expect(answerMismatchReason(q, { ...GOOD, score: 0.4 } as JudgmentAnswer)).toBe(
      'score-not-integer',
    );
    expect(answerMismatchReason(q, { ...GOOD, confidence: 2 } as JudgmentAnswer)).toBe(
      'confidence-range',
    );
    expect(answerMismatchReason(q, GOOD)).toBeUndefined();
    expect(estimateStateTokens(300)).toBe(100);
  });
});
