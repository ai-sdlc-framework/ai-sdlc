/** AISDLC-1027/1982: a queued task waits for its task file's `dependencies:`, which count once landed. */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildDependencyGraph, preflight } from '../deps/dependency-graph.js';
import {
  claimNext,
  ensureBoardDirs,
  listBoard,
  patchDoneVerdict,
  readQueuedManifest,
  writeManifest,
  writeVerdict,
} from './board.js';
import { enqueueTasks } from './enqueue.js';
import { computeBlockers } from '../hierarchy/dispatch-loop.js';
import { listHeld } from '../hierarchy/held-triage.js';
import { reprioritizeQueued } from './reprioritize.js';
import { FAILED_MANIFEST_SUFFIX, requeueFailed } from './requeue.js';
import type { DispatchManifest } from './types.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let root: string;
let board: string;

function task(id: string, deps: string[], dir: 'tasks' | 'completed' = 'tasks'): string {
  const rel = `backlog/${dir}/${id.toLowerCase()} - t.md`;
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  const status = dir === 'completed' ? 'Done' : 'To Do';
  writeFileSync(
    abs,
    `---\nid: ${id}\ntitle: t\nstatus: ${status}\ndependencies: [${deps.join(', ')}]\n---\n\nbody\n`,
  );
  return rel;
}

function mk(taskId: string, taskFile: string, extra: Partial<DispatchManifest> = {}) {
  return {
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'any',
    dispatchedAt: '2026-05-20T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile, verifyCommands: ['pnpm build'] },
    ...extra,
  } as DispatchManifest;
}

function deliver(id: string, landed?: string): void {
  writeVerdict(board, {
    schemaVersion: 'v1',
    taskId: id,
    outcome: 'success',
    completedAt: '2026-05-20T10:30:00.000Z',
    workerId: 'w',
    ...(landed ? { landed } : {}),
  });
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'after-derive-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  ensureBoardDirs(board);
});
afterEach(() => removeFixtureDir(root));

describe('dependencies are read from the task file (AISDLC-1982)', () => {
  const enqueue = (id: string, file: string, after?: string[]): void => {
    enqueueTasks(board, [{ taskId: id, ...(after ? { after } : {}) }], {
      baseSha: 'abc1234',
      dispatchedBy: 'op',
      workDir: root,
      resolveTaskFile: () => file,
    });
  };
  const entry = (id: string) => listBoard(board).find((e) => e.taskId === id);
  const blockerLines = (): string[] =>
    computeBlockers(board, null, []).filter((l) => !l.includes('no executor'));

  it('enqueue stores only the explicit order', () => {
    const file = task('AISDLC-2', ['AISDLC-1']);
    enqueue('AISDLC-2', file);
    expect(readQueuedManifest(board, 'AISDLC-2')?.after).toBeUndefined();
    const other = task('AISDLC-3', ['AISDLC-1']);
    enqueue('AISDLC-3', other, ['AISDLC-5']);
    expect(readQueuedManifest(board, 'AISDLC-3')?.after).toEqual(['AISDLC-5']);
  });

  it('a dependency added after enqueue holds the task, with the reason naming it', () => {
    task('AISDLC-1', []);
    const file = task('AISDLC-2', []);
    enqueue('AISDLC-2', file);
    expect(entry('AISDLC-2')?.eligible).toBe(true);
    task('AISDLC-2', ['AISDLC-1']);
    expect(entry('AISDLC-2')).toMatchObject({
      eligible: false,
      reason: 'task AISDLC-1 is not on the board',
      waitsOn: ['AISDLC-1'],
    });
    expect(claimNext(board, 'in-session-agent').claimed).toBe(false);
  });

  it('a dependency removed after enqueue no longer holds the task', () => {
    task('AISDLC-1', []);
    const file = task('AISDLC-2', ['AISDLC-1']);
    enqueue('AISDLC-2', file);
    expect(entry('AISDLC-2')?.eligible).toBe(false);
    task('AISDLC-2', []);
    expect(entry('AISDLC-2')?.eligible).toBe(true);
    expect(blockerLines()).toEqual([]);
    expect(claimNext(board, 'in-session-agent').claimed).toBe(true);
  });

  it('the explicit order and the file both hold, and every reader names both', () => {
    task('AISDLC-1', []);
    task('AISDLC-5', []);
    const file = task('AISDLC-2', ['AISDLC-1']);
    enqueue('AISDLC-2', file, ['AISDLC-5']);
    expect(entry('AISDLC-2')?.waitsOn).toEqual(['AISDLC-5', 'AISDLC-1']);
    expect(entry('AISDLC-2')?.reason).toBe(
      'task AISDLC-5 is not on the board; task AISDLC-1 is not on the board',
    );
    expect(blockerLines()).toEqual(['AISDLC-2: waits on AISDLC-5, AISDLC-1']);
    expect(listHeld(board, root).map((r) => r.dependency)).toEqual(['AISDLC-5', 'AISDLC-1']);
    deliver('AISDLC-5', '2026-05-20T11:00:00.000Z');
    expect(entry('AISDLC-2')?.waitsOn).toEqual(['AISDLC-1']);
    deliver('AISDLC-1', '2026-05-20T11:00:00.000Z');
    expect(entry('AISDLC-2')?.eligible).toBe(true);
  });

  it('an unreadable task file holds the task and the reason names the file', () => {
    task('AISDLC-1', []);
    writeManifest(board, mk('AISDLC-2', 'backlog/tasks/missing.md'));
    const reason = 'task file backlog/tasks/missing.md cannot be read';
    expect(entry('AISDLC-2')).toMatchObject({ eligible: false, reason });
    expect(blockerLines()).toEqual([`AISDLC-2: ${reason}`]);
    expect(claimNext(board, 'in-session-agent').claimed).toBe(false);
  });

  it('a task file without frontmatter holds the task', () => {
    const file = task('AISDLC-2', []);
    writeFileSync(path.join(root, file), 'no frontmatter\n');
    writeManifest(board, mk('AISDLC-2', file));
    expect(entry('AISDLC-2')?.eligible).toBe(false);
  });

  it('a renamed task file is found by its id', () => {
    task('AISDLC-2', []);
    writeManifest(board, mk('AISDLC-2', 'backlog/tasks/aisdlc-2 - old title.md'));
    expect(entry('AISDLC-2')?.eligible).toBe(true);
  });

  it('neither requeue nor reprioritize copies the dependencies', () => {
    const file = task('AISDLC-2', ['AISDLC-1']);
    writeFileSync(
      path.join(board, 'failed', `AISDLC-2${FAILED_MANIFEST_SUFFIX}`),
      JSON.stringify(mk('AISDLC-2', file)),
    );
    writeFileSync(
      path.join(board, 'failed', 'AISDLC-2.verdict.json'),
      JSON.stringify({ schemaVersion: 'v1', taskId: 'AISDLC-2', outcome: 'failed' }),
    );
    requeueFailed(board, 'AISDLC-2', { prState: () => 'NONE' });
    reprioritizeQueued(board, 'AISDLC-2', { priority: 3 });
    const m = readQueuedManifest(board, 'AISDLC-2');
    expect(m?.after).toBeUndefined();
    expect(m?.priority).toBe(3);
    expect(entry('AISDLC-2')?.waitsOn).toEqual(['AISDLC-1']);
  });
});

