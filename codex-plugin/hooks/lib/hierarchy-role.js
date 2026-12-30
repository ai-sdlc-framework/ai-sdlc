// Generated from ai-sdlc-plugin/hooks/lib/hierarchy-role.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Role re-injection for hierarchy sessions after `/clear`.
 *
 * `/clear` empties a session's context but keeps its name and permission mode,
 * and fires SessionStart with source `clear`. A session that is listed in the
 * hierarchy roster needs to be told what it is again; this builds that short
 * block. Any other session, and any other source, gets nothing.
 *
 * LOCKSTEP: `resolveSessionRole` here is the standalone JavaScript copy of
 * `resolveCaller` in `pipeline-cli/src/hierarchy/caller-identity.ts`, the single
 * TypeScript implementation (a hook cannot import compiled TypeScript). They MUST
 * change together; `caller-identity.parity.test.ts` runs both over the same
 * fixtures and fails when they differ.
 *
 * The roster is read with plain JSON parsing and a minimal shape check: the hook
 * is a standalone script and must never throw into session start.
 */

'use strict';

const { existsSync, readdirSync, readFileSync } = require('fs');
const { spawnSync } = require('child_process');
const { join, resolve, win32 } = require('path');

/** Skill each roster role runs for its whole life. */
const ROLE_SKILL = {
  executor: '/ai-sdlc executor',
  'operator-dispatch': '/ai-sdlc operator-dispatch',
  planner: '/ai-sdlc planner',
};

/** SessionStart sources that follow an emptied or compacted context. */
const RESET_SOURCES = ['clear', 'compact'];

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * One line per process: `pid,parentPid,creationFileTime,imageName`. The name is
 * last because it may contain commas. No double quotes: Windows argument passing
 * mangles them.
 */
const WINDOWS_PROCESS_SCRIPT =
  "Get-CimInstance Win32_Process | ForEach-Object { '{0},{1},{2},{3}' -f " +
  '$_.ProcessId, $_.ParentProcessId, ' +
  '$(if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() }), $_.Name }';

/** The Windows process table as text, or null when it cannot be read. */
function readWindowsProcessTable() {
  // An absolute path: a bare name would be searched for in the working directory first.
  const powershell = win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const res = spawnSync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROCESS_SCRIPT],
    { encoding: 'utf-8', timeout: 10000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
  );
  return res.status === 0 ? String(res.stdout || '') : null;
}

function psField(field, pid) {
  try {
    const res = spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)], {
      encoding: 'utf-8',
      timeout: 2000,
    });
    return res.status === 0 ? String(res.stdout || '').trim() : null;
  } catch {
    return null;
  }
}

/**
 * Process lookups for one platform. `commOf` gives the command name of a process
 * or '', `parentOf` its parent pid or null. On Windows both read one snapshot,
 * taken on the first lookup.
 * @param {object} [opts]
 * @param {string} [opts.platform] defaults to this process's platform.
 * @param {() => string | null} [opts.processTable] the Windows process table.
 * @returns {{ commOf: (pid: number) => string, parentOf: (pid: number) => number | null }}
 */
function createProcessLookup({
  platform = process.platform,
  processTable = readWindowsProcessTable,
} = {}) {
  if (platform !== 'win32') {
    return {
      commOf: (pid) => psField('comm', pid) || '',
      parentOf: (pid) => {
        const next = Number.parseInt(psField('ppid', pid), 10);
        return Number.isInteger(next) ? next : null;
      },
    };
  }
  let rows;
  const table = () => {
    if (rows) return rows;
    rows = new Map();
    let text;
    try {
      text = processTable();
    } catch {
      text = null;
    }
    for (const line of String(text || '').split(/\r?\n/)) {
      const match = /^(\d+),(\d+),(\d+),(.+)$/.exec(line.trim());
      if (!match) continue;
      rows.set(Number(match[1]), {
        parent: Number(match[2]),
        created: BigInt(match[3]),
        name: match[4],
      });
    }
    return rows;
  };
  return {
    commOf: (pid) => (table().get(pid)?.name || '').replace(/\.exe$/i, ''),
    // Windows reuses process ids: a parent younger than its child is not its parent.
    parentOf: (pid) => {
      const child = table().get(pid);
      const parent = child && table().get(child.parent);
      return parent && parent.created <= child.created ? child.parent : null;
    },
  };
}

