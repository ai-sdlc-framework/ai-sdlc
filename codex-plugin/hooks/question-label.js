// Generated from ai-sdlc-plugin/hooks/question-label.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AI-SDLC operator-question label hook (PostToolUse on AskUserQuestion; AISDLC-1445).
 *
 * The question gate (`question-gate.js`, PreToolUse) runs before the operator
 * answers, so it cannot see the answer. This hook runs after, reads the answer
 * from `tool_response.answers` (keyed by question text) and appends one `label`
 * record per question to the gate log
 * (`.ai-sdlc/artifacts/_question-gate/log-YYYY-MM-DD.jsonl`) under the same
 * `questionId` the gate logged. It is the only writer of labels; the
 * `operator-question.auto-answer` corpus (`cli-judgment question-corpus`) joins
 * them to the judgment's shadow predictions.
 *
 * A record is:
 *   - `outcome: 'labelled'`, `label: <option label>` for an option answer, with
 *     `deviation: true` when it is not the recommended option the gate logged
 *     (AISDLC-1447);
 *   - `outcome: 'labelled'`, `label: 'unknown'`, `freeText: true`,
 *     `deviation: true` for an "Other" free-text answer (RFC-0049 OQ-8): never
 *     unlabelled, never agreement. The free text itself is not stored;
 *   - `outcome: 'unlabelled'` for a dismissed question (no answer).
 *
 * Never blocks and never prints: any failure writes nothing. Kill switch:
 * `AI_SDLC_QUESTION_GATE=off`.
 */

'use strict';

// AISDLC-1694: carry the task run's trace id.
try {
  require('./lib/trace-env').applyTraceEnv();
} catch {
  // never fails the hook
}

const { existsSync, readFileSync } = require('fs');
const { resolve } = require('path');
const { readStdinSync } = require('./lib/read-stdin');
const {
  appendGateLog,
  gateLogPath,
  questionId,
  recommendedOptionIds,
} = require('./lib/question-gate');

const str = (v) => (typeof v === 'string' ? v : '');
const DAY_MS = 86_400_000;

/** The label a free-text answer gets (OQ-8). */
const FREE_TEXT_LABEL = 'unknown';

/**
 * The `recommendedOptionId` the gate logged for this question id (today's and
 * yesterday's log), or undefined when the gate logged nothing for it.
 */
function loggedRecommendation(projectDir, id, now) {
  let found;
  for (const day of [new Date(now.getTime() - DAY_MS), now]) {
    const file = gateLogPath(projectDir, day);
    if (!existsSync(file)) continue;
    let text;
    try {
      text = readFileSync(file, 'utf-8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.includes(id)) continue;
      try {
        const r = JSON.parse(line);
        if (r && r.questionId === id && r.check !== 'label' && 'recommendedOptionId' in r) {
          found = r.recommendedOptionId;
        }
      } catch {
        // a torn line is skipped
      }
    }
  }
  return found;
}

/** Classify one answer against the question's option labels. */
function classify(q, answer) {
  if (typeof answer !== 'string' || answer.trim() === '') return { outcome: 'unlabelled' };
  const labels = (Array.isArray(q.options) ? q.options : []).map((o) => str(o && o.label));
  if (labels.includes(answer)) return { outcome: 'labelled', label: answer, freeText: false };
  if (q.multiSelect === true) {
    const parts = answer.split(', ');
    if (parts.every((p) => labels.includes(p))) {
      return { outcome: 'labelled', label: answer, freeText: false };
    }
  }
  return { outcome: 'labelled', label: FREE_TEXT_LABEL, freeText: true };
}

/**
 * The label records for one AskUserQuestion call.
 * @param {object} args
 * @param {object} args.input PostToolUse hook input (`tool_input`, `tool_response`, `session_id`).
 * @param {string | string[] | null | undefined} [args.recommended] what the gate logged;
 *   undefined means recompute it from the question.
 * @param {() => Date} [args.now]
 * @returns {object[]}
 */
function labelRecords({ input, recommended, now = () => new Date() }) {
  const toolInput = (input && input.tool_input) || {};
  const qs = Array.isArray(toolInput.questions)
    ? toolInput.questions.filter((q) => q && typeof q === 'object')
    : [];
  if (qs.length === 0) return [];
  const sessionId = str(input && input.session_id);
  const id = questionId(toolInput, sessionId);
  const resp = input && input.tool_response;
  const answers =
    resp && typeof resp === 'object' && resp.answers && typeof resp.answers === 'object'
      ? resp.answers
      : null;
  const recs = recommended === undefined ? recommendedOptionIds(toolInput) : recommended;
  const ts = now().toISOString();
  return qs.map((q, i) => {
    const rec = Array.isArray(recs) ? (recs[i] ?? null) : qs.length === 1 ? (recs ?? null) : null;
    const c = classify(q, answers ? answers[str(q.question)] : undefined);
    const base = {
      ts,
      sessionId,
      questionId: id,
      questionHead: str(q.question).slice(0, 200),
      questionCount: qs.length,
      questionIndex: i,
      check: 'label',
      outcome: c.outcome,
      optionLabels: (Array.isArray(q.options) ? q.options : []).map((o) => str(o && o.label)),
      recommendedOptionId: rec,
    };
    if (c.outcome === 'unlabelled') return { ...base, label: null, deviation: null };
    return {
      ...base,
      label: c.label,
      freeText: c.freeText,
      // A free-text answer is always a deviation; an option answer is one when it
      // differs from the recommended option.
      deviation: c.freeText || (typeof rec === 'string' && rec !== '' && c.label !== rec),
    };
  });
}

function main(env = process.env, now = () => new Date()) {
  if (String(env.AI_SDLC_QUESTION_GATE || '').toLowerCase() === 'off') return [];
  const input = JSON.parse(readStdinSync());
  if (!input || input.tool_name !== 'AskUserQuestion') return [];
  const projectDir = resolve(env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  const toolInput = input.tool_input || {};
  const id = questionId(toolInput, str(input.session_id));
  const records = labelRecords({
    input,
    recommended: loggedRecommendation(projectDir, id, now()),
    now,
  });
  appendGateLog(projectDir, records, now());
  return records;
}

if (require.main === module) {
  try {
    main();
  } catch {
    // never blocks: a label that cannot be written is simply missing
  }
  process.exit(0);
}

module.exports = { FREE_TEXT_LABEL, classify, labelRecords, loggedRecommendation, main };
