// Generated from ai-sdlc-plugin/hooks/lib/tool-call.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AISDLC-1916 (RFC-0074): one shape for the tool calls of Claude Code and Codex.
 *
 * The guards read only what {@link parseToolCall} returns: the action (run,
 * write or read), its paths and its command. A Codex `apply_patch` call becomes
 * one write per file it touches, and a move touches both paths.
 *
 * Codex input is recorded in `lib/fixtures/codex/`; it is told apart by
 * `turn_id` (Claude Code sends none) or the `apply_patch` tool name.
 */

'use strict';

const { realpathSync } = require('fs');
const { basename, dirname, join, resolve } = require('path');
const { execFileSync } = require('child_process');

const CLAUDE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit']);
const CLAUDE_READ_TOOLS = new Set(['Read', 'Glob', 'Grep']);

/** Launch values that name a role: pipeline agents and RFC-0051 sessions. */
const LAUNCH_ROLES = Object.freeze([
  'developer',
  'code-reviewer',
  'test-reviewer',
  'security-reviewer',
  'executor',
  'operator-dispatch',
  'planner',
]);

const FILE_MARKER = /^\*\*\* (Add|Update|Delete) File: (.*)$/;
const MOVE_MARKER = /^\*\*\* Move to: (.*)$/;

/**
 * The files a patch touches, or null when it cannot be read in full. Strict on
 * purpose: Codex trims marker lines, so an indented marker counts as one, and a
 * line of no known form makes the whole patch unreadable.
 *
 * @param {unknown} patch
 * @returns {{ op: 'add'|'update'|'delete', path: string, moveTo: string|null,
 *   added: string[], removed: string[] }[] | null}
 */
function parsePatch(patch) {
  if (typeof patch !== 'string') return null;
  const lines = patch.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines.length < 3) return null;
  if (lines[0].trim() !== '*** Begin Patch') return null;
  if (lines[lines.length - 1].trim() !== '*** End Patch') return null;

  const files = [];
  let file = null;
  let afterHeader = false;
  for (const line of lines.slice(1, -1)) {
    const trimmed = line.trim();
    const header = FILE_MARKER.exec(trimmed);
    if (header) {
      const path = header[2].trim();
      if (!path) return null;
      file = { op: header[1].toLowerCase(), path, moveTo: null, added: [], removed: [] };
      files.push(file);
      afterHeader = true;
      continue;
    }
    if (!file) return null;
    const move = MOVE_MARKER.exec(trimmed);
    if (move) {
      const to = move[1].trim();
      if (!afterHeader || file.op !== 'update' || !to) return null;
      file.moveTo = to;
      afterHeader = false;
      continue;
    }
    afterHeader = false;
    if (file.op === 'delete') return null;
    if (line.startsWith('+')) file.added.push(line.slice(1));
    else if (file.op !== 'update') return null;
    else if (line.startsWith('-')) file.removed.push(line.slice(1));
    else if (!(line === '' || line.startsWith(' ') || line.startsWith('@@'))) {
      if (trimmed !== '*** End of File') return null;
    }
  }
  return files.length > 0 ? files : null;
}

/** One write per touched path, each in the input form of a Claude Code file tool. */
function patchWrites(files, cwd) {
  const writes = [];
  const push = (tool, path, extra) => {
    const abs = resolve(cwd, path);
    writes.push({ path: abs, tool, input: { file_path: abs, ...extra } });
  };
  for (const f of files) {
    const added = f.added.join('\n');
    if (f.op === 'add') push('Write', f.path, { content: added });
    else if (f.op === 'delete') push('Edit', f.path, {});
    else {
      push('Edit', f.path, { old_string: f.removed.join('\n'), new_string: added });
      if (f.moveTo) push('Write', f.moveTo, { content: added });
    }
  }
  return writes;
}

/** True for a PreToolUse input sent by the Codex CLI. */
function isCodexInput(input) {
  return Boolean(
    input &&
    ((typeof input.turn_id === 'string' && input.turn_id !== '') ||
      input.tool_name === 'apply_patch'),
  );
}

