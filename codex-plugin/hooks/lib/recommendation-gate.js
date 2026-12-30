// Generated from ai-sdlc-plugin/hooks/lib/recommendation-gate.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Recommendation gate (AISDLC-1798): the logic behind the planner's Stop hook
 * (`hooks/recommendation-gate.js`). A reply that recommends an action or asks for
 * a go must name a task, decision or pull request for it, or the turn must have
 * recorded a ledger entry; otherwise the reply is sent back once.
 *
 * It only reads. It files, decides and posts nothing.
 */

'use strict';

const { appendFileSync, mkdirSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { RECOMMENDATION_PHRASES } = require('./recommendation-phrases');
// The hooks' mirror of the one work-item id parser (AISDLC-1877).
const { WORK_ITEM_ID_SOURCE } = require('../hierarchy/work-item-id.ts');

const PHRASES = RECOMMENDATION_PHRASES.map((re) => new RegExp(re.source, 'i'));

/** Most characters of an offending block kept in the message and the log. */
const EXCERPT_CHARS = 160;

const SEND_BACK_WAYS =
  'Handle each one in this turn, one of three ways: ' +
  '(1) class (a), cheap to reverse: do it or file it now and name the task or pull request; ' +
  '(2) class (b): open a decision with a timebox that takes the recommended option when it lapses ' +
  '(`cli-decisions add ... --timebox PT10H --autonomous-fallback <id>`) and name the DEC id; ' +
  '(3) only what the operator alone can do: record it with `cli-hierarchy handoff note --role planner ' +
  '--kind asked --ref <key> --summary "<question>" --operator-only <legal|money|credentials|identity|outward-post>`. ' +
  'An explicit no or hold from the operator stands: name the task, decision or ledger entry that records it.';

/** A pull request or issue written as `#12`, `PR 12` or a URL. */
const NUMBER_REF = /(?:^|[\s([])#\d+\b|\bPR\s*#?\d+\b|\/(?:pull|issues)\/\d+\b/i;

/**
 * Does the text name a task, decision or pull request? A work-item id counts
 * only with the backlog task prefix `prefix`, `DEC` or a tracker prefix, so
 * that "UTF-8" is not a reference.
 */
function namesReference(text, prefix = 'AISDLC') {
  if (NUMBER_REF.test(text)) return true;
  const own = String(prefix).replace(/[^A-Za-z0-9]/g, '') || 'AISDLC';
  const accepted = [own.toUpperCase(), 'DEC', 'GH', 'JIRA', 'LINEAR'];
  const ids = String(text).matchAll(new RegExp(`\\b${WORK_ITEM_ID_SOURCE}`, 'gi'));
  return [...ids].some(([id]) => accepted.includes(id.split('-')[0].toUpperCase()));
}

/** The backlog task prefix of the repository, or undefined. */
function readTaskPrefix(root) {
  try {
    const text = readFileSync(join(root, 'backlog', 'config.yml'), 'utf-8');
    const m = /^task_prefix:\s*['"]?([A-Za-z0-9]+)/m.exec(text);
    return m ? m[1] : undefined;
  } catch {
    return undefined;
  }
}

/** Fenced code and quoted lines are not the planner speaking. */
function ownProse(reply) {
  return String(reply)
    .replace(/^ {0,3}(```|~~~)[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, '\n')
    .replace(/^\s*>.*$/gm, '');
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
/** A table row or a heading is a block of its own. */
const OWN_LINE = /^\s*(?:\||#{1,6}\s)/;

/** A line that only introduces what follows: a heading, a bold line, or text ending in a colon. */
const INTRO = /^(?:#{1,6}\s.*|\*\*[^*]+\*\*\W*|.*:\W*)$/;

/** The reply as blocks: paragraphs, list items, headings and table rows. */
function splitBlocks(reply) {
  const blocks = [];
  let open = null;
  for (const line of ownProse(reply).split('\n')) {
    if (!line.trim()) {
      open = null;
      continue;
    }
    const item = LIST_ITEM.test(line) || /^\s*\|/.test(line);
    const alone = OWN_LINE.test(line);
    if (open && !item && !alone) {
      open.text += ` ${line.trim()}`;
    } else {
      const block = { text: line.trim(), item };
      blocks.push(block);
      open = alone ? null : block;
    }
  }
  return blocks;
}

/**
 * The blocks that recommend or ask and name no reference. A block that only
 * introduces a list or table is covered when every item of it carries a
 * reference.
 */
function unrecordedRecommendations(reply, prefix) {
  const names = (b) => namesReference(b.text, prefix);
  const blocks = splitBlocks(reply);
  const found = [];
  blocks.forEach((block, i) => {
    if (names(block) || !PHRASES.some((re) => re.test(block.text))) return;
    if (INTRO.test(block.text)) {
      const items = [];
      for (let j = i + 1; j < blocks.length && blocks[j].item; j += 1) items.push(blocks[j]);
      if (items.length > 0 && items.every(names)) return;
    }
    found.push(block.text.slice(0, EXCERPT_CHARS));
  });
  return found;
}

/** True when the ledger file holds an entry written at or after `sinceMs`. */
function ledgerEntrySince(ledgerFile, sinceMs) {
  let text;
  try {
    text = readFileSync(ledgerFile, 'utf-8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return false;
    throw e;
  }
  return text.split('\n').some((line) => {
    try {
      return Date.parse(JSON.parse(line).at) >= sinceMs;
    } catch {
      return false;
    }
  });
}

/** The text of the newest assistant entry of the turn that has text. */
function lastReplyText(turn) {
  for (let i = turn.length - 1; i >= 0; i -= 1) {
    const e = turn[i];
    const c = e && e.message && e.message.content;
    if (!e || e.type !== 'assistant' || e.isSidechain || !Array.isArray(c)) continue;
    const text = c
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n');
    if (text.trim()) return text;
  }
  return '';
}

/**
 * The verdict for one reply.
 *
 * @param {object} args
 * @param {string} args.reply the last reply.
 * @param {object[]} args.turn current-turn transcript entries, opening prompt first.
 * @param {string} args.ledgerFile the planner's ledger.
 * @param {string} [args.prefix] backlog task prefix.
 * @returns {{ decision: 'allow' } | { decision: 'block', reason: string, excerpts: string[] }}
 */
function judgeReply({ reply, turn, ledgerFile, prefix }) {
  const excerpts = unrecordedRecommendations(reply, prefix);
  if (excerpts.length === 0) return { decision: 'allow' };
  // Without the turn's start an entry of this turn cannot be told from an old one: allow.
  const since = Date.parse((turn[0] && turn[0].timestamp) || '');
  if (Number.isNaN(since) || ledgerEntrySince(ledgerFile, since)) return { decision: 'allow' };
  const listed = excerpts
    .slice(0, 3)
    .map((e) => `- ${e}`)
    .join('\n');
  return {
    decision: 'block',
    excerpts,
    reason:
      'AI-SDLC recommendation gate: your reply recommends an action or asks for a go without ' +
      `naming where it is recorded, and no reply does not mean no:\n${listed}\n${SEND_BACK_WAYS}`,
  };
}

/** Log one send-back, so false alarms can be counted. A write failure is swallowed. */
function appendSendBackLog(root, record, now = new Date()) {
  try {
    const file = join(
      root,
      '.ai-sdlc',
      'artifacts',
      '_recommendation-gate',
      `log-${now.toISOString().slice(0, 10)}.jsonl`,
    );
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ ts: now.toISOString(), ...record })}\n`);
  } catch {
    // logging never changes the outcome
  }
}

module.exports = {
  namesReference,
  readTaskPrefix,
  splitBlocks,
  unrecordedRecommendations,
  ledgerEntrySince,
  lastReplyText,
  judgeReply,
  appendSendBackLog,
};
