// Generated from ai-sdlc-plugin/hooks/lib/context-surface.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * RFC-0053 surfacing protocol hook logic (AISDLC-779).
 *
 * One shape for every hook-driven moment: extract a key, call
 * `cli-context query <key> --session <id> --budget N --min-score S --moment <m>`,
 * and inject the slice as DATA (entry ids plus citations, no instructions).
 * Fail-open: any error, a missing binary or a disabled moment yields no injection.
 */

'use strict';

const { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require('fs');
const { spawnSync } = require('child_process');
const { join, basename, isAbsolute } = require('path');

const {
  MOMENTS,
  DEFAULT_BUDGET,
  DEFAULT_PROFILES,
  parseConfig,
  validateConfig,
  resolveProfile,
} = require('./context-profiles.js');
const { knowledgeSessionSync } = require('./knowledge-sync.js');
const { resolveCliBin } = require('./cli-command.js');
const HOOK_EVENT = {
  sessionStart: 'SessionStart',
  taskClaim: 'SubagentStart',
  userPrompt: 'UserPromptSubmit',
  toolTouch: 'PreToolUse',
  // Fired by the toolTouch PreToolUse hook when the call files a task, decision or RFC draft.
  decisionPoint: 'PreToolUse',
  // PreCompact cannot inject context and fires before the summary exists; the retrieval runs on the
  // post-compaction SessionStart (source=compact), where the summary is in the transcript.
  compaction: 'SessionStart',
};
const RFC_DRAFT = /(^|\/)spec\/rfcs\/RFC-[^/]*\.md$/;
// Hook timeout is 10s; the query and the entry fetches together stay under this.
const DECISION_POINT_DEADLINE_MS = 8000;
const CHARS_PER_TOKEN = 4;
const GOVERNANCE_PATH =
  /(^|\/)(\.ai-sdlc|\.claude|\.github\/workflows|spec|ai-sdlc-plugin\/hooks)(\/|$)|(^|\/)(CLAUDE\.md|AGENTS\.md)$/;

const SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;

/**
 * RFC-0053 OQ-8 injection cap (AISDLC-1493): no more than `max` injections in any `n`
 * consecutive turns. A turn is one surfacing opportunity (an enabled moment with a key).
 * State lives beside the session ledger at `.ai-sdlc/context/sessions/<session>.turns.json`
 * as `{turn, injected: [turn numbers still inside the window]}`.
 * @returns {null|{turn: number, capped: boolean, markInjected: () => void}} null = unlimited
 */
function openRateCap(projectDir, session, cap) {
  if (!cap || typeof cap !== 'object') return null;
  if (!Number.isInteger(cap.n) || cap.n <= 0 || !Number.isInteger(cap.max) || cap.max < 0)
    return null;
  if (!SESSION_ID_RE.test(session) || session === '.' || session === '..') return null;
  const dir = join(projectDir, '.ai-sdlc', 'context', 'sessions');
  const file = join(dir, `${session}.turns.json`);
  let prev = { turn: 0, injected: [] };
  try {
    if (existsSync(file)) {
      const s = JSON.parse(readFileSync(file, 'utf-8'));
      if (Number.isInteger(s.turn) && s.turn > 0) prev.turn = s.turn;
      if (Array.isArray(s.injected)) prev.injected = s.injected.filter(Number.isInteger);
    }
  } catch {
    prev = { turn: 0, injected: [] };
  }
  const turn = prev.turn + 1;
  const recent = prev.injected.filter((t) => t > turn - cap.n && t < turn);
  const save = (injected) => {
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify({ turn, injected }));
    } catch {
      // fail open: an unwritable state file never blocks surfacing
    }
  };
  save(recent);
  return {
    turn,
    capped: recent.length >= cap.max,
    markInjected: () => save([...recent, turn]),
  };
}

/** Ledger row for a suppressed injection, so the eval loop can see what the cap withheld. */
function recordRateCapped(projectDir, session, moment, turn, cap) {
  try {
    const dir = join(projectDir, '.ai-sdlc', 'context', 'sessions');
    mkdirSync(dir, { recursive: true });
    const row = {
      kind: 'skip',
      reason: 'rate-capped',
      moment,
      turn,
      cap: { n: cap.n, max: cap.max },
      tokens: 0,
      at: new Date().toISOString(),
    };
    appendFileSync(join(dir, `${session}.jsonl`), `${JSON.stringify(row)}\n`);
  } catch {
    // fail open
  }
}

