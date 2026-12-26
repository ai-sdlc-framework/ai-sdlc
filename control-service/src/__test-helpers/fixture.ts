import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendDecisionEvent, makeDecisionOpenedEvent } from '@ai-sdlc/pipeline-cli/decisions';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export interface Fixture {
  /** The project root. */
  root: string;
  /** The home directory the memory folder is resolved from. */
  home: string;
  /** The memory folder. */
  memoryDir: string;
  /** A linked worktree of the project with one changed file. */
  worktree: string;
  /** Where the service writes its token. */
  tokenFile: string;
  board: string;
  cleanup(): void;
}

const dirs: string[] = [];

/** Removes only a directory strictly inside the temporary directory. */
function removeInsideTmp(dir: string): void {
  const base = realpathSync(tmpdir());
  const target = path.resolve(dir);
  if (!target.startsWith(base + path.sep)) throw new Error(`refusing to remove ${dir}`);
  rmSync(target, { recursive: true, force: true });
}

export function tmpDir(prefix = 'control-'): string {
  const d = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  dirs.push(d);
  return d;
}

/** Removes every directory this process created through {@link tmpDir}. */
export function removeTmpDirs(): void {
  while (dirs.length) removeInsideTmp(dirs.pop()!);
}

export function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

export function rosterEntry(name: string, over: Record<string, unknown> = {}) {
  return {
    role: 'executor',
    name,
    tmuxSession: name,
    tmuxWindow: name,
    paneId: '%1',
    pid: 1,
    model: 'sonnet',
    permissionMode: 'bypassPermissions',
    startedAt: '2026-12-07T00:00:00.000Z',
    status: 'running',
    ...over,
  };
}

export function writeRoster(board: string, count: number): void {
  const sessions = Array.from({ length: count }, (_, i) =>
    rosterEntry(`ai-sdlc-executor-aisdlc-${i + 1}`, { taskId: `AISDLC-${i + 1}` }),
  );
  mkdirSync(board, { recursive: true });
  writeFileSync(
    path.join(board, 'hierarchy.json'),
    JSON.stringify({ schemaVersion: 'v1', sessions }),
  );
}

export function writeLandingRecords(board: string, count: number): void {
  const dir = path.join(board, 'landing');
  mkdirSync(dir, { recursive: true });
  for (let pr = 1; pr <= count; pr++) {
    writeFileSync(
      path.join(dir, `${pr}.json`),
      JSON.stringify({
        pr,
        kind: 'task',
        owner: 'unowned',
        state: 'pending',
        action: 'wait',
        history: [],
        holdUntil: '2026-12-20T00:00:00.000Z',
        lastActionAt: '2026-12-09T10:00:00.000Z',
      }),
    );
  }
}

export function appendDecision(root: string, n: number): void {
  const id = `DEC-${String(n).padStart(4, '0')}`;
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: id,
      source: 'ad-hoc',
      scope: 'workspace',
      summary: `Decision ${n}`,
      options: [
        { id: 'a', description: 'A' },
        { id: 'b', description: 'B' },
      ],
      recommendedOptionId: 'a',
      recommendationReason: 'test',
      now: new Date(Date.UTC(2026, 11, 1, 0, 0, n)),
      by: 'test',
    } as Parameters<typeof makeDecisionOpenedEvent>[0]),
    { workDir: root },
  );
}

export function writeTasks(root: string, count: number, location: 'tasks' | 'completed'): void {
  const dir = path.join(root, 'backlog', location);
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= count; i++) {
    const id = location === 'tasks' ? `AISDLC-${i}` : `AISDLC-C${i}`;
    writeFileSync(
      path.join(dir, `${id} - task.md`),
      `---\nid: ${id}\ntitle: Task ${i}\nstatus: ${location === 'tasks' ? 'To Do' : 'Done'}\npriority: high\nlabels:\n  - a\ndependencies: []\n---\n\n## Description\n\nbody\n`,
    );
  }
}

export function writeRfcs(root: string, count: number): void {
  const dir = path.join(root, 'spec', 'rfcs');
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= count; i++) {
    const id = String(i).padStart(4, '0');
    writeFileSync(
      path.join(dir, `RFC-${id}-r${i}.md`),
      `---\ntitle: RFC ${i}\nlifecycle: Draft\n---\n# RFC ${i}\n\n## Open Questions\n\n1. Q1 — what?\n`,
    );
  }
}

