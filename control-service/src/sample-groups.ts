/**
 * Places the processes of one `ps` listing in groups by their ancestry (AISDLC-1735). Command
 * lines are read here to find the roots and never leave this module: a caller gets the group, the
 * program name and the pid.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readRosterChecked } from '@ai-sdlc/pipeline-cli/hierarchy';
import { safeLabel } from '@ai-sdlc/reference/log';

export interface Proc {
  pid: number;
  ppid: number;
  rssKb: number;
  /** CPU time used since the process started, in seconds. */
  cpuSec: number;
  command: string;
}

/** A project and what is needed to recognise its processes. */
export interface ProjectRoots {
  id: string;
  root: string;
  /** Roster pid to group label. */
  sessions: Map<number, string>;
  webhookPort?: number;
}

export interface Group {
  /** Index in the projects list; absent for the groups no project owns. */
  project?: number;
  label: string;
}

export const OTHER: Group = { label: 'other' };

/** `[dd-]hh:mm:ss` (Linux) or `m:ss.ss` (macOS) as seconds. */
export function parseCpuTime(text: string): number {
  const [days, clock] = text.includes('-') ? text.split('-') : ['0', text];
  const seconds = clock!.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  return Number(days) * 86_400 + seconds;
}

/** Reads `ps -o pid=,ppid=,rss=,time=,command=` output. */
export function parsePs(stdout: string): Proc[] {
  const out: Proc[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)(?:\s+(.*))?$/.exec(line);
    if (!m) continue;
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      rssKb: Number(m[3]),
      cpuSec: parseCpuTime(m[4]!),
      command: m[5] ?? '',
    });
  }
  return out;
}

/** The base name of the program a command runs; `?` when it is not a plain name. */
export function programName(command: string): string {
  // Windows quotes a program path, which may hold spaces.
  const quoted = /^"([^"]*)"/.exec(command)?.[1];
  const first = quoted ?? command.split(' ', 1)[0]!;
  // An assignment is an environment value, not a program.
  if (first.includes('=')) return '?';
  const paths = quoted !== undefined || /^[A-Za-z]:\\/.test(first) ? path.win32 : path;
  const name = paths
    .basename(first)
    .replace(/[^\w.+-]/g, '')
    .replace(/^[^A-Za-z0-9]+/, '');
  return safeLabel(name.slice(0, 31)) ?? '?';
}

function readWebhookPort(boardDir: string): number | undefined {
  try {
    const s = JSON.parse(readFileSync(path.join(boardDir, 'webhook.json'), 'utf8')) as {
      port?: unknown;
    };
    return typeof s.port === 'number' ? s.port : undefined;
  } catch {
    return undefined;
  }
}

const boardOf = (root: string): string => path.join(root, '.ai-sdlc', 'dispatch');

const ROLE_LABEL = { planner: 'planner', 'operator-dispatch': 'dispatch' } as const;

/** The session pids and webhook port of one project, from its board files. */
export function readProjectRoots(id: string, root: string): ProjectRoots {
  const sessions = new Map<number, string>();
  try {
    for (const s of readRosterChecked(boardOf(root)).roster.sessions) {
      if (s.pid <= 1) continue;
      sessions.set(
        s.pid,
        s.role === 'executor'
          ? `executor:${s.taskId ?? s.tmuxSession.split('-').pop()}`
          : ROLE_LABEL[s.role],
      );
    }
  } catch {
    // An unreadable roster names no session; its processes count as `other`.
  }
  return { id, root, sessions, webhookPort: readWebhookPort(boardOf(root)) };
}

const DAEMONS: ReadonlyArray<[marker: string, label: string]> = [
  [' reconcile --watch', 'scheduler'],
  [' watchdog run', 'watchdog'],
  [' webhook serve', 'webhook'],
];

/** The group a process is the root of, or undefined. */
function rootOf(p: Proc, projects: readonly ProjectRoots[], selfPid: number): Group | undefined {
  if (p.pid === selfPid) return { label: 'service' };
  for (const [index, project] of projects.entries()) {
    const session = project.sessions.get(p.pid);
    if (session) return { project: index, label: session };
    const command = `${p.command} `;
    if (command.includes(` --board-dir ${boardOf(project.root)} `)) {
      const daemon = DAEMONS.find(([marker]) => command.includes(marker));
      if (daemon) return { project: index, label: daemon[1] };
    }
    if (
      project.webhookPort !== undefined &&
      command.includes(' webhook forward ') &&
      command.includes(`127.0.0.1:${project.webhookPort}/`)
    ) {
      return { project: index, label: 'webhook' };
    }
  }
  const first = p.command.split(' --', 1)[0]!;
  if (/AI-SDLC\.app\/Contents\/MacOS\/|(^|[/\\])ai-sdlc-desktop(\.exe)?"?( |$)/.test(first)) {
    return { label: 'desktop' };
  }
  return undefined;
}

/** The task whose worktree the command names, in one of the projects. */
function worktreeOf(command: string, projects: readonly ProjectRoots[]): Group | undefined {
  for (const [index, project] of projects.entries()) {
    const marker = `${path.join(project.root, '.worktrees')}/`;
    const at = command.indexOf(marker);
    if (at < 0) continue;
    const id = /^[A-Za-z]+-\d+(\.\d+)*/.exec(command.slice(at + marker.length))?.[0];
    if (id) return { project: index, label: `executor:${id.toUpperCase()}` };
  }
  return undefined;
}

/**
 * The group of every process: that of its nearest ancestor (or itself) that is a root. A process
 * with no such ancestor hangs from one whose parent has gone; that one is placed by the worktree
 * path it names. A tmux server is skipped there: it names the folder of its first session only.
 */
export function placeProcesses(
  procs: readonly Proc[],
  projects: readonly ProjectRoots[],
  selfPid: number,
): Map<number, Group> {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const roots = new Map<number, Group>();
  for (const p of procs) {
    const group = rootOf(p, projects, selfPid);
    if (group) roots.set(p.pid, group);
  }
  const placed = new Map<number, Group>();
  for (const p of procs) {
    const chain = [p];
    const seen = new Set([p.pid]);
    let at = p;
    while (!roots.has(at.pid)) {
      const parent = at.ppid > 1 ? byPid.get(at.ppid) : undefined;
      if (!parent || seen.has(parent.pid)) break;
      seen.add(parent.pid);
      chain.push(parent);
      at = parent;
    }
    let group = roots.get(at.pid);
    if (!group) {
      const orphan =
        chain.length > 1 && programName(at.command) === 'tmux' ? chain[chain.length - 2]! : at;
      if (programName(orphan.command) !== 'tmux') group = worktreeOf(orphan.command, projects);
    }
    placed.set(p.pid, group ?? OTHER);
  }
  return placed;
}
