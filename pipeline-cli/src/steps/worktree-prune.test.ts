import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultRunner } from '../runtime/exec.js';
import { stripGitRedirects } from '../hierarchy/git-env.js';
import { sweepMergedWorktrees } from './00-sweep.js';
import { isPrunablePath } from './worktree-prune.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function put(root: string, rel: string, text = 'x'): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

function repo(): { root: string; wt: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'prune-')));
  roots.push(root);
  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', root, ...args], {
      env: stripGitRedirects(process.env),
      stdio: 'ignore',
    });
  };
  git('init', '-b', 'main');
  put(root, '.gitignore', 'node_modules\ndist/\n.env\n.worktrees/\n.ai-sdlc/\n');
  put(root, 'src/a.ts');
  put(root, 'dist/kept-tracked.js');
  git('add', '.gitignore', 'src/a.ts');
  git('add', '-f', 'dist/kept-tracked.js');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'init', '--no-verify');
  const wt = join(root, '.worktrees', 'aisdlc-1');
  git('worktree', 'add', '-b', 'ai-sdlc/aisdlc-1', wt);
  put(wt, 'node_modules/p/index.js');
  put(wt, 'pkg/node_modules/q/index.js');
  put(wt, 'pkg/dist/out.js');
  put(wt, '.env', 'secret');
  put(wt, 'src/a.ts', 'modified');
  put(wt, 'notes.txt', 'unsaved');
  return { root, wt };
}

const runner: typeof defaultRunner = (cmd, args, opts) =>
  cmd === 'gh'
    ? Promise.resolve({
        stdout: JSON.stringify([{ number: 7, state: 'OPEN' }]),
        stderr: '',
        code: 0,
      })
    : defaultRunner(cmd, args, opts);
const logger = { info: () => {}, warn: () => {} };

describe('kept worktree output (AISDLC-1646)', () => {
  it('keeps everything while the task is not delivered', async () => {
    const { root, wt } = repo();
    await sweepMergedWorktrees({ workDir: root, runner, logger });
    expect(existsSync(join(wt, 'node_modules'))).toBe(true);
  });

  it('removes node_modules and ignored build output of a delivered task only', async () => {
    const { root, wt } = repo();
    put(
      root,
      '.ai-sdlc/dispatch/landing/7.json',
      JSON.stringify({
        pr: 7,
        kind: 'task',
        headBranch: 'ai-sdlc/aisdlc-1',
        taskId: 'AISDLC-1',
        delivered: 'now',
        history: [],
      }),
    );
    await sweepMergedWorktrees({ workDir: root, runner, logger });
    for (const gone of ['node_modules', 'pkg/node_modules', 'pkg/dist']) {
      expect(existsSync(join(wt, gone)), gone).toBe(false);
    }
    for (const kept of ['.env', 'src/a.ts', 'notes.txt', 'dist/kept-tracked.js']) {
      expect(existsSync(join(wt, kept)), kept).toBe(true);
    }
  });

  it.each([
    ['docs', 'ai-sdlc/file-aisdlc-1'],
    ['task', 'ai-sdlc/update-aisdlc-1'],
  ])('keeps output when only a %s record on %s is delivered', async (kind, headBranch) => {
    const { root, wt } = repo();
    put(
      root,
      '.ai-sdlc/dispatch/landing/8.json',
      JSON.stringify({
        pr: 8,
        kind,
        headBranch,
        taskId: 'AISDLC-1',
        delivered: 'now',
        landed: 'now',
        history: [],
      }),
    );
    await sweepMergedWorktrees({ workDir: root, runner, logger });
    expect(existsSync(join(wt, 'node_modules'))).toBe(true);
    expect(existsSync(join(wt, 'pkg/dist'))).toBe(true);
  });

  it('names only dependency and build paths as reinstallable', () => {
    expect(isPrunablePath('a/.next/')).toBe(true);
    expect(isPrunablePath('node_modules')).toBe(true);
    expect(isPrunablePath('x.tsbuildinfo')).toBe(true);
    expect(isPrunablePath('dist')).toBe(false);
    expect(isPrunablePath('data/')).toBe(false);
  });
});