/** Lookups of this machine. A hook process is short-lived, so one snapshot serves it. */
const { commOf: commOfPid, parentOf: parentPidOf } = createProcessLookup();

/** True when a process command (path or bare name) is a claude process. */
function isClaudeCommand(comm) {
  const base = String(comm || '')
    .trim()
    .split('/')
    .pop();
  return /^claude(-code)?$/i.test(base);
}

/**
 * Read the roster's running session entries, or [] when it is missing or
 * malformed. Entries that are not `running` are stale and never match.
 */
function readRosterSessions(boardDir) {
  const file = join(boardDir, 'hierarchy.json');
  if (!existsSync(file)) return [];
  try {
    const doc = JSON.parse(readFileSync(file, 'utf-8'));
    if (!doc || doc.schemaVersion !== 'v1' || !Array.isArray(doc.sessions)) return [];
    return doc.sessions.filter(
      (s) =>
        s &&
        s.status === 'running' &&
        typeof s.name === 'string' &&
        SAFE_NAME.test(s.name) &&
        typeof s.role === 'string' &&
        Object.prototype.hasOwnProperty.call(ROLE_SKILL, s.role),
    );
  } catch {
    return [];
  }
}

/**
 * This process and its ancestors, nearest first. A hook runs as a descendant of
 * the Claude Code process, whose pid is what the hierarchy roster records.
 * Bounded depth; stops quietly on any failure.
 * @param {object} [opts]
 * @param {number} [opts.pid] defaults to this process.
 * @param {number} [opts.ppid] defaults to this process's parent.
 * @param {(pid: number) => number | null} [opts.parentOf] defaults to the system lookup.
 * @param {string} [opts.platform] on `win32` the first parent comes from `parentOf`
 *   too, so it is under the age check.
 * @returns {number[]}
 */
function ancestorPids({
  pid = process.pid,
  ppid = process.ppid,
  parentOf = parentPidOf,
  platform = process.platform,
} = {}) {
  const pids = [pid];
  let current = platform === 'win32' ? parentOf(pid) : ppid;
  for (let depth = 0; depth < 16 && Number.isInteger(current) && current > 1; depth += 1) {
    if (pids.includes(current)) break;
    pids.push(current);
    const next = parentOf(current);
    if (!Number.isInteger(next) || next === current) break;
    current = next;
  }
  return pids;
}

/**
 * The roster entry that is this session, and the running roster it came from,
 * or null when the session cannot be resolved.
 *
 * The session is the NEAREST running roster entry found walking outward through
 * `pids`, and only when that pid is a claude process. A pid that is not a
 * claude process (reused by a shell or multiplexer) is not this session, and a
 * farther match must not stand in for it. Stale (not running) entries never
 * match. Any failure resolves to null: an unresolved session is treated as the
 * operator by every caller.
 *
 * @param {object} args
 * @param {string} args.boardDir directory holding `hierarchy.json`.
 * @param {number[]} args.pids this process and its ancestors, nearest first.
 * @param {(pid: number) => string} [args.commOf] process command lookup; defaults to the system lookup.
 * @param {(info: { pid: number, role: string, name: string, comm: string }) => void} [args.onMismatch]
 *   called when a RUNNING roster entry matches an ancestor pid whose process is not claude, so a
 *   no-op enforcer can be made visible. It never changes the result.
 * @returns {{ self: object, sessions: object[] } | null}
 */
function resolveSessionSelf({ boardDir, pids, commOf = commOfPid, onMismatch }) {
  const sessions = readRosterSessions(boardDir);
  if (sessions.length === 0) return null;
  let self;
  for (const pid of pids) {
    self = sessions.find((s) => Number.isInteger(s.pid) && s.pid === pid);
    if (self) {
      let comm = '';
      try {
        comm = commOf(pid);
      } catch {
        comm = '';
      }
      if (!isClaudeCommand(comm)) {
        if (typeof onMismatch === 'function') {
          try {
            onMismatch({ pid, role: self.role, name: self.name, comm });
          } catch {
            // a diagnostic must never change the decision
          }
        }
        return null;
      }
      break;
    }
  }
  return self ? { self, sessions } : null;
}

/**
 * The RFC-0051 role this session holds, or null when it cannot be resolved.
 * `dispatchName` is the running operator-dispatch session in the roster, or
 * null when there is none.
 *
 * @param {object} args same as {@link resolveSessionSelf}
 * @returns {{ role: string, name: string, dispatchName: string | null } | null}
 */
