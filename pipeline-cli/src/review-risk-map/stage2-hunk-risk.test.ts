import {
  answerMatches,
  createJudgmentCircuit,
  FakeJudgmentProvider,
  type EvaluateJudgmentContext,
  type JudgmentAnswer,
  type JudgmentSink,
  type ResolvedJudgmentConfig,
} from '@ai-sdlc/reference';
import { describe, expect, it } from 'vitest';
import { hunkRiskJudgment, runStage2, type HunkJudgmentInput } from './stage2.js';

const KEY = 'fake@fake-1';
const config: ResolvedJudgmentConfig = {
  provider: 'fake',
  model: 'fake-1',
  providerOptions: {},
  egressAllow: ['code-diff'],
  defaults: { mode: 'shadow', timeoutMs: 2000, cache: false },
  judgments: {
    'review.hunk-risk': {
      mode: 'enforce',
      thresholds: { [KEY]: { x: 1 } },
      promotion: { [KEY]: { path: 'override', evidence: 'test fixture' } },
    },
  },
} as unknown as ResolvedJudgmentConfig;

const hunk = (n: number, size = 20): HunkJudgmentInput => ({
  id: `h${n}`,
  file: `src/f${n}.ts`,
  fileClass: 'source',
  header: '@@ -1 +1 @@',
  text: 'x'.repeat(size),
  testsChanged: false,
});

const NOUL_IDS = ['auth', 'state', 'concurrency', 'input', 'errors', 'untested'];
const goodScore: JudgmentAnswer = {
  type: 'score',
  score: 3,
  probabilities: [0, 0, 0.19, 0.62, 0.19],
  confidence: 0.68,
};

function scriptAll(fake: FakeJudgmentProvider, n: number, risk: JudgmentAnswer = goodScore): void {
  for (let i = 1; i <= n; i++) {
    for (const s of NOUL_IDS) fake.script(`h${i}.${s}`, { type: 'noul', probability: 0.1 });
    fake.script(`h${i}.risk`, risk);
  }
}

const base = {
  skipIds: new Set<string>(),
  changedFiles: [],
  redactedDiff: '',
  acceptanceCriteria: [],
};

describe('review.hunk-risk answers (AISDLC-1598)', () => {
  it('accepts a recorded 2026-12-13 style risk answer and rejects an out-of-range score', () => {
    const q = hunkRiskJudgment.questions({ hunks: [hunk(26)] });
    // Shape recorded in the 2026-12-09 log for h26.risk.
    expect(answerMatches(q['h26.risk'], goodScore)).toBe(true);
    expect(answerMatches(q['h26.risk'], { ...goodScore, score: 5 })).toBe(false);
    expect(answerMatches(q['h26.risk'], { ...goodScore, score: 2.5 })).toBe(false);
  });
});

describe('oversized hunk states', () => {
  it('are split into in-limit calls and never sent whole', async () => {
    const fake = new FakeJudgmentProvider({ capabilities: { maxStateTokens: 4000 } });
    scriptAll(fake, 6);
    const ctx: EvaluateJudgmentContext = { config, getProvider: () => fake, sinks: [] };
    const hunks = [1, 2, 3, 4, 5, 6].map((n) => hunk(n, 2000));
    const result = await runStage2({ ...base, hunks }, ctx);
    expect(result.judged.size).toBe(6);
    expect(fake.requests.length).toBeGreaterThan(1);
    for (const r of fake.requests) {
      const chars = JSON.stringify(r.state).length + JSON.stringify(r.questions).length;
      expect(chars / 3).toBeLessThanOrEqual(4000);
    }
  });

  it('are not sent when a single hunk cannot fit', async () => {
    const fake = new FakeJudgmentProvider({ capabilities: { maxStateTokens: 1000 } });
    scriptAll(fake, 1);
    const ctx: EvaluateJudgmentContext = { config, getProvider: () => fake, sinks: [] };
    const result = await runStage2({ ...base, hunks: [hunk(1, 50_000)] }, ctx);
    expect(result.judged.size).toBe(0);
    expect(fake.requests.filter((r) => 'h1.risk' in r.questions)).toHaveLength(0);
  });
});