/**
 * The internal shape of one tool call.
 *
 * `calls` is what rules written against tool names evaluate: the call itself,
 * or one Write/Edit per file of a patch. `refusal` is set for a Codex call no
 * guard can read (`unreadable`: a patch or shell call; otherwise an unknown
 * tool); it applies in a task worktree, see {@link inTaskWorktree}, and in an
 * untrusted run.
 */
function parseToolCall(input) {
  const tool = typeof input?.tool_name === 'string' ? input.tool_name : '';
  const toolInput =
    input?.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const cwd = typeof input?.cwd === 'string' && input.cwd ? input.cwd : null;
  const call = {
    codex: isCodexInput(input),
    tool,
    toolInput,
    cwd,
    action: 'other',
    command: undefined,
    paths: [],
    writes: [],
    calls: tool ? [{ tool, input: toolInput }] : [],
    unreadable: false,
    refusal: null,
  };
  const refuse = (what, unreadable) => {
    call.unreadable = unreadable;
    call.refusal =
      `${what} cannot be checked by the guards, so it is refused in a task worktree and in an ` +
      `untrusted run (AISDLC-1916, AISDLC-1965). Next step: use a shell command or a well-formed apply_patch, or record ` +
      `the need with cli-decisions escalate.`;
  };

  if (tool === 'Bash' || (!tool && toolInput.command)) {
    call.action = 'run';
    call.command = toolInput.command;
    if (call.codex && typeof call.command !== 'string') refuse('this shell call', true);
  } else if (!call.codex && CLAUDE_WRITE_TOOLS.has(tool)) {
    call.action = 'write';
    const path = toolInput.file_path;
    if (typeof path === 'string' && path !== '') {
      call.writes = [{ path, tool, input: toolInput }];
    }
  } else if (tool === 'apply_patch') {
    call.action = 'write';
    const files = parsePatch(toolInput.command);
    if (files) {
      call.writes = patchWrites(files, cwd || process.cwd());
      call.calls = call.writes.map((w) => ({ tool: w.tool, input: w.input }));
    } else {
      refuse('this patch', true);
    }
  } else if (!call.codex && CLAUDE_READ_TOOLS.has(tool)) {
    call.action = 'read';
  } else if (call.codex && !tool.startsWith('mcp__')) {
    refuse(`the Codex tool '${tool.slice(0, 64)}'`, false);
  }
  call.paths = call.writes.map((w) => w.path);
  return call;
}

/** realpath of the deepest existing ancestor of `p`, with the missing tail re-joined. */
function realish(p) {
  let cur = resolve(p);
  const rest = [];
  for (;;) {
    try {
      return join(realpathSync(cur), ...rest);
    } catch {
      const up = dirname(cur);
      if (up === cur) return resolve(p);
      rest.unshift(basename(cur));
      cur = up;
    }
  }
}

const WORKTREE_SEGMENT = /[\\/]\.worktrees[\\/][^\\/]+/i;

/** True when the call runs in a task worktree or writes into one. */
function inTaskWorktree(call, env = process.env) {
  const places = [call.cwd || process.cwd(), env.CLAUDE_PROJECT_DIR, ...call.paths];
  return places.some(
    (p) => p && (WORKTREE_SEGMENT.test(resolve(p)) || WORKTREE_SEGMENT.test(realish(p))),
  );
}

/**
 * The project directory of a Codex call, which carries no CLAUDE_PROJECT_DIR:
 * the main checkout of a task worktree (so a worktree copy of the policy is not
 * the one read), else the git toplevel of the call's cwd.
 */
function codexProjectDir(call, env = process.env) {
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  const cwd = resolve(call.cwd || process.cwd());
  const at = WORKTREE_SEGMENT.exec(cwd);
  if (at) return cwd.slice(0, at.index);
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim();
  } catch {
    return cwd;
  }
}

/** The roles set at launch. An unknown value names no role. */
function launchRoles(env = process.env) {
  const values = [env.AI_SDLC_ROLE, env.AI_SDLC_HIERARCHY_ROLE];
  return [...new Set(values.filter((v) => LAUNCH_ROLES.includes(v)))];
}

module.exports = {
  LAUNCH_ROLES,
  parsePatch,
  parseToolCall,
  isCodexInput,
  inTaskWorktree,
  codexProjectDir,
  launchRoles,
};
