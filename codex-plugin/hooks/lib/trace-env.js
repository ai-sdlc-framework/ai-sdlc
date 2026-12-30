// Generated from ai-sdlc-plugin/hooks/lib/trace-env.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Exports the trace id of the task run into a hook's environment (AISDLC-1694), so what the hook
 * records or spawns carries it. Same rule as pipeline-cli `telemetry/claim-trace.ts`: the id on
 * this session's inflight claim (else the task's) wins over an inherited value. Never throws.
 */
'use strict';

const { randomBytes } = require('crypto');
const { readdirSync, readFileSync } = require('fs');
const { join } = require('path');

const TRACE_ID = /^(?!0{32})[0-9a-f]{32}$/;
const TRACEPARENT = /^(?!ff)[0-9a-f]{2}-([0-9a-f]{32})-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}$/;
const WORKTREE = /^(.*)[\\/]\.worktrees[\\/]([^\\/]+)/;

const valid = (v) => (typeof v === 'string' && TRACE_ID.test(v) ? v : undefined);
const parentId = (v) => valid(TRACEPARENT.exec(v || '')?.[1]);

function claimedTraceId(env, cwd) {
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
    claims.find((c) => session !== undefined && c?.workerId === session) ??
    claims.find((c) => task !== undefined && c?.taskId?.toLowerCase() === task);
  return valid(claim?.traceId);
}

function applyTraceEnv(env = process.env, cwd = process.cwd()) {
  try {
    const id = claimedTraceId(env, cwd) ?? valid(env.AI_SDLC_TRACE_ID) ?? parentId(env.TRACEPARENT);
    if (!id) return;
    env.AI_SDLC_TRACE_ID = id;
    if (parentId(env.TRACEPARENT) !== id) {
      env.TRACEPARENT = `00-${id}-${randomBytes(8).toString('hex')}-01`;
    }
  } catch {
    // a trace id never fails a hook
  }
}

module.exports = { applyTraceEnv };
