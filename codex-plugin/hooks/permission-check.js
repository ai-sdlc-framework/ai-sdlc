// Generated from ai-sdlc-plugin/hooks/permission-check.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AI-SDLC Permission Check Hook (PermissionRequest)
 *
 * Provides a hard deny at the permission layer for blocked actions.
 * This complements the PreToolUse enforcement hook — while that hook
 * blocks commands after they're submitted, this hook denies the
 * permission request before the tool is even invoked.
 *
 * Returns permissionDecision: 'deny' for commands matching blockedActions.
 */

// AISDLC-1694: carry the task run's trace id.
try {
  require('./lib/trace-env').applyTraceEnv();
} catch {
  // never fails the hook
}

const { appendFileSync, mkdirSync, readFileSync, realpathSync } = require('fs');
const { tmpdir } = require('os');
const { join } = require('path');
const { execSync } = require('child_process');
const { readStdinSync } = require('./lib/read-stdin');
const { cliCommand } = require('./lib/cli-command');
const { decideExecutorPrompt } = require('./lib/executor-permission');

// ── Read stdin ───────────────────────────────────────────────────────

let input;
try {
  // fd 0 with the EAGAIN retry loop (AISDLC-605); never '/dev/stdin'.
  const raw = readStdinSync();
  input = JSON.parse(raw);
} catch {
  process.exit(0);
}

// ── Executor role (AISDLC-1549) ──────────────────────────────────────
// Existing blockedActions denies keep their decision; every other prompt is answered at once,
// because no human watches an executor pane. Other roles keep the original behaviour.

const isExecutor = process.env.AI_SDLC_HIERARCHY_ROLE === 'executor';

/** End the hook: an executor always gets an answer, any other role gets no decision. */
function finish() {
  if (isExecutor) answerExecutorPrompt(input, process.env.CLAUDE_PROJECT_DIR || process.cwd());
  process.exit(0);
}

const command = input?.tool_input?.command;
if (!command || typeof command !== 'string' || !command.trim()) {
  finish();
}

// ── Find project root and load agent-role.yaml ───────────────────

const projectDir =
  process.env.CLAUDE_PROJECT_DIR ||
  (() => {
    try {
      return execSync('git rev-parse --show-toplevel', { encoding: 'utf-8' }).trim();
    } catch {
      return process.cwd();
    }
  })();

const agentRolePath = join(projectDir, '.ai-sdlc', 'agent-role.yaml');

let blockedActions;
try {
  const yaml = readFileSync(agentRolePath, 'utf-8');
  blockedActions = parseBlockedActions(yaml);
} catch {
  finish();
}

if (!blockedActions || blockedActions.length === 0) {
  finish();
}

// ── Check command against blocked actions ─────────────────────────

const trimmed = String(command).trim();

for (const pattern of blockedActions) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const regexStr = escaped.replace(/\*/g, '.*');
  const regex = new RegExp(`^${regexStr}$`, 'i');

  if (regex.test(trimmed)) {
    const result = {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        permissionDecision: 'deny',
        permissionDecisionReason:
          `Blocked by AI-SDLC governance: blockedActions pattern '${pattern}' (.ai-sdlc/agent-role.yaml). ` +
          `Next step: use the sanctioned alternative for the same goal, or record the need with ` +
          `'${cliCommand('cli-decisions.mjs')} escalate'.`,
      },
    };
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exit(0);
  }
}

finish();

// ── Executor prompt answers ──────────────────────────────────────

/** Task worktree for this prompt: the `.worktrees/<id>` enclosing cwd, else the executor's task. */
function taskWorktree(cwd, projectDir) {
  // The executor's task env wins over any `/.worktrees/<x>` in the payload cwd.
  const id = process.env.AI_SDLC_ACTIVE_TASK_ID || process.env.AI_SDLC_EXECUTOR_TASK;
  if (id) return join(projectDir, '.worktrees', id.toLowerCase());
  // No task env: the payload cwd is not trusted to name the worktree (it could be a sibling task's).
  void cwd;
  return null;
}

function realOr(p) {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

function answerExecutorPrompt(payload, projectDir) {
  const cwd = typeof payload?.cwd === 'string' ? payload.cwd : process.cwd();
  const worktree = taskWorktree(cwd, projectDir);
  const tempDirs = [...new Set([tmpdir(), '/tmp', '/private/tmp'].flatMap((d) => [d, realOr(d)]))];
  const scratch = typeof payload?.scratchpad_dir === 'string' ? payload.scratchpad_dir : null;
  const result = decideExecutorPrompt(payload, {
    cwd,
    worktree,
    tempDirs,
    scratch,
    home: process.env.HOME || '/',
  });
  try {
    const dir = join(projectDir, '.ai-sdlc', 'dispatch', 'audit');
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      join(dir, 'executor-permission.jsonl'),
      JSON.stringify({
        at: new Date().toISOString(),
        decision: result.decision,
        kind: result.kind,
        tool: payload?.tool_name ?? null,
        input: result.summary,
        worktree,
        session: process.env.AI_SDLC_HIERARCHY_SESSION ?? null,
      }) + '\n',
    );
  } catch {
    /* an unwritable audit log must not delay the answer */
  }
  const decision =
    result.decision === 'allow'
      ? { behavior: 'allow' }
      : { behavior: 'deny', message: result.reason };
  process.stdout.write(
    JSON.stringify(
      {
        hookSpecificOutput: {
          hookEventName: 'PermissionRequest',
          permissionDecision: result.decision,
          ...(result.reason ? { permissionDecisionReason: result.reason } : {}),
          decision,
        },
      },
      null,
      2,
    ) + '\n',
  );
}

// ── Simple YAML parser ───────────────────────────────────────────

function parseBlockedActions(yaml) {
  const lines = yaml.split('\n');
  const actions = [];
  let inSection = false;

  for (const line of lines) {
    if (/^\s*blockedActions:\s*$/.test(line)) {
      inSection = true;
      continue;
    }
    if (inSection) {
      if (/^[a-zA-Z]/.test(line)) break;
      if (/^\s*$/.test(line)) continue;
      const match = line.match(/^\s+-\s+['"]?(.+?)['"]?\s*$/);
      if (match) actions.push(match[1]);
    }
  }

  return actions;
}
