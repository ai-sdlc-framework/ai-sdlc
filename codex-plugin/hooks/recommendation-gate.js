// Generated from ai-sdlc-plugin/hooks/recommendation-gate.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AI-SDLC recommendation gate (Stop; AISDLC-1798). Active only in a planner
 * session of the hierarchy. A last reply that recommends an action or asks for a
 * go, names no task, decision or pull request and follows no ledger entry of the
 * same turn is sent back once, with the three ways to handle it. A turn that
 * already continues because of a Stop hook is never sent back, and any error
 * allows the reply. The checks live in `lib/recommendation-gate.js`.
 */

'use strict';

// AISDLC-1694: carry the task run's trace id.
try {
  require('./lib/trace-env').applyTraceEnv();
} catch {
  // never fails the hook
}

const { join, resolve } = require('node:path');
const { readStdinSync } = require('./lib/read-stdin');
const { findRoster, readCurrentTurn } = require('./lib/question-gate');
const gate = require('./lib/recommendation-gate');
const { resolveSession } = require('./question-gate');

/**
 * The block result for this Stop event, or null to allow it.
 *
 * @param {object} input hook input.
 * @param {object} [options] test seams: `env`, `sessionOf`.
 */
function recommendationGate(input, options = {}) {
  try {
    const env = options.env || process.env;
    if (!input || input.stop_hook_active) return null;
    const boardDir = findRoster(input, env);
    if (!boardDir) return null;
    const root = resolve(boardDir, '..', '..');
    const turn = readCurrentTurn(input.transcript_path);
    const result = gate.judgeReply({
      reply:
        typeof input.last_assistant_message === 'string'
          ? input.last_assistant_message
          : gate.lastReplyText(turn),
      turn,
      prefix: gate.readTaskPrefix(root),
      ledgerFile: join(root, '.claude', 'memory', 'handoff_ledger_planner.jsonl'),
    });
    if (result.decision !== 'block') return null;
    // The session lookup reads the process tree, so it runs only for a reply that would go back.
    const session = (options.sessionOf || resolveSession)(input, env);
    if (!session || session.role !== 'planner') return null;
    gate.appendSendBackLog(root, {
      sessionId: typeof input.session_id === 'string' ? input.session_id : '',
      sessionName: session.name,
      excerpts: result.excerpts,
    });
    return { decision: 'block', reason: result.reason };
  } catch {
    return null;
  }
}

if (require.main === module) {
  try {
    const result = recommendationGate(JSON.parse(readStdinSync()));
    if (result) process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch {
    // fail open: the reply goes through
  }
  process.exit(0);
}

module.exports = { recommendationGate };
