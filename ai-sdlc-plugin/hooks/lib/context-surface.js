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
const { join, basename } = require('path');

const {
  MOMENTS,
  DEFAULT_BUDGET,
  DEFAULT_PROFILES,
  parseConfig,
  validateConfig,
  resolveProfile,
} = require('./context-profiles.js');
const { knowledgeSessionSync } = require('./knowledge-sync.js');
const HOOK_EVENT = {
  sessionStart: 'SessionStart',
  taskClaim: 'SubagentStart',
  userPrompt: 'UserPromptSubmit',
  toolTouch: 'PreToolUse',
  // PreCompact cannot inject context and fires before the summary exists; the retrieval runs on the
  // post-compaction SessionStart (source=compact), where the summary is in the transcript.
  compaction: 'SessionStart',
};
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

function extractKey(moment, input, env, projectDir) {
  const ti = input.tool_input || {};
  switch (moment) {
    case 'userPrompt':
      return typeof input.prompt === 'string' ? input.prompt : '';
    case 'toolTouch':
      return String(ti.file_path || ti.path || ti.command || '');
    case 'taskClaim':
      return String(input.prompt || input.description || env.AI_SDLC_ACTIVE_TASK_ID || '');
    case 'compaction':
      return String(input.summary || readCompactSummary(input.transcript_path) || '');
    default:
      return [env.AI_SDLC_ACTIVE_TASK_ID, basename(projectDir)].filter(Boolean).join(' ');
  }
}

function resolveCli(projectDir, env) {
  if (env.AI_SDLC_CONTEXT_CLI) return { cmd: env.AI_SDLC_CONTEXT_CLI, pre: [] };
  const local = join(projectDir, 'pipeline-cli', 'bin', 'cli-context.mjs');
  if (existsSync(local)) return { cmd: process.execPath, pre: [local] };
  return { cmd: 'cli-context', pre: [] };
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

/**
 * @returns {object|null} hook output JSON, or null for no injection.
 */
function surface(moment, input, env, projectDir, spawn = spawnSync) {
  try {
    const profile = loadProfile(projectDir, resolveRole(env), env.AI_SDLC_CONTEXT_MODEL);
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
    const cap = openRateCap(projectDir, session, profile.maxInjectionsPerNTurns);
    if (cap && cap.capped) {
      recordRateCapped(projectDir, session, moment, cap.turn, profile.maxInjectionsPerNTurns);
      return null;
    }
    const cli = resolveCli(projectDir, env);
    const queryKey = key.slice(0, 2000);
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
        additionalContext: render(moment, hits),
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
    line = knowledgeSessionSync(projectDir, resolveCli(projectDir, env), deps);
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
  MOMENTS,
};