export function writeMemory(memoryDir: string, count: number): void {
  mkdirSync(memoryDir, { recursive: true });
  for (let i = 1; i <= count; i++) {
    writeFileSync(
      path.join(memoryDir, `note-${String(i).padStart(4, '0')}.md`),
      `---\nname: Note ${i}\ndescription: note\ntype: user\n---\nbody ${i}\n`,
    );
  }
}

export function writeKnowledge(root: string, count: number): void {
  const dir = path.join(root, '.ai-sdlc', 'knowledge', 'systems');
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= count; i++) {
    const value = `entry n${i} about gateways`;
    const fm = {
      id: `n${i}`,
      trunk: 'systems',
      type: 'fact',
      value,
      confidence: 0.7,
      authority: 'inferred',
      scope: 'internal',
      source: `src/n${i}.ts`,
      observed: '2026-10-09',
      decay: 'durable',
      relations: i < count ? [{ type: 'depends-on', target: `n${i + 1}` }] : [],
      contentHash: createHash('sha256').update(value).digest('hex').slice(0, 16),
    };
    writeFileSync(path.join(dir, `n${i}.md`), `---\n${JSON.stringify(fm)}\n---\n\n`);
  }
}

/** Builds the retrieval index the knowledge reads need, the way an operator does. */
export function buildKnowledgeIndex(root: string): void {
  const r = spawnSync('node', [path.join(REPO_ROOT, 'pipeline-cli/bin/cli-context.mjs'), 'index'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`cli-context index failed: ${r.stdout}${r.stderr}`);
}

/** A project with a little of everything every read call serves. */
export function createFixture(): Fixture {
  const root = tmpDir('control-root-');
  const home = tmpDir('control-home-');
  const memoryDir = path.join(root, 'mem');
  const board = path.join(root, '.ai-sdlc', 'dispatch');
  for (const sub of ['queue', 'inflight', 'done', 'failed']) {
    mkdirSync(path.join(board, sub), { recursive: true });
  }
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  writeFileSync(
    path.join(root, '.claude', 'settings.json'),
    JSON.stringify({ autoMemoryDirectory: memoryDir }),
  );
  writeFileSync(path.join(root, 'README.md'), 'a project\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', 'README.md');
  git(root, 'commit', '-q', '-m', 'init');
  const wtParent = tmpDir('control-wt-');
  const worktree = path.join(wtParent, 'aisdlc-1');
  git(root, 'worktree', 'add', '-q', '-b', 'ai-sdlc/aisdlc-1', worktree);
  writeFileSync(path.join(worktree, 'changed.txt'), 'line one\nline two\n');
  git(worktree, 'add', 'changed.txt');
  git(worktree, 'commit', '-q', '-m', 'change');

  writeRoster(board, 2);
  writeLandingRecords(board, 2);
  writeFileSync(
    path.join(board, 'watchdog-report.json'),
    JSON.stringify({
      schemaVersion: 'v1',
      startedAt: '2026-12-09T12:00:00.000Z',
      durationMs: 1,
      boardDir: board,
      rows: [],
      cap: {},
      load: {},
      usage: '',
      heldPrs: [],
      openGaps: 0,
    }),
  );
  appendDecision(root, 1);
  writeTasks(root, 2, 'tasks');
  writeTasks(root, 1, 'completed');
  writeRfcs(root, 2);
  writeMemory(memoryDir, 2);
  writeKnowledge(root, 4);
  buildKnowledgeIndex(root);

  return {
    root,
    home,
    memoryDir,
    worktree,
    tokenFile: path.join(tmpDir('control-cfg-'), 'cfg', 'token'),
    board,
    cleanup: removeTmpDirs,
  };
}

/** Every file and directory under `dir` with its content hash and mtime. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = path.join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) {
        out[`${p}/`] = `dir@${st.mtimeMs}`;
        walk(p);
      } else {
        out[p] = `${createHash('sha1').update(readFileSync(p)).digest('hex')}@${st.mtimeMs}`;
      }
    }
  };
  walk(dir);
  return out;
}