function resolveSessionRole(args) {
  const found = resolveSessionSelf(args);
  if (!found) return null;
  const dispatch = found.sessions.find((s) => s.role === 'operator-dispatch');
  return {
    role: found.self.role,
    name: found.self.name,
    dispatchName: dispatch ? dispatch.name : null,
  };
}

const PLANNER_HANDOFF_RE = /^project_planner_handoff_[0-9_]+\.md$/;

/**
 * Path of the planner's handoff file: the newest dated one under the repository
 * of `boardDir`, else the one `handoff read` would create today. Mirrors
 * `handoffPath` in `pipeline-cli/src/hierarchy/handoff.ts`.
 * @param {string} boardDir `<repo>/.ai-sdlc/dispatch`.
 * @param {Date} [now]
 * @returns {string}
 */
function plannerHandoffPath(boardDir, now = new Date()) {
  const dir = resolve(boardDir, '..', '..', '.claude', 'memory');
  let newest;
  try {
    newest = readdirSync(dir)
      .filter((f) => PLANNER_HANDOFF_RE.test(f))
      .sort()
      .pop();
  } catch {
    newest = undefined;
  }
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '_');
  return join(dir, newest || `project_planner_handoff_${stamp}.md`);
}

/**
 * The role block for a cleared or compacted session, or null. Executors and
 * dispatch also get the handoff when `readHandoff` is given. The planner gets a
 * pointer to it only: its command runs `handoff read` itself (AISDLC-1536).
 *
 * @param {object} args
 * @param {string | undefined} args.source SessionStart source (`startup`, `resume`, `clear`, `compact`).
 * @param {string} args.boardDir directory holding `hierarchy.json`.
 * @param {number[]} args.pids this process and its ancestors, nearest first; see {@link resolveSessionSelf}.
 * @param {(pid: number) => string} [args.commOf] process command lookup; defaults to the system lookup.
 * @param {(self: object, maxBytes: number) => string | null} [args.readHandoff] handoff text for
 *   the session, at most `maxBytes` long.
 * @param {number} [args.maxBytes] byte budget of the whole block; only the handoff is cut to fit it.
 * @returns {string | null}
 */
function buildHierarchyRoleBlock({
  source,
  boardDir,
  pids,
  commOf = commOfPid,
  readHandoff,
  maxBytes = Infinity,
}) {
  if (!RESET_SOURCES.includes(source)) return null;
  const found = resolveSessionSelf({ boardDir, pids, commOf });
  if (!found) return null;
  const { self, sessions } = found;
  const dispatch = sessions.find((s) => s.role === 'operator-dispatch');
  const isPlanner = self.role === 'planner';
  const pointer = isPlanner ? `; handoff file: ${plannerHandoffPath(boardDir)}` : '';
  const lines = [
    '### Session role',
    `- Role: ${self.role}`,
    `- Name: ${self.name}`,
    `- Dispatch session: ${dispatch ? dispatch.name : '(not in the roster)'}`,
    `- Run now: ${ROLE_SKILL[self.role]}`,
    `- First, run \`handoff read --role ${self.role}\` (cli-hierarchy${pointer}), then the resume command ${ROLE_SKILL[self.role]}`,
  ];
  if (isPlanner) {
    lines.push(
      '',
      'Scheduled jobs: list them now and recreate any that this session lost, using the prompts in the handoff notes.',
    );
  } else if (typeof readHandoff === 'function') {
    const heading = '### Handoff (reloaded after ' + source + ')';
    const used = Buffer.byteLength([...lines, '', heading, ''].join('\n'));
    const handoff = readHandoff(self, maxBytes - used);
    if (handoff) lines.push('', heading, handoff);
  }
  return lines.join('\n');
}

/** Longest handoff text injected into a fresh context, in characters. */
const HANDOFF_MAX_CHARS = 4500;
const HANDOFF_BEGIN = '<!-- ai-sdlc-handoff:begin -->';
const HANDOFF_END = '<!-- ai-sdlc-handoff:end -->';

/**
 * Condense a `handoff read` output to the generated block, the last
 * `## RESUME HERE` block and a pointer to the full file (AISDLC-1152), so a
 * long-lived planner never floods the SessionStart prefix.
 * @param {string} text
 * @param {number} [max]
 * @returns {string}
 */