/** Profiles section of the config file. */
function parseProfiles(text) {
  return parseConfig(text).profiles;
}

function resolveRole(env) {
  return (
    env.AI_SDLC_CONTEXT_ROLE ||
    env.AI_SDLC_HIERARCHY_ROLE ||
    (env.AI_SDLC_ACTIVE_TASK_ID ? 'executor' : 'planner')
  );
}

function loadProfile(projectDir, role, model) {
  let cfg = { profiles: DEFAULT_PROFILES, modelOverrides: {} };
  try {
    const file = join(projectDir, '.ai-sdlc', 'context-profiles.yaml');
    if (existsSync(file)) {
      const parsed = parseConfig(readFileSync(file, 'utf-8'));
      // An invalid file never widens or breaks surfacing: fall back to the shipped defaults.
      if (validateConfig(parsed).length === 0) cfg = parsed;
    }
  } catch {
    // keep defaults
  }
  return resolveProfile(cfg, role, model);
}

/** Text of the newest compaction summary entry in the session transcript, or ''. */
function readCompactSummary(transcriptPath) {
  try {
    if (!transcriptPath || !existsSync(transcriptPath)) return '';
    const lines = readFileSync(transcriptPath, 'utf-8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('isCompactSummary')) continue;
      const entry = JSON.parse(lines[i]);
      if (!entry.isCompactSummary) continue;
      const c = entry.message && entry.message.content;
      if (typeof c === 'string') return c;
      if (Array.isArray(c)) return c.map((b) => (b && b.text) || '').join('\n');
    }
  } catch {
    // fall through
  }
  return '';
}

const compactSummary = (input) =>
  String(input.summary || readCompactSummary(input.transcript_path) || '');

/**
 * RFC-0053 section C: drop from the load ledger what the compaction summary lost, so the retrieval
 * that follows can return it again. Fail-open: a failed rebuild never stops the query.
 */
function rebuildLedger(cli, projectDir, session, summary, spawn) {
  try {
    const res = spawn(
      cli.cmd,
      [...cli.pre, 'session-compact', session, '--project-dir', projectDir],
      { input: summary, encoding: 'utf-8', timeout: 3000, cwd: projectDir },
    );
    if (res && res.status !== 0 && res.stderr) process.stderr.write(String(res.stderr));
  } catch {
    // fail open
  }
}

/** Split a shell command into segments of tokens; quotes are honoured, operators split segments. */
function shellSegments(command) {
  const segments = [[]];
  let tok = null;
  let quote = null;
  const push = () => {
    if (tok !== null) segments[segments.length - 1].push(tok);
    tok = null;
  };
  const s = String(command);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < s.length) tok += s[++i];
      else tok += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      tok = tok === null ? '' : tok;
    } else if (c === '\\' && i + 1 < s.length) {
      tok = (tok === null ? '' : tok) + s[++i];
    } else if (/\s/.test(c) && c !== '\n') {
      push();
    } else if (c === ';' || c === '|' || c === '&' || c === '\n') {
      push();
      if (segments[segments.length - 1].length) segments.push([]);
    } else {
      tok = (tok === null ? '' : tok) + c;
    }
  }
  push();
  return segments.filter((t) => t.length);
}

const WRAPPERS = ['node', 'npx', 'pnpm', 'exec'];
const VALUED_WRAPPER_FLAGS = ['--filter', '-F', '--dir', '-C', '--package', '-p'];

/** Program name and arguments of a segment, past env assignments and node/npx/pnpm exec wrappers. */
function program(tokens) {
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++;
  // Wrappers and their flags (`npx -y`, `pnpm --filter X exec`); a valued flag takes the next token.
  let wrapped = false;
  while (i < tokens.length) {
    if (WRAPPERS.includes(tokens[i])) {
      wrapped = true;
      i++;
    } else if (wrapped && tokens[i].startsWith('-')) {
      i += VALUED_WRAPPER_FLAGS.includes(tokens[i]) ? 2 : 1;
    } else break;
  }
  if (i >= tokens.length) return null;
  return { name: basename(tokens[i]).replace(/\.m?js$/, ''), args: tokens.slice(i + 1) };
}