describe('a dependency counts only once landed', () => {
  it('holds a delivered-not-landed dependency and releases it on landing', () => {
    const file = task('AISDLC-2', ['AISDLC-1']);
    task('AISDLC-1', []);
    writeManifest(board, mk('AISDLC-2', file, { after: ['AISDLC-1'] }));
    deliver('AISDLC-1');
    expect(claimNext(board, 'in-session-agent').claimed).toBe(false);
    expect(listBoard(board)[0]?.reason).toBe('waiting for AISDLC-1 to land');
    patchDoneVerdict(board, 'AISDLC-1', { landed: '2026-05-20T11:00:00.000Z' });
    expect(claimNext(board, 'in-session-agent').claimed).toBe(true);
  });

  it('releases a dependency whose task file is Done on main', () => {
    const file = task('AISDLC-2', ['AISDLC-1']);
    task('AISDLC-1', [], 'completed');
    writeManifest(board, mk('AISDLC-2', file, { after: ['AISDLC-1'] }));
    expect(claimNext(board, 'in-session-agent').claimed).toBe(true);
  });

  it('invariant: every eligible manifest passes the executor dependency preflight', () => {
    task('AISDLC-1', []);
    task('AISDLC-3', [], 'completed');
    const cases: [string, string[]][] = [
      ['AISDLC-10', ['AISDLC-1']],
      ['AISDLC-11', ['AISDLC-3']],
      ['AISDLC-12', []],
    ];
    for (const [id, deps] of cases) {
      const file = task(id, deps);
      enqueueTasks(board, [{ taskId: id }], {
        baseSha: 'abc1234',
        dispatchedBy: 'op',
        workDir: root,
        resolveTaskFile: () => file,
      });
    }
    deliver('AISDLC-1');
    const check = (): void => {
      const graph = buildDependencyGraph({ workDir: root });
      for (const e of listBoard(board).filter((x) => x.state === 'queue' && x.eligible)) {
        expect(preflight(graph, e.taskId).ok).toBe(true);
      }
    };
    check();
    expect(listBoard(board).find((e) => e.taskId === 'AISDLC-10')?.eligible).toBe(false);
    expect(listBoard(board).find((e) => e.taskId === 'AISDLC-11')?.eligible).toBe(true);
  });
});

describe('reprioritize --note never writes resume (AISDLC-1047)', () => {
  it('keeps resume byte-identical and puts the note in reorderNote', () => {
    const resume = {
      note: 'cleanup\nthen fix',
      resumedAt: '2026-10-11T00:00:00.000Z',
      resumedBy: 'dispatch',
    };
    writeManifest(board, { ...mk('AISDLC-2', 'backlog/tasks/missing.md'), resume });
    reprioritizeQueued(board, 'AISDLC-2', { priority: 0, note: 'reorder text' });
    const m = readQueuedManifest(board, 'AISDLC-2');
    expect(m?.resume).toEqual(resume);
    expect(m?.resume?.note).toBe('cleanup\nthen fix');
    expect(m?.reorderNote).toBe('reorder text');
  });

  it('never-started manifest gets reorderNote and no resume', () => {
    writeManifest(board, mk('AISDLC-3', 'backlog/tasks/missing.md'));
    reprioritizeQueued(board, 'AISDLC-3', { priority: 0, note: 'why' });
    const m = readQueuedManifest(board, 'AISDLC-3');
    expect(m?.resume).toBeUndefined();
    expect(m?.reorderNote).toBe('why');
  });
});
