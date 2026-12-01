/**
 * Tests for the operator-question label hook (AISDLC-1445): hooks/question-label.js.
 *
 * Run with: node --test ai-sdlc-plugin/hooks/question-label.test.mjs
 *
 * The `tool_response` fixtures below have the shape Claude Code records for an
 * answered AskUserQuestion call (`{ questions, answers, annotations }`, answers
 * keyed by question text), copied from session transcripts with the text
 * shortened: an option answer, an "Other" free-text answer, a multi-select
 * answer, and a dismissed question (no answers).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const label = require('./question-label.js');
const gate = require('./lib/question-gate.js');
const HOOK = join(here, 'question-label.js');

const NOW = () => new Date('2026-11-27T10:00:00Z');

const QUESTION = {
  question: 'The gate sandbox has no pnpm and no dependencies. How should toolchains get into it?',
  header: 'Sandbox deps',
  options: [
    { label: 'Fetch then run (Recommended)', description: 'Install in a first container.' },
    { label: 'Prebuilt gate image', description: 'Bake one image and pin it.' },
    { label: 'Drop the sandbox suite', description: 'Read the fork CI result instead.' },
  ],
  multiSelect: false,
};
const TOOL_INPUT = { questions: [QUESTION] };

/** Recorded `tool_response` fixtures, one per case. */
const RESPONSES = {
  recommended: {
    questions: [QUESTION],
    answers: { [QUESTION.question]: 'Fetch then run (Recommended)' },
    annotations: {},
  },
  otherOption: {
    questions: [QUESTION],
    answers: { [QUESTION.question]: 'Prebuilt gate image' },
    annotations: {},
  },
  freeText: {
    questions: [QUESTION],
    answers: { [QUESTION.question]: 'your not running the rubric' },
    annotations: {},
  },
  dismissed: { questions: [QUESTION], answers: {}, annotations: {} },
};

const input = (response, toolInput = TOOL_INPUT) => ({
  tool_name: 'AskUserQuestion',
  session_id: 'sess-1',
  tool_input: toolInput,
  tool_response: response,
});

describe('labelRecords', () => {
  it('labels the recommended option, not a deviation', () => {
    const [r] = label.labelRecords({ input: input(RESPONSES.recommended), now: NOW });
    assert.equal(r.check, 'label');
    assert.equal(r.outcome, 'labelled');
    assert.equal(r.label, 'Fetch then run (Recommended)');
    assert.equal(r.recommendedOptionId, 'Fetch then run (Recommended)');
    assert.equal(r.deviation, false);
    assert.equal(r.freeText, false);
    assert.equal(r.questionId, gate.questionId(TOOL_INPUT, 'sess-1'));
    assert.deepEqual(
      r.optionLabels,
      QUESTION.options.map((o) => o.label),
    );
    assert.equal(r.ts, '2026-11-27T10:00:00.000Z');
  });

  it('labels another option as a deviation from the recommended one', () => {
    const [r] = label.labelRecords({ input: input(RESPONSES.otherOption), now: NOW });
    assert.equal(r.label, 'Prebuilt gate image');
    assert.equal(r.deviation, true);
  });

  it('labels an Other free-text answer unknown and a deviation, without storing the text', () => {
    const [r] = label.labelRecords({ input: input(RESPONSES.freeText), now: NOW });
    assert.equal(r.outcome, 'labelled');
    assert.equal(r.label, 'unknown');
    assert.equal(r.freeText, true);
    assert.equal(r.deviation, true);
    assert.ok(!JSON.stringify(r).includes('rubric'));
  });

  it('records a dismissed question as unlabelled', () => {
    for (const resp of [RESPONSES.dismissed, undefined, 'error text', { answers: null }]) {
      const [r] = label.labelRecords({ input: input(resp), now: NOW });
      assert.equal(r.outcome, 'unlabelled');
      assert.equal(r.label, null);
      assert.equal(r.deviation, null);
    }
  });

  it('uses the recommended option the gate logged over the question text', () => {
    const [r] = label.labelRecords({
      input: input(RESPONSES.recommended),
      recommended: 'Prebuilt gate image',
      now: NOW,
    });
    assert.equal(r.recommendedOptionId, 'Prebuilt gate image');
    assert.equal(r.deviation, true);
    const [none] = label.labelRecords({
      input: input(RESPONSES.otherOption),
      recommended: null,
      now: NOW,
    });
    assert.equal(none.deviation, false);
  });

  it('labels each question of a multi-question call, multi-select answers included', () => {
    const multi = {
      question: 'Which of these do we instrument?',
      header: 'Measure',
      multiSelect: true,
      options: [{ label: 'Both tokens' }, { label: 'Call volume' }, { label: 'Overhead' }],
    };
    const toolInput = { questions: [QUESTION, multi] };
    const recs = label.labelRecords({
      input: input(
        {
          questions: toolInput.questions,
          answers: {
            [QUESTION.question]: 'Prebuilt gate image',
            [multi.question]: 'Both tokens, Overhead',
          },
          annotations: {},
        },
        toolInput,
      ),
      recommended: ['Fetch then run (Recommended)', null],
      now: NOW,
    });
    assert.equal(recs.length, 2);
    assert.deepEqual(
      recs.map((r) => [r.questionIndex, r.questionCount, r.label, r.deviation]),
      [
        [0, 2, 'Prebuilt gate image', true],
        [1, 2, 'Both tokens, Overhead', false],
      ],
    );
    assert.equal(recs[0].questionId, recs[1].questionId);
  });

  it('returns nothing for a call with no questions', () => {
    assert.deepEqual(label.labelRecords({ input: input({}, {}) }), []);
  });
});

