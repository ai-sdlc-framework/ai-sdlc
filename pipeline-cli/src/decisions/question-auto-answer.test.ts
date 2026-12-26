/**
 * `operator-question.auto-answer` around the runtime (AISDLC-1445): the enforce
 * guard (OQ-9, OQ-10), veto-rate demotion (OQ-8), the decision record of an
 * enforced answer, the corpus export and the eval deviation test. Hermetic: a
 * fake provider and temporary directories.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FREE_TEXT_LABEL,
  FakeJudgmentProvider,
  OPERATOR_QUESTION_AUTO_ANSWER_ID,
  createJudgmentLogSink,
  evaluateJudgment,
  operatorQuestionAutoAnswerDefinition,
  resolveJudgmentConfig,
  type JudgmentAnswer,
  type JudgmentLogEntry,
  type PromotionRecord,
} from '@ai-sdlc/reference';
import type { DecisionEvent } from './decision-record.js';
import { appendDecisionEvent, makeOperatorAnsweredEvent, readDecisionEvents } from './event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { listDecisions } from './projection.js';
import {
  autoAnswerCorpusJsonl,
  autoAnswerEnforceGuard,
  buildAutoAnswerCorpus,
  enforcedAutoAnswers,
  recordAutoAnswer,
  vetoRateDemoted,
} from './question-auto-answer.js';
import { judgeOperatorQuestion } from './question-judgment.js';
import { collectDigestEntries, type GateLogRecord } from './digest-delivery.js';
import { runJudgmentCli } from '../cli/judgment.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeFixtureDir(d);
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'auto-answer-'));
  dirs.push(d);
  return d;
};

const NOW = new Date('2026-11-20T12:00:00Z');
const hoursAgo = (h: number): string => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const daysAgo = (d: number): string => hoursAgo(d * 24);

const KEY = 'fake@fake-1';
const PROMOTED: PromotionRecord = {
  path: 'corpus',
  n: 60,
  actBandPrecision: 0.97,
  deviationN: 22,
  deviationAccuracy: 0.86,
  promotedAt: '2026-10-01',
};

const choice = (c: string, p: number): JudgmentAnswer => ({
  type: 'choice',
  choice: c,
  probabilities: { [c]: p },
  confidence: p,
});

const answered = (id: string, ts: string, chosen: string, by: string): DecisionEvent => ({
  eventVersion: 'v1',
  type: 'operator-answered',
  ts,
  decisionId: id,
  chosenOptionId: chosen,
  by,
});

/** 20 enforced answers since the promotion; `reversed` of them later re-answered differently. */
function vetoLog(reversed: number): DecisionEvent[] {
  const events: DecisionEvent[] = [];
  for (let i = 0; i < 20; i++) {
    const id = `DEC-${String(100 + i).padStart(4, '0')}`;
    events.push(answered(id, daysAgo(30 - i), 'option-1', `judgment:${KEY}`));
    if (i < reversed) events.push(answered(id, daysAgo(29 - i), 'option-2', 'operator'));
    // Re-confirming the same option is not a reversal.
    else if (i === 19) events.push(answered(id, daysAgo(5), 'option-1', 'operator'));
  }
  return events;
}

describe('veto-rate demotion (OQ-8)', () => {
  it('finds enforced answers and their reversals', () => {
    const list = enforcedAutoAnswers([
      ...vetoLog(3),
      answered('DEC-0001', daysAgo(1), 'opt-a', 'operator'),
    ]);
    expect(list).toHaveLength(20);
    expect(list.filter((a) => a.reversed)).toHaveLength(3);
  });

  it('demotes on 3 reversals in the last 20, not on 2', () => {
    expect(vetoRateDemoted(vetoLog(3), PROMOTED)).toBe(true);
    expect(vetoRateDemoted(vetoLog(2), PROMOTED)).toBe(false);
  });

  it('a new promotion record starts the count again', () => {
    expect(vetoRateDemoted(vetoLog(3), { ...PROMOTED, promotedAt: daysAgo(10) })).toBe(false);
    expect(vetoRateDemoted(vetoLog(3), { ...PROMOTED, promotedAt: undefined })).toBe(true);
    expect(
      vetoRateDemoted(vetoLog(3), {
        ...PROMOTED,
        promotedAt: new Date(daysAgo(10)) as unknown as string,
      }),
    ).toBe(false);
  });
});

