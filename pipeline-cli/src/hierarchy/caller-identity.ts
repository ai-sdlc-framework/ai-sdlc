/**
 * Who is calling `cli-hierarchy`.
 *
 * The commands that write the board or act with dispatch authority must not rely
 * on a `--worker` string the caller supplies: any session can type any name. They
 * resolve the calling session instead, with the same rules the plugin hooks and
 * the executor skill use: the nearest ancestor process that is a running roster
 * entry, and only when that process is a claude process. Entries that are not
 * running never match, names and roles must pass the allowlists, and a pid that is
 * not a claude process (reused by a shell, say) is not a session.
 *
 * This is a mistake guard, not authentication: it stops a session from using the
 * dispatch commands by accident, and a session running as the same user can still
 * defeat it.
 *
 * The roster reader and the process lookups are injected, so tests never read the
 * real process table.
 *
 * Only the process lookup differs per platform: POSIX asks `ps` per process, and
 * native Windows reads one snapshot of `Win32_Process`. The rules are shared.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ROSTER_FILENAME } from './roster.js';
import type { HierarchyRole } from './types.js';

/** Same allowlist as the hook and the skills. */
export const SAFE_SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/**
 * Ends every refusal of the caller binding, so the refused session knows what to do
 * next: the command is the dispatch session's, and a refused session hands the work
 * to it instead of retrying.
 */
export const CALLER_NEXT_STEP =
  'run it from the dispatch session in the main checkout, or ask the dispatch session to run it';

/** Roles a roster entry may carry. */
const ROLES: readonly string[] = ['executor', 'operator-dispatch', 'planner'];
/** Most ancestors examined. */
const MAX_DEPTH = 16;

/** A roster entry as the identity check sees it. */
export interface CallerSession {
  name: string;
  role: string;
  pid: number;
  status: string;
}

/** Collaborators of {@link resolveCaller}. */
export interface IdentityDeps {
  /** Roster entries. */
  readSessions: () => CallerSession[];
  /** Parent of a process, or null when it cannot be read. */
  parentPid: (pid: number) => number | null;
  /** Command name of a process, or '' when it cannot be read. */
  comm: (pid: number) => string;
  /** Process the walk starts at: the caller's parent shell. */
  startPid: number;
}

/** The resolved session. */
export interface CallerIdentity {
  name: string;
  role: string;
}

/** True when a process command (path or bare name) is a claude process. */
export function isClaudeCommand(comm: string): boolean {
  const base = String(comm || '')
    .trim()
    .split('/')
    .pop();
  return /^claude(-code)?$/i.test(base ?? '');
}

/**
 * The calling session, or null when none of this process's ancestors is a running
 * roster entry that is a claude process.
 */
export function resolveCaller(deps: IdentityDeps): CallerIdentity | null {
  let sessions: CallerSession[];
  try {
    sessions = deps.readSessions();
  } catch {
    return null;
  }
  const eligible = sessions.filter(
    (s) =>
      s !== null &&
      typeof s === 'object' &&
      s.status === 'running' &&
      typeof s.name === 'string' &&
      SAFE_SESSION_NAME.test(s.name) &&
      ROLES.includes(s.role) &&
      Number.isInteger(s.pid),
  );
  if (eligible.length === 0) return null;
  const seen = new Set<number>();
  let pid: number | null = deps.startPid;
  let self: CallerSession | undefined;
  for (let i = 0; i < MAX_DEPTH && pid !== null && pid > 1 && !seen.has(pid); i++) {
    seen.add(pid);
    self = eligible.find((s) => s.pid === pid);
    if (self) break;
    pid = deps.parentPid(pid);
  }
  if (!self || pid === null) return null;
  // The nearest hit decides: a pid that is not a claude process is not this session.
  let comm: string;
  try {
    comm = deps.comm(pid);
  } catch {
    return null;
  }
  if (!isClaudeCommand(comm)) return null;
  return { name: self.name, role: self.role };
}

/** The result of {@link requireDispatchCaller}. */
export type CallerCheck = { ok: true; name: string } | { ok: false; reason: string };

/**
 * Accept the caller only when it resolves to the dispatch session. A `--worker`
 * value, when given, must also equal the resolved name; it never decides who the
 * caller is.
 */
export function requireDispatchCaller(
  deps: IdentityDeps,
  worker: string | undefined,
  command: string,
  allowed: readonly string[] = ['operator-dispatch'],
): CallerCheck {
  const caller = resolveCaller(deps);
  if (!caller) {
    return {
      ok: false,
      reason: `${command}: the calling session is not a running session in the roster; ${CALLER_NEXT_STEP}`,
    };
  }
  if (!allowed.includes(caller.role)) {
    const who = allowed.length === 1 ? 'the dispatch session' : 'the dispatch or planner session';
    return {
      ok: false,
      reason: `${command}: only ${who} may run this command (the caller's role is ${caller.role}); ${CALLER_NEXT_STEP}`,
    };
  }
  if (worker !== undefined && worker !== caller.name) {
    return {
      ok: false,
      reason: `${command}: --worker does not match the calling session's own roster name; omit --worker, or ${CALLER_NEXT_STEP}`,
    };
  }
  return { ok: true, name: caller.name };
}

