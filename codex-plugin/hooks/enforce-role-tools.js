// Generated from ai-sdlc-plugin/hooks/enforce-role-tools.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AI-SDLC Role Tool Enforcement Hook (PreToolUse)
 *
 * Enforces `governance.roles.<role>.blockedTools` from `.ai-sdlc/agent-role.yaml`
 * for RFC-0051 hierarchy sessions. An executor session, by default, may not
 * message anyone but the dispatch session, may not answer / resolve / override a
 * decision, and may not create a top-level task. The rules, their matchers and
 * their wording live in `lib/role-tool-policy.js`; the same module renders the
 * executor skill's hard-rule text, so narration and enforcement cannot drift.
 *
 * Which session is this? The roster (`<board>/hierarchy.json`) names the sessions
 * by pid; the session is the nearest running roster entry among this process's
 * ancestors, and only when that pid is a claude process (`lib/hierarchy-role.js`).
 *
 * AISDLC-1916: the role set at launch (`AI_SDLC_ROLE`, `AI_SDLC_HIERARCHY_ROLE`)
 * also counts. In Claude Code its rules apply on top of the roster's, so it
 * never widens a session. Codex has only that value, and without it every call
 * in a task worktree is refused. Calls are read through `lib/tool-call.js`.
 *
 * One check needs no role (RFC-0073, DEC-0743): a command that writes an
 * extension through the control service is refused to every session, before the
 * roster lookup and outside the policy file.
 *
 * Fail posture (for the role rules):
 *  - a session that is not in a hierarchy (no roster) or whose role cannot be
 *    resolved is treated as the operator and no role rule blocks it; an internal error
 *    before the role is known allows the call, so a crash can never wedge a session;
 *  - once the role resolves to EXECUTOR the hook fails CLOSED: an unreadable or
 *    invalid policy, or any evaluation error, applies the strict executor
 *    defaults (never a relaxation), and a call that cannot be evaluated at all is
 *    refused;
 *  - the non-hierarchy path spawns nothing: a plain filesystem check for the
 *    roster runs first, and everything heavier is required and run only after it.
 *
 * This is a guard against a session's own mistakes, not a sandbox: a static
 * matcher cannot see `eval`, encoded payloads or names built at run time.
 */

'use strict';

// AISDLC-1694: carry the task run's trace id.
try {
  require('./lib/trace-env').applyTraceEnv();
} catch {
  // never fails the hook
}

const { existsSync, readFileSync } = require('fs');
const { dirname, join, resolve } = require('path');
const { ROLE_SKILL } = require('./lib/hierarchy-role');
const {
  parseToolCall,
  isCodexInput,
  inTaskWorktree,
  codexProjectDir,
  launchRoles,
} = require('./lib/tool-call');

function deny(reason) {
  process.stdout.write(
    JSON.stringify(
      {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: `Blocked by AI-SDLC governance policy: ${reason}`,
        },
      },
      null,
      2,
    ) + '\n',
  );
  process.exit(0);
}

/**
 * Locate the roster with plain filesystem checks only (no git, no ps): the board
 * directory from the environment, else `.ai-sdlc/dispatch` under the project
 * directory or the nearest ancestor of the tool's cwd that has one.
 * Returns `{ boardDir, projectDir }` or null.
 */