describe('enforce guard (OQ-9, OQ-10)', () => {
  const guard = (over: { role?: string; delivered?: string | null; events?: DecisionEvent[] }) =>
    autoAnswerEnforceGuard({
      env: { AI_SDLC_HIERARCHY_ROLE: over.role ?? 'planner' },
      lastDeliveryAt: () => (over.delivered === undefined ? hoursAgo(2) : over.delivered),
      readEvents: () => over.events ?? [],
      now: () => NOW,
    });

  const INPUT = {
    question: 'Which layout should the report use?',
    options: [
      { id: 'One page (Recommended)', description: 'Everything on one page.' },
      { id: 'Tabs', description: 'One tab per section.' },
    ],
  };
  const config = () =>
    resolveJudgmentConfig({
      spec: {
        provider: 'fake',
        model: 'fake-1',
        egress: { allow: ['agent-output'] },
        judgments: {
          [OPERATOR_QUESTION_AUTO_ANSWER_ID]: {
            mode: 'enforce',
            thresholds: { [KEY]: { answer: 0.9 } },
            promotion: { [KEY]: PROMOTED },
          },
        },
      },
    });
  async function evaluate(g: ReturnType<typeof guard>) {
    const p = new FakeJudgmentProvider().script('answer', choice('option-2', 0.97));
    let reason: string | undefined;
    const outcome = await evaluateJudgment(operatorQuestionAutoAnswerDefinition, INPUT, {
      config: config(),
      getProvider: () => p,
      sourceKind: 'backlog',
      enforceGuard: g,
      sinks: [{ record: (r) => void (reason = r.downgradeReason) }],
    });
    return { outcome, reason };
  }

  it('a non-planner session yields shadow (not-planner-session)', async () => {
    for (const role of ['executor', '', 'operator-dispatch']) {
      const r = await evaluate(guard({ role }));
      expect(r.outcome).toEqual({ kind: 'abstain', reason: 'shadow' });
      expect(r.reason).toBe('not-planner-session');
    }
  });

  it('no digest delivered in 26 hours yields shadow (digest-not-delivered)', async () => {
    for (const delivered of [null, hoursAgo(27), 'garbage']) {
      const r = await evaluate(guard({ delivered }));
      expect(r.outcome).toEqual({ kind: 'abstain', reason: 'shadow' });
      expect(r.reason).toBe('digest-not-delivered');
    }
  });

  it('3 reversals in the last 20 enforced answers yields shadow (veto-rate-demoted)', async () => {
    const r = await evaluate(guard({ events: vetoLog(3) }));
    expect(r.reason).toBe('veto-rate-demoted');
  });

  it('a planner session with a fresh digest and a promotion record enforces', async () => {
    const r = await evaluate(guard({ delivered: hoursAgo(25), events: vetoLog(2) }));
    expect(r.outcome).toEqual({
      kind: 'act',
      decision: { option: 'option-2', optionId: 'Tabs', probability: 0.97 },
    });
    expect(r.reason).toBeUndefined();
  });
});