function psField(field: string, pid: number): string | null {
  try {
    const res = spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)], {
      encoding: 'utf-8',
      timeout: 2000,
    });
    return res.status === 0 ? String(res.stdout ?? '').trim() : null;
  } catch {
    return null;
  }
}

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
function readWindowsProcessTable(): string | null {
  // An absolute path: a bare name would be searched for in the working directory first.
  const powershell = path.win32.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const res = spawnSync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROCESS_SCRIPT],
    { encoding: 'utf-8', timeout: 10_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
  );
  return res.status === 0 ? String(res.stdout ?? '') : null;
}

/** Process lookups over one snapshot, taken on the first lookup. */
function windowsLookups(readTable: () => string | null): Pick<IdentityDeps, 'parentPid' | 'comm'> {
  interface Row {
    parent: number;
    created: bigint;
    name: string;
  }
  let rows: Map<number, Row> | undefined;
  const table = (): Map<number, Row> => {
    if (rows) return rows;
    rows = new Map();
    let text: string | null;
    try {
      text = readTable();
    } catch {
      text = null;
    }
    for (const line of (text ?? '').split(/\r?\n/)) {
      const match = /^(\d+),(\d+),(\d+),(.+)$/.exec(line.trim());
      if (!match) continue;
      rows.set(Number(match[1]), {
        parent: Number(match[2]),
        created: BigInt(match[3]!),
        name: match[4]!,
      });
    }
    return rows;
  };
  return {
    // Windows reuses process ids: a parent younger than its child is not its parent.
    parentPid: (pid) => {
      const child = table().get(pid);
      const parent = child && table().get(child.parent);
      return child && parent && parent.created <= child.created ? child.parent : null;
    },
    comm: (pid) => (table().get(pid)?.name ?? '').replace(/\.exe$/i, ''),
  };
}

/** Overrides of the system process lookups. */
export type SystemLookup = Partial<Pick<IdentityDeps, 'parentPid' | 'comm' | 'startPid'>> & {
  /** Defaults to this process's platform. */
  platform?: NodeJS.Platform;
  /** The Windows process table; see {@link readWindowsProcessTable}. */
  processTable?: () => string | null;
};

/** Production dependencies: the roster file on the board and the system process table. */
export function createSystemIdentity(boardDir: string, lookup: SystemLookup = {}): IdentityDeps {
  const {
    platform = process.platform,
    processTable = readWindowsProcessTable,
    ...overrides
  } = lookup;
  const windows = platform === 'win32';
  const system: Pick<IdentityDeps, 'parentPid' | 'comm' | 'startPid'> = windows
    ? // Starting at this process puts the first parent link under the age check too.
      { ...windowsLookups(processTable), startPid: process.pid }
    : {
        parentPid: (pid) => {
          const out = psField('ppid', pid);
          if (out === null || !/^[0-9]+$/.test(out)) return null;
          return Number.parseInt(out, 10);
        },
        comm: (pid) => psField('comm', pid) ?? '',
        startPid: process.ppid,
      };
  return {
    readSessions: () => {
      const file = path.join(boardDir, ROSTER_FILENAME);
      if (!existsSync(file)) return [];
      const doc = JSON.parse(readFileSync(file, 'utf-8')) as {
        schemaVersion?: unknown;
        sessions?: unknown;
      };
      if (doc?.schemaVersion !== 'v1' || !Array.isArray(doc.sessions)) return [];
      return doc.sessions as CallerSession[];
    },
    ...system,
    ...overrides,
  };
}

/**
 * The role the calling process holds in the roster under `boardDir`, or null (callers
 * treat null as the operator). Never throws. Same resolution as {@link resolveCaller}.
 */
export function resolveCallerRole(
  boardDir: string,
  lookup: SystemLookup = {},
): HierarchyRole | null {
  try {
    const caller = resolveCaller(createSystemIdentity(boardDir, lookup));
    return caller ? (caller.role as HierarchyRole) : null;
  } catch {
    return null;
  }
}

/**
 * Claim ownership: `worker` must be the name the claim of `taskId` recorded, which is
 * returned. A mistake guard, not authentication: the recorded name is readable from
 * the inflight manifest. `recorded` is undefined when the task is not inflight.
 * @throws when the task is not inflight, the claim recorded no worker, or the names differ.
 */
export function assertClaimOwner(
  taskId: string,
  inflight: { workerId?: string } | null | undefined,
  worker: string,
): string {
  if (!inflight) {
    throw new Error(`${taskId} is not inflight; there is nothing to complete`);
  }
  const recorded = inflight.workerId;
  if (!recorded) {
    throw new Error(`${taskId} has no recorded worker, so its claim holder cannot be verified`);
  }
  if (worker !== recorded) {
    throw new Error(
      `${taskId} is claimed by '${recorded}', not '${worker}'; the worker name must match the one recorded at claim time`,
    );
  }
  return recorded;
}
