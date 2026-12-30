// Generated from ai-sdlc-plugin/hooks/lib/run-record.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * The run record writer for the plugin hooks (RFC-0072, AISDLC-1901): `session` and `agent` events
 * for the run whose inflight claim this session holds. Same folder, modes and line shapes as
 * pipeline-cli `runs/record.ts` (a test holds them together). Ids, times and paths only. Never
 * throws; a failed write goes to the shared log.
 */
'use strict';

const {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} = require('fs');
const { homedir } = require('os');
const { join, resolve } = require('path');

const TRACE_ID = /^(?!0{32})[0-9a-f]{32}$/;
const WORKTREE = /^(.*)[\\/]\.worktrees[\\/]([^\\/]+)/;

function resolveRunsDir(env = process.env, home = homedir()) {
  const fromEnv = env.AI_SDLC_RUNS_DIR?.trim();
  return fromEnv ? resolve(fromEnv) : join(home, '.ai-sdlc', 'runs');
}

/**
 * The inflight claim this session holds: the one carrying its roster name, else a claim with no
 * worker name for the task of its environment or worktree. A rostered session never takes over
 * another worker's claim.
 */
function heldClaim(env, cwd) {
  const wt = WORKTREE.exec(cwd);
  const root = wt?.[1] ?? env.CLAUDE_PROJECT_DIR ?? cwd;
  const dir = join(
    env.AI_SDLC_DISPATCH_BOARD_DIR ?? join(root, '.ai-sdlc', 'dispatch'),
    'inflight',
  );
  const claims = [];
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.dispatch.json')) continue;
      try {
        claims.push(JSON.parse(readFileSync(join(dir, name), 'utf8')));
      } catch {
        // moved or torn
      }
    }
  } catch {
    return undefined;
  }
  const session = env.AI_SDLC_HIERARCHY_SESSION;
  const task = (env.AI_SDLC_ACTIVE_TASK_ID || env.AI_SDLC_EXECUTOR_TASK || wt?.[2])?.toLowerCase();
  const claim =
    claims.find((c) => session && c?.workerId === session) ??
    claims.find(
      (c) => task && c?.taskId?.toLowerCase() === task && (!session || c.workerId === undefined),
    );
  return TRACE_ID.test(claim?.traceId ?? '') ? claim : undefined;
}

/** A warning in the RFC-0071 log shape; hooks cannot import the ESM logger. */
function logFailure(env, event, err) {
  try {
    const set = env.AI_SDLC_LOG_DIR?.trim();
    if (set === 'off') return;
    const dir = set ? resolve(set) : join(homedir(), '.ai-sdlc', 'logs');
    const ts = new Date().toISOString();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const record = {
      v: 1,
      ts,
      level: 'warn',
      component: 'pipeline-cli',
      msg: 'run record write failed',
      pid: process.pid,
      attrs: { event, code: typeof err?.code === 'string' ? err.code : 'unknown' },
    };
    appendFileSync(
      join(dir, `pipeline-cli-${ts.slice(0, 10)}.jsonl`),
      `${JSON.stringify(record)}\n`,
      { mode: 0o600 },
    );
  } catch {
    // best effort
  }
}

function appendRunEvent(event, env = process.env) {
  try {
    const ts = new Date().toISOString();
    const dir = resolveRunsDir(env);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const file = join(dir, `runs-${ts.slice(0, 7)}.jsonl`);
    const fresh = !existsSync(file);
    appendFileSync(file, `${JSON.stringify({ v: 1, ts, ...event })}\n`, { mode: 0o600 });
    if (fresh) chmodSync(file, 0o600);
  } catch (err) {
    logFailure(env, event.event, err);
  }
}

function withClaim(input, env, build) {
  try {
    const cwd = (typeof input?.cwd === 'string' && input.cwd) || process.cwd();
    const claim = heldClaim(env, cwd);
    if (claim) appendRunEvent(build(claim.traceId), env);
  } catch {
    // the record never fails a hook
  }
}

const text = (v) => (typeof v === 'string' && v ? v : undefined);

/** `SessionStart`: the session now working on the run (after a clear, restart or resume). */
function recordSessionStart(input, env = process.env) {
  const sessionId = text(input?.session_id);
  if (!sessionId) return;
  withClaim(input, env, (runId) => ({
    event: 'session',
    runId,
    sessionId,
    harness: 'claude-code',
    transcript: text(input.transcript_path),
    reason: text(input.source) ?? 'startup',
  }));
}

/** `SubagentStart`: a developer, reviewer or other subagent of the run. */
function recordAgentStart(input, env = process.env) {
  const agentId = text(input?.agent_id);
  if (!agentId) return;
  withClaim(input, env, (runId) => ({
    event: 'agent',
    runId,
    sessionId: text(input.session_id),
    agentId,
    agentType: text(input.agent_type),
  }));
}

module.exports = { recordSessionStart, recordAgentStart, resolveRunsDir };