describe('recordAutoAnswer (#4c)', () => {
  const OPTIONS = [
    { id: 'One page (Recommended)', description: 'Everything on one page.' },
    { id: 'Tabs', description: '' },
  ];

  it('writes a class (a) decision answered by judgment:<key> that a later answer reverses', () => {
    const workDir = tmp();
    const id = recordAutoAnswer({
      workDir,
      questionId: 'q-1',
      question: 'Which layout should the report use?',
      options: OPTIONS,
      chosenIndex: 1,
      probability: 0.97,
      providerModelKey: KEY,
      recommendedOptionId: 'One page (Recommended)',
      sessionName: 'planner',
      now: NOW,
    });
    const events = readDecisionEvents({ workDir }).events;
    const opened = events.find((e) => e.type === 'decision-opened')!;
    expect(opened).toMatchObject({
      decisionId: id,
      reversible: true,
      recommendedOptionId: 'option-1',
      contextRef: 'question-gate:q-1',
      options: [
        { id: 'option-1', description: 'One page (Recommended): Everything on one page.' },
        { id: 'option-2', description: 'Tabs' },
      ],
    });
    expect((opened as { body: string }).body).toMatch(/^Class: \(a\)/);
    const ans = events.find((e) => e.type === 'operator-answered')!;
    expect(ans).toMatchObject({ chosenOptionId: 'option-2', by: `judgment:${KEY}` });
    expect((ans as { rationale: string }).rationale).toMatch(/probability 0\.9700/);

    // The digest lists it as an auto-answer with its probability.
    const entries = collectDigestEntries(events, [], daysAgo(1));
    expect(entries[0]).toMatchObject({
      kind: 'auto-answer',
      basis: `judgment:${KEY}, probability 0.9700`,
    });

    // The reverse path: another answer on the record.
    appendDecisionEvent(
      makeOperatorAnsweredEvent({ decisionId: id, chosenOptionId: 'option-1', by: 'operator' }),
      { workDir },
    );
    const after = readDecisionEvents({ workDir }).events;
    expect(enforcedAutoAnswers(after)[0]).toMatchObject({ decisionId: id, reversed: true });
    const projected = listDecisions({ workDir }).decisions.find((d) => d.metadata.id === id)!;
    expect(projected.status.answeredOptionId).toBe('option-1');
  });

  it('refuses an out-of-range option', () => {
    expect(() =>
      recordAutoAnswer({
        workDir: tmp(),
        questionId: 'q',
        question: 'q?',
        options: OPTIONS,
        chosenIndex: 5,
        probability: 1,
        providerModelKey: KEY,
      }),
    ).toThrow(/out of range/);
  });

  it('takes the next free id after existing decisions', () => {
    const workDir = tmp();
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0007',
        source: 'ad-hoc',
        scope: 'x',
        summary: 's',
        options: [{ id: 'a', description: 'a' }],
      }),
      { workDir },
    );
    const id = recordAutoAnswer({
      workDir,
      questionId: 'q',
      question: 'q?',
      options: OPTIONS,
      chosenIndex: 0,
      probability: 0.99,
      providerModelKey: KEY,
    });
    expect(id).toBe('DEC-0008');
  });
});

// ── Corpus export and eval ───────────────────────────────────────────────────

const LABELS = ['A (Recommended)', 'B', 'C'];

function prediction(questionId: string, answer: JudgmentAnswer): JudgmentLogEntry {
  return {
    ts: daysAgo(40),
    judgmentId: OPERATOR_QUESTION_AUTO_ANSWER_ID,
    version: 1,
    provider: 'fake',
    modelVersion: 'fake-1',
    configuredMode: 'shadow',
    effectiveMode: 'shadow',
    answers: { answer },
    thresholds: null,
    outcome: { kind: 'abstain', reason: 'shadow' },
    incumbent: null,
    latencyMs: 1,
    cacheHit: false,
    cacheMissReason: null,
    downgradeReason: null,
    subjectId: questionId,
  };
}

function labelRecord(
  questionId: string,
  label: string,
  ts = daysAgo(35),
  over: Record<string, unknown> = {},
): GateLogRecord {
  const freeText = label === FREE_TEXT_LABEL;
  return {
    ts,
    questionId,
    questionHead: `question ${questionId}`,
    check: 'label',
    outcome: 'labelled',
    label: freeText ? 'unknown' : label,
    freeText,
    deviation: freeText || label !== LABELS[0],
    optionLabels: LABELS,
    recommendedOptionId: LABELS[0],
    questionCount: 1,
    ...over,
  } as GateLogRecord;
}

