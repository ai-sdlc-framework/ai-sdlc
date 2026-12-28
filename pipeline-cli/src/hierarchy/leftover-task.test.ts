import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { removeLeftoverTasks, type FileDeps } from '../cli/file.js';
import { landedFixTaskIds } from './leftover-task.js';
import { writeLanding, type LandingRecord } from './reconcile.js';

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const PARENT = 'backlog/tasks/aisdlc-1789 - fix.md';
const DONE = 'backlog/completed/aisdlc-1789 - fix.md';
const CHILD = 'backlog/tasks/aisdlc-1789.1 - other.md';
const task = (id: string, status: string) => `---\nid: ${id}\nstatus: ${status}\n---\n`;

describe('a fixesPr task leaves one task file (AISDLC-1821)', () => {
  let root: string;
  let repo: string;
  let deps: FileDeps;
  let prs: string[][];
  let createFails: boolean;

  const commit = (file: string, content: string, branch = 'main') => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), content);
    sh(repo, 'add', '--', file);
    sh(repo, 'commit', '-m', file);
    sh(repo, 'push', 'origin', `HEAD:refs/heads/${branch}`);
  };
  const onMain = () => {
    sh(repo, 'fetch', 'origin', 'main');
    return sh(repo, 'ls-tree', '-r', '--name-only', 'origin/main', 'backlog/').split('\n');
  };

  /** The target branch is cut before main gets the task file; the fix run completes it there. */
  const landOlderBranch = () => {
    sh(repo, 'checkout', '-b', 'target');
    sh(repo, 'checkout', 'main');
    commit(PARENT, task('AISDLC-1789', 'To Do'));
    sh(repo, 'checkout', 'target');
    commit(DONE, task('AISDLC-1789', 'Done'), 'target');
    sh(repo, 'checkout', 'main');
    sh(repo, 'merge', '--squash', 'target');
    sh(repo, 'commit', '-m', 'land');
    sh(repo, 'push', 'origin', 'HEAD:refs/heads/main');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'leftover-'));
    const remote = join(root, 'remote.git');
    repo = join(root, 'repo');
    execFileSync('git', ['init', '--bare', '-b', 'main', remote]);
    execFileSync('git', ['clone', remote, repo], { stdio: 'pipe' });
    sh(repo, 'config', 'user.email', 't@t');
    sh(repo, 'config', 'user.name', 't');
    sh(repo, 'checkout', '-b', 'main');
    commit('README.md', 'x\n');
    prs = [];
    createFails = false;
    deps = {
      drift: () => null,
      dor: () => null,
      exec(cmd, args, cwd) {
        if (cmd === 'gh' && args[1] === 'create') {
          if (createFails) return { status: 1, stdout: '', stderr: 'down' };
          prs.push(args);
          return { status: 0, stdout: 'https://github.com/o/r/pull/9\n', stderr: '' };
        }
        if (cmd === 'gh') {
          return { status: 0, stdout: prs.length ? '[{"number":9}]' : '[]', stderr: '' };
        }
        if (cmd !== 'git') return { status: 0, stdout: '', stderr: '' };
        const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
        return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
    };
  });

  afterEach(() => removeFixtureDir(root));

  it('leaves one copy, in backlog/completed, after landing; a second run opens no PR', () => {
    landOlderBranch();
    expect(onMain()).toEqual(expect.arrayContaining([PARENT, DONE]));

    const lines = removeLeftoverTasks(repo, ['AISDLC-1789'], deps);
    expect(lines).toHaveLength(1);
    expect(removeLeftoverTasks(repo, ['AISDLC-1789'], deps)).toEqual([]);
    expect(prs).toHaveLength(1);

    sh(repo, 'fetch', 'origin');
    sh(repo, 'merge', '--squash', 'origin/ai-sdlc/close-aisdlc-1789-leftover');
    sh(repo, 'commit', '-m', 'removal');
    sh(repo, 'push', 'origin', 'HEAD:refs/heads/main');
    expect(onMain()).toEqual([DONE]);
    expect(removeLeftoverTasks(repo, ['AISDLC-1789'], deps)).toEqual([]);
    expect(prs).toHaveLength(1);
  });

  it('opens the PR on a later run when gh failed after the push', () => {
    landOlderBranch();
    createFails = true;
    expect(() => removeLeftoverTasks(repo, ['AISDLC-1789'], deps)).toThrow('gh pr create failed');
    expect(() => removeLeftoverTasks(repo, ['AISDLC-1789'], deps)).toThrow('gh pr create failed');
    createFails = false;
    expect(removeLeftoverTasks(repo, ['AISDLC-1789'], deps)).toHaveLength(1);
    expect(prs).toHaveLength(1);
  });

  it('does not touch an id that only starts with the same characters', () => {
    commit(CHILD, task('AISDLC-1789.1', 'To Do'));
    commit(DONE, task('AISDLC-1789', 'Done'));
    expect(removeLeftoverTasks(repo, ['AISDLC-1789', 'AISDLC-178'], deps)).toEqual([]);
    expect(removeLeftoverTasks(repo, ['AISDLC-1789.1', 'not an id'], deps)).toEqual([]);
    expect(prs).toEqual([]);
  });

  it('keeps the file when the completed copy belongs to another id', () => {
    commit(PARENT, task('AISDLC-1789', 'To Do'));
    commit(DONE, task('AISDLC-1789.1', 'Done'));
    expect(removeLeftoverTasks(repo, ['AISDLC-1789'], deps)).toEqual([]);
    expect(removeLeftoverTasks(repo, [], deps)).toEqual([]);
    expect(prs).toEqual([]);
  });

  it('names only delivered fixesPr tasks whose target PR landed', () => {
    const board = join(root, 'board');
    mkdirSync(join(board, 'done'), { recursive: true });
    const verdict = (taskId: string, extra: object) =>
      writeFileSync(
        join(board, 'done', `${taskId}.verdict.json`),
        JSON.stringify({ taskId, outcome: 'success', completedAt: '2026-01-01', ...extra }),
      );
    verdict('AISDLC-1', { fixesPr: 5 });
    verdict('AISDLC-2', { fixesPr: 6 });
    verdict('AISDLC-3', {});
    writeLanding(board, { pr: 5, landed: '2026-01-02', history: [] } as unknown as LandingRecord);
    writeLanding(board, { pr: 6, history: [] } as unknown as LandingRecord);
    expect(landedFixTaskIds(board)).toEqual(['AISDLC-1']);
  });
});