function condenseHandoff(text, max = HANDOFF_MAX_CHARS) {
  const start = text.indexOf(HANDOFF_BEGIN);
  const end = text.indexOf(HANDOFF_END);
  const hasBlock = start !== -1 && end >= start;
  const block = hasBlock ? text.slice(start, end + HANDOFF_END.length) : '';
  const rest = hasBlock ? text.slice(end + HANDOFF_END.length) : text;
  const lines = rest.trim().split('\n');
  const last = lines[lines.length - 1] || '';
  const file = /^\S+\.md$/.test(last.trim()) ? last.trim() : '';
  const body = file ? lines.slice(0, -1) : lines;
  let idx = -1;
  body.forEach((l, i) => {
    if (/^## RESUME HERE\b/.test(l)) idx = i;
  });
  const resume = idx === -1 ? '' : body.slice(idx).join('\n').trim();
  const pointer = `[handoff condensed; full file: ${file || 'run \`cli-hierarchy handoff read --full\`'}]`;
  const budget = Math.max(0, max - pointer.length - 4);
  const blockMax = Math.floor(budget / 2);
  const clip = (t, n, keepTail) =>
    t.length <= n ? t : keepTail ? `[...]\n${t.slice(t.length - n)}` : `${t.slice(0, n)}\n[...]`;
  const blockOut = clip(block, blockMax, false);
  const resumeOut = clip(resume, Math.max(0, budget - blockOut.length), false);
  return [blockOut, resumeOut, pointer].filter((p) => p).join('\n\n');
}

/**
 * Handoff text for a roster session via `cli-hierarchy handoff read`, condensed,
 * or null when the CLI is missing or fails, or nothing fits `maxBytes`.
 * `run` is injectable for tests.
 * @param {{ role: string, name: string }} self
 * @param {object} args
 * @param {string} args.bin path of cli-hierarchy.mjs, or ''.
 * @param {string} args.boardDir
 * @param {Function} [args.run] spawnSync-compatible.
 * @param {number} [args.maxBytes] longest result, in UTF-8 bytes.
 * @returns {string | null}
 */
function readHandoffText(self, { bin, boardDir, run = spawnSync, maxBytes = Infinity }) {
  if (!bin || !SAFE_NAME.test(self.name)) return null;
  try {
    const res = run(
      process.execPath,
      [bin, 'handoff', 'read', '--role', self.role, '--name', self.name, '--board-dir', boardDir],
      { encoding: 'utf-8', timeout: 10000 },
    );
    const text = res && res.status === 0 ? String(res.stdout || '').trim() : '';
    if (!text) return null;
    let max = HANDOFF_MAX_CHARS;
    let out = condenseHandoff(text, max);
    while (Buffer.byteLength(out) > maxBytes && max > 0) {
      // A UTF-16 unit is at most 3 bytes, so a third of the excess never cuts too much.
      max = Math.max(0, max - Math.ceil((Buffer.byteLength(out) - maxBytes) / 3));
      out = condenseHandoff(text, max);
    }
    return Buffer.byteLength(out) <= maxBytes ? out : null;
  } catch {
    return null;
  }
}

const BIN_NAME = 'cli-hierarchy.mjs';
const PIPELINE_CLI_REL = join('node_modules', '@ai-sdlc', 'pipeline-cli', 'bin');

/** Path of the `cli-hierarchy` binary: the env override, the plugin's own install, else the monorepo copy. */
function resolveBin(env, pluginDir) {
  const candidates = [];
  if (env.PIPELINE_CLI_BIN) candidates.push(join(env.PIPELINE_CLI_BIN, BIN_NAME));
  if (env.CLAUDE_PLUGIN_ROOT)
    candidates.push(join(env.CLAUDE_PLUGIN_ROOT, PIPELINE_CLI_REL, BIN_NAME));
  candidates.push(join(pluginDir, PIPELINE_CLI_REL, BIN_NAME));
  candidates.push(join(pluginDir, '..', 'pipeline-cli', 'bin', BIN_NAME));
  return candidates.find((c) => existsSync(c));
}

module.exports = {
  resolveBin,
  readHandoffText,
  condenseHandoff,
  plannerHandoffPath,
  HANDOFF_MAX_CHARS,
  RESET_SOURCES,
  buildHierarchyRoleBlock,
  resolveSessionRole,
  resolveSessionSelf,
  ancestorPids,
  parentPidOf,
  readRosterSessions,
  isClaudeCommand,
  commOfPid,
  createProcessLookup,
  ROLE_SKILL,
  SAFE_NAME,
};