/**
 * 40 questions the operator answered with the recommended option (the judgment
 * agreed), 18 where the operator picked B and 2 free-text answers (the judgment
 * asked: none-of-these), plus 2 labels too young and 1 dismissed question.
 * Act-band precision 100%, deviation accuracy 0/20.
 */
function fixture() {
  const predictions: JudgmentLogEntry[] = [];
  const gate: GateLogRecord[] = [];
  for (let i = 0; i < 40; i++) {
    predictions.push(prediction(`q${i}`, choice('option-1', 0.99)));
    gate.push(labelRecord(`q${i}`, LABELS[0]));
  }
  for (let i = 40; i < 60; i++) {
    predictions.push(prediction(`q${i}`, choice('none-of-these', 0.9)));
    gate.push(labelRecord(`q${i}`, i < 58 ? 'B' : FREE_TEXT_LABEL));
  }
  for (const i of [60, 61]) {
    predictions.push(prediction(`q${i}`, choice('option-1', 0.99)));
    gate.push(labelRecord(`q${i}`, LABELS[0], daysAgo(3)));
  }
  predictions.push(prediction('q62', choice('option-1', 0.99)));
  gate.push(labelRecord('q62', '', daysAgo(35), { outcome: 'unlabelled', label: null }));
  // A gate record that is not a label, and a multi-question label, are ignored.
  gate.push({ ts: daysAgo(35), questionId: 'q0', check: 'rubric', outcome: 'allow' });
  gate.push(labelRecord('q99', 'B', daysAgo(35), { questionCount: 2 }));
  return { predictions, gate };
}

describe('buildAutoAnswerCorpus (#3)', () => {
  it('joins predictions to labels by questionId and drops young labels', () => {
    const { predictions, gate } = fixture();
    const corpus = buildAutoAnswerCorpus({ predictions, gate, now: NOW });
    expect(corpus.rows).toHaveLength(60);
    expect(corpus.predictions).toBe(63);
    expect(corpus.tooYoung).toBe(2);
    expect(corpus.unlabelled).toBe(1);
    expect(corpus.rows.filter((r) => r.deviation)).toHaveLength(20);
    const free = corpus.rows.find((r) => r.questionId === 'q58')!;
    expect(free.label).toBe(FREE_TEXT_LABEL);
    expect(free.input.recommendedOptionId).toBe(LABELS[0]);
    expect(free.input.options.map((o) => o.id)).toEqual(LABELS);
    expect(autoAnswerCorpusJsonl(corpus).trim().split('\n')).toHaveLength(60);
    expect(autoAnswerCorpusJsonl({ ...corpus, rows: [] })).toBe('');
    expect(buildAutoAnswerCorpus({ predictions, gate, now: NOW, minAgeDays: 0 }).rows).toHaveLength(
      62,
    );
  });
});