function findRoster(input) {
  const rosterIn = (board) => existsSync(join(board, 'hierarchy.json'));
  const envBoard = process.env.AI_SDLC_DISPATCH_BOARD_DIR;
  const start = resolve(
    process.env.CLAUDE_PROJECT_DIR ||
      (input && typeof input.cwd === 'string' ? input.cwd : '') ||
      process.cwd(),
  );
  if (envBoard) {
    return rosterIn(envBoard) ? { boardDir: envBoard, projectDir: start } : null;
  }
  let dir = start;
  for (let depth = 0; depth < 12; depth += 1) {
    const board = join(dir, '.ai-sdlc', 'dispatch');
    if (rosterIn(board)) return { boardDir: board, projectDir: dir };
    if (process.env.CLAUDE_PROJECT_DIR) return null; // an explicit project dir is not searched upward
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** AISDLC-1911: only a person writes extensions, so no session may, with or without a role. */
function denyExtensionWrite(call) {
  const commands = call.calls.filter(
    (c) => c.tool !== 'apply_patch' && typeof c.input.command === 'string',
  );
  if (commands.length === 0) return;
  const { extensionWriteIn } = require('./lib/role-tool-policy');
  if (commands.some((c) => extensionWriteIn(c.input.command))) {
    deny(
      'no agent session may change an extension through the control service (rule extension-write, ' +
        'RFC-0073): only a person makes these writes. Do not retry it in another spelling. ' +
        'Next step: ask the person to make the change in the desktop app; `extensions.list` and ' +
        '`extensions.show` stay available to the sessions that may call the service.',
    );
  }
}

let codexCall = false;

function main() {
  // fd 0 (not /dev/stdin): the device-file path fails on some Linux runners.
  const input = JSON.parse(readFileSync(0, 'utf-8'));
  codexCall = isCodexInput(input);
  const call = parseToolCall(input);
  if (call.tool === '') return;
  denyExtensionWrite(call);

  // AISDLC-1916: Codex has no claude parent process, so only the launch value gives a role.
  const roles = launchRoles();
  if (call.codex && inTaskWorktree(call)) {
    if (call.refusal) {
      const reason = call.refusal;
      deny(reason);
    }
    if (roles.length === 0) {
      deny(
        'this Codex session has no role, so no call is allowed in a task worktree. ' +
          'Next step: start it with AI_SDLC_ROLE=developer (or the role it holds) set at launch.',
      );
    }
  }
  const launched = roles.filter((role) => role in ROLE_SKILL);

  // Not in a hierarchy: nothing to enforce, and nothing has been spawned or loaded.
  const found = findRoster(input);
  if (!found && launched.length === 0) return;
  const projectDir = found
    ? found.projectDir
    : resolve(
        call.codex ? codexProjectDir(call) : process.env.CLAUDE_PROJECT_DIR || call.cwd || '.',
      );
  const boardDir =
    found?.boardDir ||
    process.env.AI_SDLC_DISPATCH_BOARD_DIR ||
    join(projectDir, '.ai-sdlc', 'dispatch');

  const { resolveSessionRole, readRosterSessions, ancestorPids } = require('./lib/hierarchy-role');
  const {
    loadRoleBlockedTools,
    defaultRoleBlockedTools,
    callCouldMatch,
    decideForCall,
  } = require('./lib/role-tool-policy');

  // An unreadable policy resolves to the strict defaults, never to "no rules".
  let rulesByRole;
  try {
    rulesByRole = loadRoleBlockedTools(projectDir);
  } catch {
    rulesByRole = defaultRoleBlockedTools();
  }

  // Cheap, context-free pass first: most calls cannot match any rule, and those
  // never pay for a session lookup. An error in the pass counts as "could match".
  let candidates;
  try {
    candidates = callCouldMatch(rulesByRole, call);
  } catch {
    candidates = true;
  }
  if (!candidates) return;

  const dispatch = readRosterSessions(boardDir).find((s) => s.role === 'operator-dispatch');
  const sessions = launched.map((role) => ({
    role,
    name: process.env.AI_SDLC_HIERARCHY_SESSION || '',
    dispatchName: dispatch ? dispatch.name : null,
  }));
  // The launch value adds to the roster, never replaces it: it cannot widen a session.
  if (found && !call.codex) {
    const rostered = resolveSessionRole({
      boardDir,
      pids: ancestorPids(),
      onMismatch: ({ pid, role, name, comm }) =>
        process.stderr.write(
          `[ai-sdlc] role tool rules NOT enforced: roster entry '${name}' (${role}) matches pid ${pid}, ` +
            `but that process is '${String(comm)
              .replace(/[^\x20-\x7e]/g, '?')
              .slice(0, 64)}', not claude\n`,
        ),
    });
    if (rostered) sessions.unshift(rostered);
  }

  for (const session of sessions) {
    const message = decideForCall(session, (role) => rulesByRole[role], call, boardDir, {
      projectDir,
      cwd: call.cwd || undefined,
    });
    if (message) deny(message);
  }
}

try {
  main();
} catch (err) {
  // Before the role is known a crash allows the call; after it, decideForSession
  // has already failed closed for an executor. Codex runs a call whose hook
  // breaks unless the hook exits 2 (AISDLC-1916).
  if (codexCall) {
    process.stderr.write(`enforce-role-tools: ${err.message}\n`);
    process.exit(2);
  }
}
process.exit(0);
