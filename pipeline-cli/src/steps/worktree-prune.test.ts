import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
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

function git(dir: string, ...args: string[]): void {
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    env: stripGitRedirects(process.env),
    stdio: 'ignore',
  });
}

function gitOutput(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], {
    env: stripGitRedirects(process.env),
    encoding: 'utf8',
  }).trim();
}

/** A repository with one clean, pushed worktree holding reinstallable output. */
function repo(): { root: string; wt: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'prune-')));
  roots.push(root);
  git(root, 'init', '-b', 'main');
  put(root, '.gitignore', 'node_modules\ndist/\n.env\n.worktrees/\n.ai-sdlc/\n');
  put(root, 'src/a.ts');
  put(root, 'dist/kept-tracked.js');
  git(root, 'add', '.gitignore', 'src/a.ts');
  git(root, 'add', '-f', 'dist/kept-tracked.js');
  git(root, 'commit', '-m', 'init', '--no-verify');
  const wt = join(root, '.worktrees', 'aisdlc-1');
  git(root, 'worktree', 'add', '-b', 'ai-sdlc/aisdlc-1', wt);
  git(root, 'update-ref', 'refs/remotes/origin/ai-sdlc/aisdlc-1', 'ai-sdlc/aisdlc-1');
  put(wt, 'node_modules/p/index.js');
  put(wt, 'pkg/node_modules/q/index.js');
  put(wt, 'pkg/dist/out.js');
  put(wt, '.env', 'secret');
  return { root, wt };
}

const answer = (stdout: string, code = 0) => Promise.resolve({ stdout, stderr: '', code });
/** Real git; `gh` reports an open PR and `lsof` answers as scripted. */
const runnerWith =
  (lsof: { stdout: string; code?: number }): typeof defaultRunner =>
  (cmd, args, opts) => {
    if (cmd === 'gh') return answer(JSON.stringify([{ number: 7, state: 'OPEN' }]));
    if (cmd === 'lsof') return answer(lsof.stdout, lsof.code);
    return defaultRunner(cmd, args, opts);
  };
const runner = runnerWith({ stdout: 'p1\nfcwd\nn/\n' });
const logger = { info: () => {}, warn: () => {} };

describe('kept worktree output (AISDLC-1646)', () => {
  it('keeps everything while the task is not delivered', async () => {
    const { root, wt } = repo();
    await sweepMergedWorktrees({ workDir: root, runner, logger });
    expect(existsSync(join(wt, 'node_modules'))).toBe(true);
  });

  function deliver(root: string): void {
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
  }

  const intact = (wt: string): void => {
    for (const kept of ['node_modules', 'pkg/node_modules', 'pkg/dist']) {
      expect(existsSync(join(wt, kept)), kept).toBe(true);
    }
  };

  it('removes node_modules and ignored build output of a delivered task only', async () => {
    const { root, wt } = repo();
    deliver(root);
    await sweepMergedWorktrees({ workDir: root, runner, logger });
    for (const gone of ['node_modules', 'pkg/node_modules', 'pkg/dist']) {
      expect(existsSync(join(wt, gone)), gone).toBe(false);
    }
    for (const kept of ['.env', 'src/a.ts', 'dist/kept-tracked.js']) {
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

  it.each([
    [
      'unpushed commits',
      (wt: string) => git(wt, 'commit', '--allow-empty', '-m', 'more', '--no-verify'),
    ],
    ['uncommitted changes', (wt: string) => put(wt, 'src/a.ts', 'modified')],
    [
      'a merge in progress',
      (wt: string) => {
        git(wt, 'commit', '--allow-empty', '-m', 'side', '--no-verify');
        git(wt, 'branch', 'side');
        git(wt, 'reset', '--soft', 'HEAD~1');
        git(wt, 'merge', '--no-ff', '--no-commit', 'side');
      },
    ],
    [
      'a rebase stopped part way',
      (wt: string) => {
        git(wt, 'commit', '--allow-empty', '-m', 'more', '--no-verify');
        git(wt, 'update-ref', 'refs/remotes/origin/ai-sdlc/aisdlc-1', 'HEAD');
        expect(() => git(wt, 'rebase', '--keep-empty', '--exec', 'false', 'HEAD~1')).toThrow();
      },
    ],
    // The stopped rebase above detaches HEAD, which pass 1 skips. These leave the branch
    // checked out, so only the in-progress check can keep the output.
    ...['rebase-merge', 'rebase-apply'].map(
      (name) =>
        [
          `a ${name} directory and the branch checked out`,
          (wt: string) => mkdirSync(resolve(wt, gitOutput(wt, 'rev-parse', '--git-path', name))),
        ] as [string, (wt: string) => void],
    ),
  ])('keeps output of a delivered worktree with %s', async (_name, arrange) => {
    const { root, wt } = repo();
    deliver(root);
    arrange(wt);
    await sweepMergedWorktrees({ workDir: root, runner, logger });
    intact(wt);
  });

  it.each([
    ['a process in a subdirectory', (wt: string) => ({ stdout: `n/\nn${wt}/pkg\n` })],
    ['lsof failing', () => ({ stdout: 'n/\n', code: 1 })],
    ['lsof listing nothing', () => ({ stdout: '' })],
  ])('keeps output of a delivered worktree with %s', async (_name, lsof) => {
    const { root, wt } = repo();
    deliver(root);
    const infos: string[] = [];
    await sweepMergedWorktrees({
      workDir: root,
      runner: runnerWith(lsof(wt)),
      logger: { ...logger, info: (m) => infos.push(m) },
    });
    intact(wt);
    expect(infos.join('\n')).toContain('output kept');
  });

  it('is not held by a process in a sibling directory with the same prefix', async () => {
    const { root, wt } = repo();
    deliver(root);
    await sweepMergedWorktrees({
      workDir: root,
      runner: runnerWith({ stdout: `n${wt}0\n` }),
      logger,
    });
    expect(existsSync(join(wt, 'node_modules'))).toBe(false);
  });

  it.skipIf(spawnSync('lsof', ['-v']).error !== undefined)(
    'sees a real live process inside the worktree',
    async () => {
      const { root, wt } = repo();
      deliver(root);
      const child = spawn('sleep', ['60'], { cwd: join(wt, 'src'), stdio: 'ignore' });
      await once(child, 'spawn');
      const real: typeof defaultRunner = (cmd, args, opts) =>
        cmd === 'lsof' ? defaultRunner(cmd, args, opts) : runner(cmd, args, opts);
      try {
        await sweepMergedWorktrees({ workDir: root, runner: real, logger });
        intact(wt);
      } finally {
        child.kill();
        await once(child, 'exit');
      }
      await sweepMergedWorktrees({ workDir: root, runner: real, logger });
      expect(existsSync(join(wt, 'node_modules'))).toBe(false);
    },
  );

  it('names only dependency and build paths as reinstallable', () => {
    expect(isPrunablePath('a/.next/')).toBe(true);
    expect(isPrunablePath('node_modules')).toBe(true);
    expect(isPrunablePath('x.tsbuildinfo')).toBe(true);
    expect(isPrunablePath('dist')).toBe(false);
    expect(isPrunablePath('data/')).toBe(false);
  });
});