describe('cli-judgment question-corpus and eval (#3)', () => {
  function project() {
    const workDir = tmp();
    const { predictions, gate } = fixture();
    const art = join(workDir, '.ai-sdlc', 'artifacts');
    mkdirSync(join(art, '_judgment'), { recursive: true });
    writeFileSync(
      join(art, '_judgment', `log-${daysAgo(40).slice(0, 10)}.jsonl`),
      predictions.map((p) => JSON.stringify({ ...p, effectiveMode: 'shadow' })).join('\n') + '\n',
    );
    mkdirSync(join(art, '_question-gate'), { recursive: true });
    writeFileSync(
      join(art, '_question-gate', `log-${daysAgo(35).slice(0, 10)}.jsonl`),
      gate.map((g) => JSON.stringify(g)).join('\n') + '\n',
    );
    return workDir;
  }
  const config = () =>
    resolveJudgmentConfig({
      spec: {
        provider: 'fake',
        model: 'fake-1',
        egress: { allow: ['agent-output'] },
        judgments: {
          [OPERATOR_QUESTION_AUTO_ANSWER_ID]: { thresholds: { [KEY]: { answer: 0.95 } } },
        },
      },
    });
  async function cli(workDir: string, argv: string[]) {
    let stdout = '';
    let stderr = '';
    const provider = new FakeJudgmentProvider();
    const code = await runJudgmentCli(argv, {
      out: (t) => (stdout += t),
      err: (t) => (stderr += t),
      cwd: workDir,
      env: {},
      now: () => NOW,
      loadConfig: () => config(),
      getProvider: () => provider,
    });
    return { code, stdout, stderr, provider };
  }

  it('exports the joined corpus, and eval refuses promotion on the deviation test', async () => {
    const workDir = project();
    const exp = await cli(workDir, ['question-corpus', '--out', 'corpus.jsonl']);
    expect(exp.code).toBe(0);
    expect(exp.stdout).toMatch(
      /wrote 60 rows \(20 deviations\); 63 predictions, 2 labels too young, 1 unlabelled/,
    );

    const ev = await cli(workDir, [
      'eval',
      OPERATOR_QUESTION_AUTO_ANSWER_ID,
      '--corpus',
      'corpus.jsonl',
    ]);
    expect(ev.code).toBe(0);
    expect(ev.provider.requests).toHaveLength(0);
    expect(ev.stdout).toMatch(/n=60/);
    expect(ev.stdout).toMatch(/act-band precision: 100\.0% \(40\/40\)/);
    expect(ev.stdout).toMatch(/coverage \(would have answered\): 66\.7%/);
    expect(ev.stdout).toMatch(/deviation set: n=20, accuracy 0\.0% \(0\/20\)/);
    expect(ev.stdout).toMatch(/labels younger than 28 days left out: 0/);
    expect(ev.stdout).toMatch(
      /NOT MET: relax bar .*deviation set n=20 \(needs >= 20\), accuracy 0 \(needs >= 0\.8\)/,
    );
    expect(ev.stdout).toMatch(/confusion/);
    expect(ev.stdout).toMatch(/deviationN: 20/);
    const report = JSON.parse(
      readFileSync(
        join(
          workDir,
          '.ai-sdlc',
          'judgment-evals',
          `${OPERATOR_QUESTION_AUTO_ANSWER_ID}-fake-fake-1-2026-11-20.json`,
        ),
        'utf8',
      ),
    );
    expect(report.promotion.met).toBe(false);
    expect(report.actBandPrecision).toBe(1);
    expect(report.deviation).toEqual({ n: 20, correct: 0, accuracy: 0 });
    expect(report.coverage).toBeCloseTo(0.6667);
  });

  it('eval leaves out labels younger than 28 days, and a corpus that passes both tests is MET', async () => {
    const workDir = tmp();
    const rows: string[] = [];
    const row = (i: number, label: string, answer: string, at: string) =>
      JSON.stringify({
        input: {
          question: `q${i}`,
          options: LABELS.map((id) => ({ id, description: '' })),
          recommendedOptionId: LABELS[0],
        },
        label,
        answers: { answer: choice(answer, 0.99) },
        labelledAt: at,
      });
    for (let i = 0; i < 35; i++) rows.push(row(i, LABELS[0], 'option-1', daysAgo(30)));
    for (let i = 35; i < 55; i++) rows.push(row(i, 'B', 'option-2', daysAgo(30)));
    rows.push(row(90, 'B', 'option-1', daysAgo(2)));
    rows.push(
      JSON.stringify({ input: {}, label: 'B', answers: { answer: choice('option-1', 1) } }),
    );
    writeFileSync(join(workDir, 'c.jsonl'), rows.join('\n') + '\n');
    const ev = await cli(workDir, [
      'eval',
      OPERATOR_QUESTION_AUTO_ANSWER_ID,
      '--corpus',
      'c.jsonl',
    ]);
    expect(ev.stdout).toMatch(/labels younger than 28 days left out: 2/);
    expect(ev.stdout).toMatch(/n=55/);
    expect(ev.stdout).toMatch(/deviation set: n=20, accuracy 100\.0%/);
    expect(ev.stdout).toMatch(/^MET: relax bar/m);
    expect(ev.stdout).toMatch(/promotedAt: '2026-11-20'/);
  });

  it('question-corpus prints JSONL to stdout and the summary to stderr', async () => {
    const workDir = project();
    const r = await cli(workDir, ['question-corpus', '--min-age-days', '0']);
    expect(r.stdout.trim().split('\n')).toHaveLength(62);
    expect(r.stderr).toMatch(/62 rows/);
  });
});