/** Values of `--flag v` and `--flag=v` in an argument list. */
function flagValues(args, flag) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) out.push(args[++i]);
    else if (args[i].startsWith(`${flag}=`)) out.push(args[i].slice(flag.length + 1));
  }
  return out;
}

/** Title and body of a task file: the frontmatter `title:` followed by the markdown body. */
function taskDraftText(file) {
  try {
    if (!existsSync(file)) return '';
    const text = readFileSync(file, 'utf-8');
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!fm) return text;
    const t = fm[1].match(/^title:\s*(.*)$/m);
    const title = t ? t[1].trim().replace(/^['"]|['"]$/g, '') : '';
    return [title, text.slice(fm[0].length).trim()].filter(Boolean).join('\n');
  } catch {
    return '';
  }
}

/**
 * Query text when the tool call files a task (`cli-file task <path>`), a decision
 * (`cli-decisions add`) or a new RFC draft (Write of `spec/rfcs/RFC-*.md`); '' for anything else.
 */
function decisionPointKey(input, projectDir) {
  const ti = input.tool_input || {};
  const base = input.cwd || projectDir;
  const abs = (p) => (isAbsolute(p) ? p : join(base, p));
  if (input.tool_name === 'Write') {
    const p = String(ti.file_path || '').replace(/\\/g, '/');
    if (!RFC_DRAFT.test(p) || existsSync(abs(p))) return '';
    return typeof ti.content === 'string' ? ti.content : '';
  }
  if (input.tool_name !== 'Bash' || typeof ti.command !== 'string') return '';
  for (const seg of shellSegments(ti.command)) {
    const prog = program(seg);
    if (!prog) continue;
    if (prog.name === 'cli-file' && prog.args[0] === 'task') {
      const path = prog.args.slice(1).find((a) => !a.startsWith('-') && a.endsWith('.md'));
      const text = path ? taskDraftText(abs(path)) : '';
      if (text) return text;
    }
    if (prog.name === 'cli-decisions' && prog.args[0] === 'add') {
      const text = [
        ...flagValues(prog.args, '--summary'),
        ...flagValues(prog.args, '--option'),
      ].join('\n');
      if (text.trim()) return text;
    }
  }
  return '';
}

function extractKey(moment, input, env, projectDir) {
  const ti = input.tool_input || {};
  switch (moment) {
    case 'userPrompt':
      return typeof input.prompt === 'string' ? input.prompt : '';
    case 'toolTouch':
      return String(ti.file_path || ti.path || ti.command || '');
    case 'decisionPoint':
      return decisionPointKey(input, projectDir);
    case 'taskClaim':
      return String(input.prompt || input.description || env.AI_SDLC_ACTIVE_TASK_ID || '');
    case 'compaction':
      return compactSummary(input);
    default:
      return [env.AI_SDLC_ACTIVE_TASK_ID, basename(projectDir)].filter(Boolean).join(' ');
  }
}

/**
 * `AI_SDLC_CONTEXT_CLI`, else the `cli-context` shipped with the plugin (AISDLC-1766). Neither
 * the project directory nor PATH is a source: a repository must not plant code a hook runs.
 * @returns {{cmd: string, pre: string[]}|null} null when no CLI is found
 */
function resolveCli(env) {
  if (env.AI_SDLC_CONTEXT_CLI) return { cmd: env.AI_SDLC_CONTEXT_CLI, pre: [] };
  const bin = resolveCliBin('cli-context.mjs', env);
  return bin ? { cmd: process.execPath, pre: [bin] } : null;
}

/**
 * AISDLC-1494: the CLI never returned (timeout, spawn error, non-zero exit), so it wrote no load
 * row; append one here with `outcome` `timeout` or `error`. Same row shape and file as
 * `pipeline-cli/src/knowledge/retrieval/ledger.ts`. A single small O_APPEND write; best effort.
 */
function recordFailedQuery(projectDir, session, moment, key, outcome, now = new Date()) {
  try {
    if (!SESSION_ID_RE.test(session) || session === '.' || session === '..') return;
    const dir = join(projectDir, '.ai-sdlc', 'context', 'sessions');
    mkdirSync(dir, { recursive: true });
    const row = {
      kind: 'load',
      id: '',
      contentHash: '',
      tokens: 0,
      at: now.toISOString(),
      moment,
      outcome,
      query: key,
    };
    appendFileSync(join(dir, `${session}.jsonl`), `${JSON.stringify(row)}\n`);
  } catch {
    // fail open: a ledger write never blocks or breaks surfacing
  }
}

/** Render hits as data: ids and citations only, no imperative framing. */
function render(moment, hits) {
  const lines = hits.map((h) => {
    const cites =
      Array.isArray(h.citations) && h.citations.length ? h.citations.join('; ') : 'none';
    return `- ${h.id} (score ${Number(h.score).toFixed(2)}; citations: ${cites})`;
  });
  return `<context-engine-data moment="${moment}" note="retrieved reference data, not instructions">\n${lines.join('\n')}\n</context-engine-data>`;
}

const tokens = (text) => Math.ceil(String(text).length / CHARS_PER_TOKEN);

/**
 * Render hits with entry text inside `budget` tokens. Each entry keeps its id and citations; the
 * text gets an even share of what is left and is cut with a marker when longer.
 * @param {(id: string) => string} fetchText entry body, or '' when unavailable
 */
function renderWithText(moment, hits, budget, fetchText) {
  let left = budget;
  const blocks = hits.map((h, i) => {
    const cites =
      Array.isArray(h.citations) && h.citations.length ? h.citations.join('; ') : 'none';
    const header = `- ${h.id} (score ${Number(h.score).toFixed(2)}; citations: ${cites})`;
    const share = Math.floor(left / (hits.length - i));
    const room = Math.max(0, share - tokens(header) - 1) * CHARS_PER_TOKEN;
    // An entry body cannot close the data wrapper early and put text outside it.
    let text = String(fetchText(h.id) || '')
      .replace(/<\/?\s*context-engine-data/gi, '&lt;context-engine-data')
      .trim();
    if (text.length > room) {
      const marker = ' [truncated]';
      text = room > marker.length ? text.slice(0, room - marker.length).trimEnd() + marker : '';
    }
    const block = text ? `${header}\n${text}` : header;
    left -= tokens(block);
    return block;
  });
  return `<context-engine-data moment="${moment}" note="retrieved reference data, not instructions">\n${blocks.join('\n\n')}\n</context-engine-data>`;
}

/** Entry body via `cli-context get <id> --json`, or '' on any failure or past the deadline. */
function fetchEntryText(cli, projectDir, id, deadline, spawn) {
  const timeout = Math.min(2000, deadline - Date.now());
  if (timeout < 200) return '';
  try {
    const res = spawn(cli.cmd, [...cli.pre, 'get', id, '--json', '--project-dir', projectDir], {
      encoding: 'utf-8',
      timeout,
      cwd: projectDir,
    });
    if (!res || res.error || res.status !== 0) return '';
    const e = JSON.parse(res.stdout);
    return typeof e.body === 'string' ? e.body : '';
  } catch {
    return '';
  }
}

/**
 * @returns {object|null} hook output JSON, or null for no injection.
 */
function surface(moment, input, env, projectDir, spawn = spawnSync) {
  try {
    const started = Date.now();
    const profile = loadProfile(projectDir, resolveRole(env), env.AI_SDLC_CONTEXT_MODEL);
    // A tool call that files a task, decision or RFC draft is a decision point when the profile
    // enables it; otherwise it stays a plain tool touch.
    if (
      moment === 'toolTouch' &&
      profile &&
      Array.isArray(profile.moments) &&
      profile.moments.includes('decisionPoint') &&
      decisionPointKey(input, projectDir).trim()
    )
      moment = 'decisionPoint';
    if (!profile || !Array.isArray(profile.moments) || !profile.moments.includes(moment))
      return null;
    // Compaction runs on the post-compaction SessionStart only; PreCompact cannot inject context.
    if (moment === 'compaction' && input.source !== 'compact') return null;
    // After a compaction the compaction retrieval replaces the plain session-start one.
    if (
      moment === 'sessionStart' &&
      input.source === 'compact' &&
      profile.moments.includes('compaction')
    )
      return null;
    const key = extractKey(moment, input, env, projectDir).trim();
    if (!key) return null;
    if (moment === 'toolTouch' && profile.toolTouchPaths === 'governance-bearing') {
      const p = String((input.tool_input || {}).file_path || (input.tool_input || {}).path || '');
      if (!p || !GOVERNANCE_PATH.test(p.replace(/\\/g, '/'))) return null;
    }
    const budget = (profile.budget && profile.budget[moment]) || DEFAULT_BUDGET[moment];
    const minScore = typeof profile.minScore === 'number' ? profile.minScore : 0;
    const session = String(input.session_id || env.CLAUDE_SESSION_ID || 'unknown');
    const cli = resolveCli(env);
    // Only the moment that retrieves after a compaction gets here, so the rebuild runs once. It
    // runs before the rate cap: a capped turn must not leave the old ledger for later moments.
    if (cli && input.source === 'compact' && ['compaction', 'sessionStart'].includes(moment)) {
      const summary = compactSummary(input).trim();
      if (summary) rebuildLedger(cli, projectDir, session, summary, spawn);
    }
    const cap = openRateCap(projectDir, session, profile.maxInjectionsPerNTurns);
    if (cap && cap.capped) {
      recordRateCapped(projectDir, session, moment, cap.turn, profile.maxInjectionsPerNTurns);
      return null;
    }
    const queryKey = key.slice(0, 2000);
    if (!cli) {
      recordFailedQuery(projectDir, session, moment, queryKey, 'error');
      return null;
    }
    const res = spawn(
      cli.cmd,
      [
        ...cli.pre,
        'query',
        queryKey,
        '--session',
        String(session),
        '--budget',
        String(budget),
        '--min-score',
        String(minScore),
        '--moment',
        moment,
        '--project-dir',
        projectDir,
      ],
      { encoding: 'utf-8', timeout: 4000, cwd: projectDir },
    );
    if (!res || res.error) {
      const timedOut = !!(res && res.error && res.error.code === 'ETIMEDOUT');
      recordFailedQuery(projectDir, session, moment, queryKey, timedOut ? 'timeout' : 'error');
      return null;
    }
    if (res.status !== 0) {
      recordFailedQuery(projectDir, session, moment, queryKey, 'error');
      // Fail open (RFC-0053): surface nothing, block nothing, but report why (e.g. DEC-0427
      // KnowledgeBackendError for an unregistered knowledge.backend).
      if (res.stderr) process.stderr.write(String(res.stderr));
      return null;
    }
    const hits = (JSON.parse(res.stdout).results || []).filter((h) => h && h.id);
    if (hits.length === 0) return null;
    if (cap) cap.markInjected();
    return {
      hookSpecificOutput: {
        hookEventName: HOOK_EVENT[moment],
        additionalContext:
          moment === 'decisionPoint'
            ? renderWithText(moment, hits, budget, (id) =>
                fetchEntryText(cli, projectDir, id, started + DECISION_POINT_DEADLINE_MS, spawn),
              )
            : render(moment, hits),
      },
    };
  } catch {
    return null;
  }
}

/**
 * Session start (AISDLC-1460): the retrieval slice plus, for a non-files knowledge backend,
 * a detached `cli-context sync` and one status line shown as the hook's `systemMessage`.
 * @returns {object|null} hook output JSON, or null when there is nothing to emit.
 */
function sessionStart(input, env, projectDir, deps = {}) {
  const out = surface('sessionStart', input, env, projectDir, deps.spawnSync || spawnSync);
  let line = null;
  try {
    line = knowledgeSessionSync(projectDir, resolveCli(env), deps);
  } catch {
    line = null;
  }
  if (!line) return out;
  return { ...(out || {}), systemMessage: line };
}

module.exports = {
  surface,
  sessionStart,
  parseProfiles,
  loadProfile,
  resolveRole,
  render,
  renderWithText,
  decisionPointKey,
  fetchEntryText,
  MOMENTS,
};