describe('hunk-risk circuit', () => {
  it('stops billing after K unmatched calls and leaves other definitions alone', async () => {
    const fake = new FakeJudgmentProvider();
    scriptAll(fake, 8, { ...goodScore, score: 9 });
    fake.script('addressesModel', { type: 'noul', probability: 0.05 });
    fake.script('requestsSecrets', { type: 'noul', probability: 0.05 });
    fake.script('requestsDisable', { type: 'noul', probability: 0.05 });
    const reasons: string[] = [];
    const sink: JudgmentSink = {
      record: (r) => {
        if (r.outcome.kind === 'abstain') reasons.push(`${r.judgmentId}:${r.outcome.reason}`);
      },
    };
    const ctx: EvaluateJudgmentContext = {
      config,
      getProvider: () => fake,
      sinks: [sink],
      circuit: createJudgmentCircuit({ threshold: 2 }),
    };
    const hunks = [1, 2, 3, 4, 5, 6].map((n) => hunk(n));
    const result = await runStage2({ ...base, hunks }, ctx, { maxHunksPerRequest: 1 });
    expect(result.judged.size).toBe(0);
    const hunkReasons = reasons.filter((r) => r.startsWith('review.hunk-risk'));
    expect(hunkReasons.filter((r) => r.endsWith('answer-mismatch'))).toHaveLength(2);
    expect(hunkReasons.filter((r) => r.endsWith('definition-circuit-open'))).toHaveLength(4);
    // The injection screen is another definition and still reached the provider.
    expect(fake.requests.some((r) => 'addressesModel' in r.questions)).toBe(true);
  });
});

describe('hunk-risk fractional score replay (AISDLC-1606)', () => {
  // RECONSTRUCTED, not recorded: the judgment log stores `answers: null` on a mismatch, so
  // the raw jev-1.13.0 values were never captured. Output tokens (about 130 per answered
  // question) and `failedQuestionReason: score-not-integer` on every record written after
  // the field existed show a numeric, non-integer score; 2.62 is a plausible expected level.
  const reconstructed: JudgmentAnswer = {
    type: 'score',
    score: 2.62,
    probabilities: [0.01, 0.07, 0.2, 0.52, 0.2],
    confidence: 0.64,
  };

  it('the fractional answer does not match the integer check', () => {
    const q = hunkRiskJudgment.questions({ hunks: [hunk(1)] })['h1.risk'];
    expect(answerMatches(q, reconstructed)).toBe(false);
  });

  it('matches end to end once fractional scores are rounded', async () => {
    const fake = new FakeJudgmentProvider();
    scriptAll(fake, 1, reconstructed);
    for (const id of ['addressesModel', 'requestsSecrets', 'requestsDisable']) {
      fake.script(id, { type: 'noul', probability: 0.05 });
    }
    const result = await runStage2(
      { ...base, hunks: [hunk(1)] },
      { config, getProvider: () => fake },
    );
    expect(result.judged.size).toBe(1);
  });

  it('a circuit opened for v1 does not block v2', () => {
    expect(hunkRiskJudgment.version).toBe(2);
    const circuit = createJudgmentCircuit({ threshold: 1 });
    circuit.record('review.hunk-risk', 1, false);
    expect(circuit.isOpen('review.hunk-risk', 1)).toBe(true);
    expect(circuit.isOpen('review.hunk-risk', hunkRiskJudgment.version)).toBe(false);
  });

  async function reasonsFor(risk: JudgmentAnswer): Promise<Array<string | undefined>> {
    const provider = new FakeJudgmentProvider();
    scriptAll(provider, 1, risk);
    const reasons: Array<string | undefined> = [];
    const sink: JudgmentSink = {
      record: (r) => {
        if (r.outcome.kind === 'abstain' && r.outcome.reason === 'answer-mismatch') {
          reasons.push(r.failedQuestionReason);
        }
      },
    };
    await runStage2(
      { ...base, hunks: [hunk(1)] },
      { config, getProvider: () => provider, sinks: [sink] },
    );
    return reasons;
  }

  it('an out-of-range score logs a reason', async () => {
    const reasons = await reasonsFor({ ...goodScore, score: 9 });
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.every((r) => !!r)).toBe(true);
  });

  it('a missing answer logs the reason "missing"', async () => {
    const inner = new FakeJudgmentProvider();
    scriptAll(inner, 1);
    // Same provider, but the h1.risk key is left out of the response.
    const omitting = Object.create(inner) as FakeJudgmentProvider;
    omitting.evaluate = async (req) => {
      const res = await inner.evaluate(req);
      delete res.answers['h1.risk'];
      return res;
    };
    const reasons: Array<string | undefined> = [];
    const sink: JudgmentSink = {
      record: (r) => {
        if (r.outcome.kind === 'abstain' && r.outcome.reason === 'answer-mismatch') {
          reasons.push(r.failedQuestionReason);
        }
      },
    };
    await runStage2(
      { ...base, hunks: [hunk(1)] },
      { config, getProvider: () => omitting, sinks: [sink] },
    );
    expect(reasons).toEqual(['missing']);
  });
});