// ── The gate path ────────────────────────────────────────────────────────────

describe('judgeOperatorQuestion with an auto-answer request', () => {
  const REQ = {
    questionId: 'q-7',
    question: 'Which layout should the report use?',
    options: [
      { id: 'One page (Recommended)', description: 'Everything on one page.' },
      { id: 'Tabs', description: 'One tab per section.' },
    ],
    recommendedOptionId: 'One page (Recommended)',
  };
  const config = (mode: 'shadow' | 'enforce') =>
    resolveJudgmentConfig({
      spec: {
        provider: 'fake',
        model: 'fake-1',
        egress: { allow: ['work-item-text', 'agent-output'] },
        judgments: {
          [OPERATOR_QUESTION_AUTO_ANSWER_ID]: {
            mode,
            thresholds: { [KEY]: { answer: 0.9 } },
            promotion: { [KEY]: PROMOTED },
          },
          'decision.reversibility': { mode: 'shadow' },
        },
      },
    });
  const provider = () =>
    new FakeJudgmentProvider().script('answer', choice('option-2', 0.97)).script('reversibility', {
      type: 'choice',
      choice: 'unknown',
      probabilities: { unknown: 0.9 },
      confidence: 0.9,
    });

  it('in shadow logs the prediction under the question id and returns a shadow verdict', async () => {
    const art = tmp();
    const p = provider();
    const out = await judgeOperatorQuestion(
      { summary: REQ.question, options: REQ.options },
      [],
      {
        config: config('shadow'),
        getProvider: () => p,
        sinks: [createJudgmentLogSink({ artifactsDir: art })],
      },
      { sourceKind: 'backlog', autoAnswer: REQ },
    );
    expect(out.autoAnswer).toMatchObject({
      judgmentId: OPERATOR_QUESTION_AUTO_ANSWER_ID,
      mode: 'shadow',
      outcome: 'abstain',
      reason: 'shadow',
      shadow: { outcome: 'act', decision: { optionId: 'Tabs' } },
    });
    const day = new Date().toISOString().slice(0, 10);
    const lines = readFileSync(join(art, '_judgment', `log-${day}.jsonl`), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines.find((l) => l.judgmentId === OPERATOR_QUESTION_AUTO_ANSWER_ID).subjectId).toBe(
      'q-7',
    );
  });

  it('excluded questions make no request', async () => {
    const p = provider();
    const out = await judgeOperatorQuestion(
      { summary: REQ.question, options: REQ.options },
      [],
      { config: config('shadow'), getProvider: () => p },
      {
        sourceKind: 'backlog',
        skipReversibility: true,
        autoAnswer: { ...REQ, classCMarkers: ['money'] },
      },
    );
    expect(out.autoAnswer).toMatchObject({ outcome: 'abstain', reason: 'excluded:class-c' });
    expect(p.requests).toHaveLength(0);
  });

  it('in enforce records the decision before returning the answer', async () => {
    const recorded: string[] = [];
    const out = await judgeOperatorQuestion(
      { summary: REQ.question, options: REQ.options },
      [],
      { config: config('enforce'), getProvider: () => provider() },
      {
        sourceKind: 'backlog',
        autoAnswer: REQ,
        enforceGuard: () => undefined,
        recordAnswer: (req, d, key) => {
          recorded.push(`${req.questionId}:${d.optionId}:${key}`);
          return 'DEC-0042';
        },
      },
    );
    expect(recorded).toEqual(['q-7:Tabs:fake@fake-1']);
    expect(out.autoAnswer).toMatchObject({ outcome: 'act', decisionId: 'DEC-0042' });
  });

  it('in enforce with no record written asks the operator', async () => {
    for (const recordAnswer of [
      undefined,
      () => {
        throw new Error('disk full');
      },
    ]) {
      const out = await judgeOperatorQuestion(
        { summary: REQ.question, options: REQ.options },
        [],
        { config: config('enforce'), getProvider: () => provider() },
        {
          sourceKind: 'backlog',
          autoAnswer: REQ,
          enforceGuard: () => undefined,
          ...(recordAnswer ? { recordAnswer } : {}),
        },
      );
      expect(out.autoAnswer).toMatchObject({ outcome: 'abstain', reason: 'record-failed' });
      expect(out.autoAnswer?.decision).toBeUndefined();
    }
  });

  it('cli-judgment question-gate wires the guard and the recorder', async () => {
    const workDir = tmp();
    let stdout = '';
    const run = (env: Record<string, string>) =>
      runJudgmentCli(['question-gate', '--source-kind', 'backlog'], {
        out: (t) => (stdout = t),
        err: () => undefined,
        cwd: workDir,
        env,
        now: () => NOW,
        readStdin: () =>
          JSON.stringify({
            summary: REQ.question,
            options: REQ.options,
            sessionName: 'planner',
            autoAnswer: { ...REQ, classCMarkers: [7], options: [...REQ.options, null] },
          }),
        loadConfig: () => config('enforce'),
        getProvider: () => provider(),
        readAnswered: () => [],
      });
    // Not a planner session: shadow, nothing recorded.
    expect(await run({})).toBe(0);
    expect(JSON.parse(stdout).autoAnswer).toMatchObject({ mode: 'shadow', outcome: 'abstain' });
    expect(readDecisionEvents({ workDir }).events).toHaveLength(0);

    // Planner with a fresh digest: the answer is recorded as a decision.
    const state = join(workDir, '.ai-sdlc', 'state', 'operator-digest');
    mkdirSync(state, { recursive: true });
    writeFileSync(
      join(state, 'last-delivery.json'),
      JSON.stringify({
        schema: 1,
        deliveredAt: hoursAgo(1),
        entries: 3,
        report: 'r',
        channel: 'c',
      }),
    );
    expect(await run({ AI_SDLC_HIERARCHY_ROLE: 'planner' })).toBe(0);
    const auto = JSON.parse(stdout).autoAnswer;
    expect(auto).toMatchObject({ mode: 'enforce', outcome: 'act', decisionId: 'DEC-0001' });
    const ans = readDecisionEvents({ workDir }).events.find((e) => e.type === 'operator-answered');
    expect(ans).toMatchObject({ chosenOptionId: 'option-2', surfacingAgent: 'planner' });
  });

  it('a malformed auto-answer request is ignored', async () => {
    let stdout = '';
    await runJudgmentCli(['question-gate'], {
      out: (t) => (stdout = t),
      cwd: tmp(),
      env: {},
      readStdin: () =>
        JSON.stringify({
          summary: REQ.question,
          options: REQ.options,
          autoAnswer: { question: 1 },
        }),
      loadConfig: () => config('shadow'),
      getProvider: () => provider(),
      readAnswered: () => [],
    });
    expect(JSON.parse(stdout).autoAnswer).toBeUndefined();
  });
});
