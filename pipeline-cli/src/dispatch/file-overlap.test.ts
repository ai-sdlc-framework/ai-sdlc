import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { claimNext, ensureBoardDirs, listBoard, peekQueueOrder, writeManifest } from './board.js';
import {
  filingOverlapWarnings,
  inflightFileSet,
  openTaskFacts,
  parseTaskFileFacts,
} from './file-overlap.js';
import type { DispatchManifest } from './types.js';
import { overlapWarnings } from '../cli/file.js';

let root: string;
let boardDir: string;

function task(id: string, refs: string[], extra = ''): string {
  return `---\nid: ${id}\ntitle: t\nstatus: To Do\ndependencies: []\nreferences:\n${refs.map((r) => `  - ${r}`).join('\n')}\n${extra}---\n\nbody\n`;
}

function addTask(id: string, refs: string[], extra = ''): void {
  writeFileSync(path.join(root, 'backlog/tasks', `${id} - t.md`), task(id, refs, extra));
}

function mk(taskId: string, extra: Partial<DispatchManifest> = {}): DispatchManifest {
  return {
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'HEAD',
    workerKind: 'any',
    dispatchedAt: '2026-05-20T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: `backlog/tasks/${taskId}.md`, verifyCommands: [] },
    ...extra,
  };
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'overlap-'));
  mkdirSync(path.join(root, 'backlog/tasks'), { recursive: true });
  mkdirSync(path.join(root, 'backlog/completed'), { recursive: true });
  boardDir = path.join(root, '.ai-sdlc/dispatch');
  ensureBoardDirs(boardDir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function queue(m: DispatchManifest): void {
  writeManifest(boardDir, m);
}

function inflight(m: DispatchManifest): void {
  queue(m);
  expect(claimNext(boardDir, 'in-session-agent', undefined, { onlyTaskId: m.taskId }).claimed).toBe(
    true,
  );
}

function gitWorktree(taskId: string, changed: string[]): string {
  const wt = path.join(root, '.worktrees', taskId.toLowerCase());
  mkdirSync(wt, { recursive: true });
  const g = (...a: string[]) => execFileSync('git', ['-C', wt, ...a], { stdio: 'pipe' });
  g('init', '-q');
  g('config', 'user.email', 'a@b.c');
  g('config', 'user.name', 'n');
  writeFileSync(path.join(wt, 'seed.txt'), 'x');
  g('add', '.');
  g('commit', '-q', '-m', 'seed');
  for (const f of changed) {
    mkdirSync(path.dirname(path.join(wt, f)), { recursive: true });
    writeFileSync(path.join(wt, f), 'changed');
    g('add', f);
  }
  return wt;
}

describe('file-overlap hold (AISDLC-1596)', () => {
  it('holds a queued task that overlaps an inflight worktree diff, then claims once it lands', () => {
    gitWorktree('AISDLC-1', ['app/menu.ts']);
    addTask('AISDLC-1', ['spec/rfcs/RFC-1.md']);
    addTask('AISDLC-2', ['app/menu.ts', 'spec/rfcs/RFC-1.md']);
    inflight(mk('AISDLC-1'));
    queue(mk('AISDLC-2'));

    expect(claimNext(boardDir, 'in-session-agent').claimed).toBe(false);
    const held = listBoard(boardDir).find((e) => e.taskId === 'AISDLC-2');
    expect(held?.eligible).toBe(false);
    expect(held?.reason).toBe('overlaps inflight AISDLC-1 on app/menu.ts');
    // spawn side (AC4): the ephemeral tick spawns only from peekQueueOrder
    expect(peekQueueOrder(boardDir, undefined, 'in-session-agent')).toEqual([]);

    unlinkSync(path.join(boardDir, 'inflight', 'AISDLC-1.dispatch.json'));
    expect(peekQueueOrder(boardDir).map((e) => e.taskId)).toEqual(['AISDLC-2']);
    expect(claimNext(boardDir, 'in-session-agent').manifest?.taskId).toBe('AISDLC-2');
  });

  it('uses the open PR snapshot files in preference to the worktree diff', () => {
    gitWorktree('AISDLC-1', ['other/file.ts']);
    addTask('AISDLC-1', ['x/y.ts']);
    addTask('AISDLC-2', ['pipeline/shared/']);
    inflight(mk('AISDLC-1'));
    queue(mk('AISDLC-2'));
    writeFileSync(
      path.join(boardDir, 'pr-snapshot.json'),
      JSON.stringify({
        fetchedAt: 'x',
        prs: [
          { headRefName: 'ai-sdlc/aisdlc-1-thing', files: [{ path: 'pipeline/shared/store.ts' }] },
        ],
      }),
    );
    const held = listBoard(boardDir).find((e) => e.taskId === 'AISDLC-2');
    expect(held?.reason).toBe('overlaps inflight AISDLC-1 on pipeline/shared/store.ts');
  });

  it('falls back to the frontmatter when there is no PR and no worktree', () => {
    addTask('AISDLC-1', ['a/b.ts']);
    addTask('AISDLC-2', ['a/b.ts']);
    inflight(mk('AISDLC-1', { worktree: '.worktrees/missing' }));
    queue(mk('AISDLC-2'));
    expect(listBoard(boardDir).find((e) => e.taskId === 'AISDLC-2')?.reason).toBe(
      'overlaps inflight AISDLC-1 on a/b.ts',
    );
  });

  it('never overlaps on excluded paths, and an empty candidate set degrades open', () => {
    addTask('AISDLC-1', ['spec/rfcs/RFC-1.md', 'backlog/tasks/x.md', 'CHANGELOG.md']);
    addTask('AISDLC-2', ['spec/rfcs/RFC-1.md', 'backlog/tasks/x.md']);
    addTask('AISDLC-3', ['spec/rfcs/RFC-1.md']);
    inflight(mk('AISDLC-1', { worktree: '.worktrees/missing' }));
    queue(mk('AISDLC-2'));
    queue(mk('AISDLC-3'));
    expect(
      listBoard(boardDir)
        .filter((e) => e.state === 'queue')
        .map((e) => e.eligible),
    ).toEqual([true, true]);
  });
});

describe('inflight worktree diff base (AISDLC-1809)', () => {
  const wt = () => path.join(root, '.worktrees/aisdlc-1');
  const g = (...a: string[]) =>
    execFileSync('git', ['-C', wt(), ...a], { stdio: 'pipe', encoding: 'utf8' }).trim();

  function commit(file: string): string {
    writeFileSync(path.join(wt(), file), file);
    g('add', file);
    g('commit', '-q', '-m', file);
    return g('rev-parse', 'HEAD');
  }

  /** A repository on `trunk` whose stored `baseSha` predates a file landed on it. */
  function repo(trunk = 'main'): string {
    mkdirSync(wt(), { recursive: true });
    g('init', '-q');
    g('symbolic-ref', 'HEAD', `refs/heads/${trunk}`);
    g('config', 'user.email', 'a@b.c');
    g('config', 'user.name', 'n');
    g('config', 'commit.gpgsign', 'false');
    const baseSha = commit('seed.txt');
    commit('landed.ts');
    addTask('AISDLC-1', ['front/matter.ts']);
    return baseSha;
  }

  const files = (baseSha: string) =>
    inflightFileSet(boardDir, root, {
      taskId: 'AISDLC-1',
      worktree: '.worktrees/aisdlc-1',
      baseSha,
    }).sort();

  function work(): void {
    g('checkout', '-q', '-b', 'task');
    commit('committed.ts');
    writeFileSync(path.join(wt(), 'seed.txt'), 'edited');
  }

  it('yields the frontmatter files at the tip of the default branch with no changes', () => {
    const baseSha = repo();
    g('checkout', '-q', '-b', 'task');
    expect(files(baseSha)).toEqual(['front/matter.ts']);
  });

  it('yields only the committed and uncommitted files of the branch', () => {
    const baseSha = repo();
    work();
    expect(files(baseSha)).toEqual(['committed.ts', 'seed.txt']);
  });

  it('yields only those files after the default branch moves ahead', () => {
    const baseSha = repo();
    work();
    g('stash', 'push', '-q');
    g('checkout', '-q', 'main');
    commit('later.ts');
    g('checkout', '-q', 'task');
    g('stash', 'apply', '-q');
    expect(files(baseSha)).toEqual(['committed.ts', 'seed.txt']);
  });

  it('prefers the remote default branch named by origin/HEAD over a stale local one', () => {
    const baseSha = repo();
    g('update-ref', 'refs/remotes/origin/develop', 'HEAD');
    g('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');
    g('checkout', '-q', '-b', 'task');
    g('branch', '-f', 'main', baseSha);
    commit('committed.ts');
    expect(files(baseSha)).toEqual(['committed.ts']);
  });

  it('diffs against baseSha when there is no merge base', () => {
    const baseSha = repo('trunk');
    expect(files(baseSha)).toEqual(['landed.ts']);
  });
});

describe('filing-time overlap warning (AISDLC-1596)', () => {
  const other = (extra: Partial<ReturnType<typeof parseTaskFileFacts> & object> = {}) => ({
    id: 'AISDLC-9',
    files: ['app/menu.ts'],
    dependencies: [],
    ...extra,
  });
  const mine = (deps = '[]', extra = '') =>
    task('AISDLC-10', ['app/menu.ts'])
      .replace('dependencies: []', `dependencies: ${deps}`)
      .replace('---\n\nbody', `${extra}---\n\nbody`);

  it('warns naming both tasks when they share a file with no edge or group', () => {
    const w = filingOverlapWarnings(mine(), [other()]);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('AISDLC-10 and AISDLC-9 both touch app/menu.ts');
  });

  it('does not warn with a dependency edge or a shared sequence group', () => {
    expect(filingOverlapWarnings(mine('[AISDLC-9]'), [other()])).toEqual([]);
    expect(filingOverlapWarnings(mine(), [other({ dependencies: ['AISDLC-10'] })])).toEqual([]);
    expect(
      filingOverlapWarnings(mine('[]', 'sequenceGroup: g\n'), [other({ sequenceGroup: 'g' })]),
    ).toEqual([]);
  });

  it('reads open tasks and ignores done ones through overlapWarnings', () => {
    addTask('AISDLC-9', ['app/menu.ts']);
    addTask('AISDLC-8', ['app/menu.ts']);
    writeFileSync(
      path.join(root, 'backlog/tasks/AISDLC-8 - t.md'),
      task('AISDLC-8', ['app/menu.ts']).replace('To Do', 'Done'),
    );
    const f = path.join(root, 'new.md');
    writeFileSync(f, mine());
    expect(openTaskFacts(root).map((t) => t.id)).toEqual(['AISDLC-9']);
    const w = overlapWarnings(root, f);
    expect(w).toHaveLength(1);
    expect(overlapWarnings(root, path.join(root, 'nope.md'))).toEqual([]);
  });
});