describe('hook entry', () => {
  function project() {
    return mkdtempSync(join(tmpdir(), 'qlabel-'));
  }
  const runHook = (dir, payload, env = {}) =>
    spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify(payload),
      encoding: 'utf-8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir, AI_SDLC_QUESTION_GATE: '', ...env },
    });
  const logLines = (dir) => {
    const d = join(dir, '.ai-sdlc', 'artifacts', '_question-gate');
    return readdirSync(d)
      .flatMap((f) => readFileSync(join(d, f), 'utf-8').split('\n'))
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  };

  it('appends the label under the gate questionId, with the recommendation the gate logged', () => {
    const dir = project();
    try {
      const id = gate.questionId(TOOL_INPUT, 'sess-1');
      // The gate's PreToolUse record, logged with an explicit recommended option.
      gate.appendGateLog(dir, [
        {
          ts: new Date().toISOString(),
          questionId: id,
          check: 'rubric',
          outcome: 'allow',
          recommendedOptionId: 'Prebuilt gate image',
        },
      ]);
      const res = runHook(dir, input(RESPONSES.otherOption));
      assert.equal(res.status, 0);
      assert.equal(res.stdout, '');
      const labelled = logLines(dir).filter((r) => r.check === 'label');
      assert.equal(labelled.length, 1);
      assert.equal(labelled[0].questionId, id);
      assert.equal(labelled[0].recommendedOptionId, 'Prebuilt gate image');
      assert.equal(labelled[0].deviation, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes nothing for another tool, with the kill switch, or on bad input', () => {
    const dir = project();
    try {
      mkdirSync(join(dir, '.ai-sdlc'), { recursive: true });
      assert.equal(runHook(dir, { ...input(RESPONSES.recommended), tool_name: 'Bash' }).status, 0);
      assert.equal(
        runHook(dir, input(RESPONSES.recommended), { AI_SDLC_QUESTION_GATE: 'off' }).status,
        0,
      );
      const bad = spawnSync(process.execPath, [HOOK], {
        input: 'not json',
        encoding: 'utf-8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      });
      assert.equal(bad.status, 0);
      assert.equal(readdirSync(join(dir, '.ai-sdlc')).length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('main recomputes the recommendation when the gate logged nothing', () => {
    const dir = project();
    try {
      const recs = (() => {
        const res = runHook(dir, input(RESPONSES.freeText));
        assert.equal(res.status, 0);
        return logLines(dir);
      })();
      assert.equal(recs.length, 1);
      assert.equal(recs[0].recommendedOptionId, 'Fetch then run (Recommended)');
      assert.equal(recs[0].label, 'unknown');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is registered as a PostToolUse hook on AskUserQuestion', () => {
    const plugin = JSON.parse(
      readFileSync(join(here, '..', '.claude-plugin', 'plugin.json'), 'utf-8'),
    );
    const entry = plugin.hooks.PostToolUse.find((e) => e.matcher === 'AskUserQuestion');
    assert.ok(entry);
    assert.match(entry.hooks[0].command, /hooks\/question-label\.sh/);
  });
});
