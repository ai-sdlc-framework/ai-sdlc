/**
 * Tests for Step 0 — sweepMergedWorktrees + listPrStatesByBranch.
 *
 * AISDLC-204: `--state all` so squash-merged PRs with deleted source branches
 * are found. AISDLC-958: one batched `gh pr list` per sweep (never one per
 * worktree) plus an on-disk cache of landed/closed branches.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { SWEEP_LOG_FILE } from './00-sweep.js';
import {
  sweepMergedWorktrees,
  lookupPrForBranch,
  sweepDue,
  SWEEP_CACHE_FILE,
  SWEEP_STATUS_FILE,
} from './00-sweep.js';
import { WORKTREE_SWEEP_DEFAULTS } from './00-worktree-disposition.js';
import { cleanupTmpProject, makeTmpProject } from '../__test-helpers/make-task.js';
import { FakeRunner, ok, fail as fakeRunnerFail } from '../__test-helpers/fake-runner.js';
import { makeGitEnv } from '../__test-helpers/git-env.js';
import { defaultRunner, type ExecResult, type Runner } from '../runtime/exec.js';

let tmp: string;

beforeEach(() => {
  tmp = makeTmpProject();
});
afterEach(() => {
  cleanupTmpProject(tmp);
});

type Pr = { number: number; state: string; headRefName: string; mergedAt: string | null };
const pr = (number: number, state: string, headRefName: string, mergedAt: string | null = null) =>
  ({ number, state, headRefName, mergedAt }) as Pr;
const list = (...prs: Pr[]) => ok(JSON.stringify(prs));

/** `git worktree list --porcelain` naming every directory now under `<tmp>/.worktrees`. */
const listAll = () => {
  const dir = join(tmp, '.worktrees');
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return ok(names.map((n) => `worktree ${join(dir, n)}\nHEAD x\n`).join('\n'));
};

/** Runner where worktree dir `<name>` has branch `ai-sdlc/<name>` and sha `sha-<name>`. */
function wtRunner(prs: Pr[], ghCalls?: string[][], pre?: (f: FakeRunner) => void) {
  const fake = new FakeRunner();
  pre?.(fake);
  return fake
    .on(/^git worktree list --porcelain/, listAll)
    .on(/^git -C .+ rev-parse --abbrev-ref HEAD/, (args) =>
      ok(`ai-sdlc/${(args[1] ?? '').split('/').pop()}\n`),
    )
    .on(/^git -C .+ rev-parse HEAD/, (args) => ok(`sha-${(args[1] ?? '').split('/').pop()}\n`))
    .on(/^git -C .+ status --porcelain/, ok(''))
    .on(/^git -C .+ rev-list --count/, ok('0\n'))
    .on(/^git -C .+ log -1/, ok(`${Math.floor(Date.now() / 1000)}\n`))
    .on(/^git worktree remove/, ok())
    .on(/^gh pr list/, (args) => {
      ghCalls?.push(args);
      const head = args[args.indexOf('--head') + 1];
      return list(...prs.filter((p) => p.headRefName === head));
    })
    .on(/^gh run list/, ok('[]'));
}

/** Backdate a directory so the no-PR grace window has passed. */
const age = (name: string, hours: number) => {
  const t = new Date(Date.now() - hours * 3_600_000);
  utimesSync(join(tmp, '.worktrees', name), t, t);
};

const mk = (name: string) => mkdirSync(join(tmp, '.worktrees', name), { recursive: true });
const cachePath = () => join(tmp, SWEEP_CACHE_FILE);

describe('lookupPrForBranch', () => {
  it('queries one branch with --head and --state all', async () => {
    const calls: string[][] = [];
    const fake = new FakeRunner().on(/^gh pr list/, (args) => {
      calls.push(args);
      return list(pr(1, 'MERGED', 'a', '2026-05-05T12:00:00Z'));
    });
    const m = await lookupPrForBranch(tmp, 'a', fake.toRunner());
    expect(calls[0]![calls[0]!.indexOf('--head') + 1]).toBe('a');
    expect(calls[0]![calls[0]!.indexOf('--state') + 1]).toBe('all');
    expect(m).toEqual({ state: 'MERGED', mergedAt: '2026-05-05T12:00:00Z' });
  });

  it('prefers an OPEN PR, else the newest, for a branch with several PRs', async () => {
    const open = new FakeRunner().on(
      /^gh pr list/,
      list(pr(5, 'MERGED', 'x', 't'), pr(9, 'OPEN', 'x'), pr(7, 'CLOSED', 'x')),
    );
    expect((await lookupPrForBranch(tmp, 'x', open.toRunner()))?.state).toBe('OPEN');
    const newest = new FakeRunner().on(
      /^gh pr list/,
      list(pr(3, 'CLOSED', 'y'), pr(4, 'MERGED', 'y', 't'), pr(2, 'CLOSED', 'y')),
    );
    expect((await lookupPrForBranch(tmp, 'y', newest.toRunner()))?.state).toBe('MERGED');
  });

  it('returns null on gh failure or bad json, no-PR on empty output', async () => {
    const run = (r: ReturnType<typeof ok>) =>
      lookupPrForBranch(tmp, 'b', new FakeRunner().on(/^gh pr list/, r).toRunner());
    expect(await run(fakeRunnerFail('auth', 1))).toBeNull();
    expect(await run(ok('{bad'))).toBeNull();
    expect(await run(ok('null'))).toEqual({ state: null, mergedAt: null });
    expect(await run(ok('[]'))).toEqual({ state: null, mergedAt: null });
  });
});

describe('Step 0 — sweepMergedWorktrees', () => {
  it('returns empty when .worktrees does not exist', async () => {
    const result = await sweepMergedWorktrees({ workDir: '/nonexistent/path/abcdef' });
    expect(result.swept).toEqual([]);
  });

  it('keeps OPEN-PR worktrees and no-PR worktrees inside the grace window', async () => {
    mk('wt-open');
    mk('wt-none');
    const fake = wtRunner([pr(1, 'OPEN', 'ai-sdlc/wt-open')]);
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept).toEqual([]);
  });

  it('removes a CLOSED-unmerged worktree and a no-PR worktree past the grace window', async () => {
    mk('wt-closed');
    mk('wt-none');
    mk('wt-fresh');
    age('wt-none', 7);
    const fake = wtRunner([pr(2, 'CLOSED', 'ai-sdlc/wt-closed')]);
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept.map((s) => [s.taskId, s.disposition]).sort()).toEqual([
      ['wt-closed', 'remove-closed'],
      ['wt-none', 'remove-no-pr'],
    ]);
  });

  it('removes an OPEN-PR worktree whose head is older than the stale window', async () => {
    mk('wt-old');
    const old = Math.floor(Date.now() / 1000) - 15 * 86400;
    const fake = wtRunner([pr(3, 'OPEN', 'ai-sdlc/wt-old')], undefined, (f) =>
      f.on(/^git -C .+ log -1/, ok(`${old}\n`)),
    );
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept[0]?.disposition).toBe('remove-stale');
  });

  it('at the cap evicts the oldest open-PR worktree by head age and logs it', async () => {
    const names = ['wt-a', 'wt-b', 'wt-c'];
    for (const n of names) mk(n);
    const days: Record<string, number> = { 'wt-a': 2, 'wt-b': 9, 'wt-c': 5 };
    const fake = wtRunner(
      names.map((n, i) => pr(i + 1, 'OPEN', `ai-sdlc/${n}`)),
      undefined,
      (f) =>
        f.on(/^git -C .+ log -1/, (args) => {
          const d = days[(args[1] ?? '').split('/').pop() ?? ''] ?? 1;
          return ok(`${Math.floor(Date.now() / 1000) - d * 86400}\n`);
        }),
    );
    const infos: string[] = [];
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: fake.toRunner(),
      config: { ...WORKTREE_SWEEP_DEFAULTS, ceiling: 2 },
      logger: { info: (m) => infos.push(m), warn: () => {} },
    });
    expect(result.swept.map((s) => [s.taskId, s.disposition])).toEqual([['wt-b', 'remove-cap']]);
    expect(infos.some((m) => m.includes('evicting oldest open-PR worktree'))).toBe(true);
  });

  it('below the cap nothing is evicted', async () => {
    mk('wt-a');
    mk('wt-b');
    const fake = wtRunner([pr(1, 'OPEN', 'ai-sdlc/wt-a'), pr(2, 'OPEN', 'ai-sdlc/wt-b')]);
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: fake.toRunner(),
      config: { ...WORKTREE_SWEEP_DEFAULTS, ceiling: 2 },
    });
    expect(result.swept).toEqual([]);
  });

  it('never removes inflight or fresh-sentinel worktrees, even when merged or closed', async () => {
    mk('aisdlc-5');
    mk('wt-sentinel');
    mk('wt-old-sentinel');
    mkdirSync(join(tmp, '.ai-sdlc', 'dispatch', 'inflight'), { recursive: true });
    writeFileSync(join(tmp, '.ai-sdlc', 'dispatch', 'inflight', 'AISDLC-5.dispatch.json'), '{}');
    writeFileSync(join(tmp, '.worktrees', 'wt-sentinel', '.active-task'), 'x');
    writeFileSync(join(tmp, '.worktrees', 'wt-old-sentinel', '.active-task'), 'x');
    const t = new Date(Date.now() - 30 * 3_600_000);
    utimesSync(join(tmp, '.worktrees', 'wt-old-sentinel', '.active-task'), t, t);
    const ghCalls: string[][] = [];
    const fake = wtRunner(
      [
        pr(1, 'MERGED', 'ai-sdlc/aisdlc-5', 't'),
        pr(2, 'CLOSED', 'ai-sdlc/wt-sentinel'),
        pr(3, 'CLOSED', 'ai-sdlc/wt-old-sentinel'),
      ],
      ghCalls,
    );
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept.map((s) => s.taskId)).toEqual(['wt-old-sentinel']);
    expect(ghCalls).toHaveLength(1);
  });

  it('classifies a PR older than the 200 most recent by a per-branch lookup', async () => {
    mk('ancient');
    const calls: string[][] = [];
    const fake = wtRunner([pr(7, 'MERGED', 'ai-sdlc/ancient', '2024-01-01T00:00:00Z')], calls);
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept[0]?.disposition).toBe('remove-merged');
    expect(calls[0]).toContain('--head');
    expect(calls[0]).not.toContain('200');
  });

  it('a failed PR lookup keeps the worktree (never read as no PR)', async () => {
    mk('flaky');
    age('flaky', 100);
    const fake = new FakeRunner()
      .on(/^git worktree list --porcelain/, listAll)
      .on(/^git -C .+ rev-parse --abbrev-ref HEAD/, ok('ai-sdlc/flaky\n'))
      .on(/^gh pr list/, fakeRunnerFail('rate limited', 1));
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept).toEqual([]);
  });

  it('skips detached HEAD worktrees', async () => {
    mk('detached');
    const fake = new FakeRunner()
      .on(/^git worktree list --porcelain/, listAll)
      .on(/^git -C .+ rev-parse --abbrev-ref HEAD/, ok('HEAD\n'));
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept).toEqual([]);
    expect(fake.calls.some((c) => c.command === 'gh')).toBe(false);
  });

  it('removes squash-merged worktrees (AISDLC-204)', async () => {
    mk('aisdlc-204');
    const fake = wtRunner([pr(328, 'MERGED', 'ai-sdlc/aisdlc-204', '2026-05-05T12:00:00Z')]);
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept).toHaveLength(1);
    expect(result.swept[0]?.branch).toBe('ai-sdlc/aisdlc-204');
    expect(result.swept[0]?.mergedAt).toBe('2026-05-05T12:00:00Z');
  });

  it('handles non-zero git exit by skipping the entry silently', async () => {
    mk('broken');
    const fake = new FakeRunner()
      .on(/^git worktree list --porcelain/, listAll)
      .on(/^git -C .+ rev-parse --abbrev-ref HEAD/, {
        stdout: '',
        stderr: 'fatal: not a git repository',
        code: 128,
      });
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept).toEqual([]);
  });

  it('gh failure: nothing swept, nothing cached', async () => {
    mk('a');
    const failing = new FakeRunner()
      .on(/^git worktree list --porcelain/, listAll)
      .on(/^git -C .+ rev-parse --abbrev-ref HEAD/, ok('ai-sdlc/a\n'))
      .on(/^gh pr list/, fakeRunnerFail('boom', 1));
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: failing.toRunner() });
    expect(result.swept).toEqual([]);
    expect(existsSync(cachePath())).toBe(false);
  });

  it('sweeps multiple merged worktrees in a single pass', async () => {
    mk('aisdlc-10');
    mk('aisdlc-11');
    mk('aisdlc-12');
    const fake = wtRunner([
      pr(10, 'MERGED', 'ai-sdlc/aisdlc-10', '2026-05-01T00:00:00Z'),
      pr(11, 'MERGED', 'ai-sdlc/aisdlc-11', '2026-05-02T00:00:00Z'),
      pr(12, 'OPEN', 'ai-sdlc/aisdlc-12'),
    ]);
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    expect(result.swept.map((s) => s.branch).sort()).toEqual([
      'ai-sdlc/aisdlc-10',
      'ai-sdlc/aisdlc-11',
    ]);
  });

  it('dirty merged worktree: logs the untracked paths and removes with --force', async () => {
    mk('dirty');
    const removeCalls: string[][] = [];
    const fake = wtRunner([pr(9, 'MERGED', 'ai-sdlc/dirty', 't')], undefined, (f) =>
      f
        .on(/^git -C .+ status --porcelain/, ok(' M src/file.ts\n?? out/build.js\n'))
        .on(/^git worktree remove/, (a) => {
          removeCalls.push(a);
          return ok();
        }),
    );
    const info: string[] = [];
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: fake.toRunner(),
      logger: { info: (m) => info.push(m), warn: () => undefined },
    });
    expect(result.swept).toHaveLength(1);
    expect(removeCalls[0]).toContain('--force');
    expect(info.join('\n')).toContain('?? out/build.js');
  });

  it('refused removal falls back to rm -rf + prune and is reported', async () => {
    mk('stuck');
    const fake = wtRunner([pr(9, 'MERGED', 'ai-sdlc/stuck', 't')], undefined, (f) =>
      f.on(/^git worktree remove/, fakeRunnerFail('fatal: cannot remove', 128)),
    );
    const warns: string[] = [];
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: fake.toRunner(),
      logger: { info: () => undefined, warn: (m) => warns.push(m) },
    });
    expect(result.swept).toHaveLength(1);
    expect(existsSync(join(tmp, '.worktrees', 'stuck'))).toBe(false);
    expect(fake.calls.some((c) => c.args.join(' ') === 'worktree prune')).toBe(true);
    expect(warns.join('\n')).toContain('fell back to rm -rf');
  });

  it('a removal that fails both ways is reported and not counted as swept', async () => {
    mkdirSync(join(tmp, '.git'));
    mk('doomed');
    const fake = wtRunner([pr(9, 'CLOSED', 'ai-sdlc/doomed')], undefined, (f) =>
      f.on(/^git worktree remove/, fakeRunnerFail('fatal', 128)).on(/^git worktree prune/, () => {
        mk('doomed'); // the directory reappears after rm -rf
        return ok();
      }),
    );
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: fake.toRunner(),
      logger: { info: () => undefined, warn: () => undefined },
    });
    expect(result.swept).toEqual([]);
    expect(result.failed).toHaveLength(1);
    const rec = JSON.parse(readFileSync(join(tmp, SWEEP_STATUS_FILE), 'utf8'));
    expect(rec).toMatchObject({ count: 1, eligible: 1, failed: 1, keptUnsaved: [] });
  });

  it('dry run classifies without removing or writing a status file', async () => {
    mk('dry');
    const fake = wtRunner([pr(9, 'MERGED', 'ai-sdlc/dry', 't')]);
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: fake.toRunner(),
      dryRun: true,
    });
    expect(result.swept).toHaveLength(1);
    expect(fake.calls.some((c) => c.args.join(' ').startsWith('worktree remove'))).toBe(false);
    expect(existsSync(join(tmp, SWEEP_STATUS_FILE))).toBe(false);
  });
});

describe('sweepDue', () => {
  it('is always true for every tick, else the first of every N', () => {
    expect(sweepDue(tmp, 1)).toBe(true);
    expect(sweepDue(tmp, 2)).toBe(true); // no .git: cannot count, sweeps every tick
    mkdirSync(join(tmp, '.git'));
    expect([1, 2, 3, 4].map(() => sweepDue(tmp, 2))).toEqual([true, false, true, false]);
  });
});

describe('Step 0 — per-branch lookup and landed cache (AISDLC-958, AISDLC-1108)', () => {
  it('one gh pr list call per uninflight worktree branch, none for known-open branches', async () => {
    for (let i = 0; i < 6; i++) mk(`wt-${i}`);
    const ghCalls: string[][] = [];
    const fake = wtRunner([], ghCalls);
    await sweepMergedWorktrees({
      workDir: tmp,
      runner: fake.toRunner(),
      knownOpenBranches: new Set(['ai-sdlc/wt-0', 'ai-sdlc/wt-1']),
    });
    expect(ghCalls).toHaveLength(4);
  });

  it('a landed branch whose removal failed is served from the cache on the next run', async () => {
    mk('c1');
    const ghCalls: string[][] = [];
    const prs = [pr(1, 'CLOSED', 'ai-sdlc/c1')];
    const stuck = () =>
      wtRunner(prs, ghCalls, (f) =>
        f.on(/^git worktree remove/, fakeRunnerFail('busy', 1)).on(/^git worktree prune/, () => {
          mk('c1');
          return ok();
        }),
      );
    const quiet = { info: () => undefined, warn: () => undefined };
    await sweepMergedWorktrees({ workDir: tmp, runner: stuck().toRunner(), logger: quiet });
    expect(ghCalls).toHaveLength(1);
    expect(Object.keys(JSON.parse(readFileSync(cachePath(), 'utf8')))).toEqual(['ai-sdlc/c1']);
    await sweepMergedWorktrees({ workDir: tmp, runner: stuck().toRunner(), logger: quiet });
    expect(ghCalls).toHaveLength(1);
  });

  it('removed worktrees leave no cache entry; OPEN branches are never cached', async () => {
    mk('m');
    mk('o');
    await sweepMergedWorktrees({
      workDir: tmp,
      runner: wtRunner([pr(1, 'MERGED', 'ai-sdlc/m', 't'), pr(2, 'OPEN', 'ai-sdlc/o')]).toRunner(),
    });
    expect(existsSync(cachePath())).toBe(false);
  });

  it('a branch whose HEAD moved is re-queried despite a cache entry', async () => {
    mk('r');
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      cachePath(),
      JSON.stringify({ 'ai-sdlc/r': { state: 'CLOSED', mergedAt: null, headSha: 'old-sha' } }),
    );
    const ghCalls: string[][] = [];
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: wtRunner([pr(2, 'OPEN', 'ai-sdlc/r')], ghCalls).toRunner(),
    });
    expect(ghCalls).toHaveLength(1);
    expect(result.swept).toEqual([]);
    expect(JSON.parse(readFileSync(cachePath(), 'utf8'))).toEqual({});
  });

  it('a corrupt cache file is ignored', async () => {
    mk('c');
    mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
    writeFileSync(cachePath(), '{not json');
    const ghCalls: string[][] = [];
    await sweepMergedWorktrees({
      workDir: tmp,
      runner: wtRunner([pr(1, 'CLOSED', 'ai-sdlc/c')], ghCalls).toRunner(),
    });
    expect(ghCalls).toHaveLength(1);
  });
});

describe('Step 0 — only registered worktrees are swept (AISDLC-1412)', () => {
  const env = makeGitEnv();
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, stdio: 'pipe' }).toString();
  const initRepo = (dir: string, branch = 'main') => {
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', branch);
    writeFileSync(join(dir, 'README.md'), '# r\n');
    git(dir, 'add', 'README.md');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  };
  /** Real git with the fixture env; every PR lookup reports MERGED. */
  const realRunner = (
    ghCalls: string[][],
    gitOverride?: (args: string[]) => ExecResult | undefined,
  ): Runner => {
    return async (command, args, opts = {}) => {
      if (command === 'gh') {
        ghCalls.push(args);
        if (args[0] === 'pr') {
          const head = args[args.indexOf('--head') + 1];
          return ok(JSON.stringify([pr(1, 'MERGED', head ?? '', '2026-11-01T00:00:00Z')]));
        }
        return ok('[]');
      }
      const r = gitOverride?.(args);
      return r ?? defaultRunner(command, args, { ...opts, env: { ...env, ...opts.env } });
    };
  };
  const quiet = { info: () => undefined, warn: () => undefined };
  const oldDir = (p: string) => {
    const t = new Date(Date.now() - 100 * 3_600_000);
    utimesSync(p, t, t);
  };

  it('leaves a symlink, a plain folder and an unregistered clone; removes a merged worktree', async () => {
    initRepo(tmp);
    const wts = join(tmp, '.worktrees');
    mkdirSync(wts);
    // Registered worktree with a merged PR.
    git(tmp, 'worktree', 'add', '-q', '-b', 'ai-sdlc/merged', join(wts, 'merged'));
    // Symlink to a sibling checkout.
    const sibling = join(tmp, '..', `${tmp.split('/').pop()}-sibling`);
    initRepo(sibling, 'feature-x');
    symlinkSync(sibling, join(wts, 'linked'));
    // Plain folder, not a repository.
    mkdirSync(join(wts, 'plain'));
    writeFileSync(join(wts, 'plain', 'notes.txt'), 'keep me');
    oldDir(join(wts, 'plain'));
    // Separate clone with uncommitted work.
    initRepo(join(wts, 'clone'), 'other');
    writeFileSync(join(wts, 'clone', 'wip.txt'), 'uncommitted');
    oldDir(join(wts, 'clone'));

    const ghCalls: string[][] = [];
    try {
      const result = await sweepMergedWorktrees({
        workDir: tmp,
        runner: realRunner(ghCalls),
        logger: quiet,
      });
      expect(result.swept.map((s) => s.taskId)).toEqual(['merged']);
      expect(existsSync(join(wts, 'merged'))).toBe(false);
      expect(lstatSync(join(wts, 'linked')).isSymbolicLink()).toBe(true);
      expect(readFileSync(join(sibling, 'README.md'), 'utf8')).toBe('# r\n');
      expect(readFileSync(join(wts, 'plain', 'notes.txt'), 'utf8')).toBe('keep me');
      expect(readFileSync(join(wts, 'clone', 'wip.txt'), 'utf8')).toBe('uncommitted');
      // Only the registered worktree's branch was looked up.
      const heads = ghCalls.filter((a) => a[0] === 'pr').map((a) => a[a.indexOf('--head') + 1]);
      expect(heads).toEqual(['ai-sdlc/merged']);
      const rec = JSON.parse(readFileSync(join(tmp, SWEEP_STATUS_FILE), 'utf8'));
      expect(rec.count).toBe(0);
    } finally {
      cleanupTmpProject(sibling);
    }
  });

  it('the rm -rf fallback still clears a registered worktree git refuses to remove', async () => {
    initRepo(tmp);
    const wt = join(tmp, '.worktrees', 'stuck');
    git(tmp, 'worktree', 'add', '-q', '-b', 'ai-sdlc/stuck', wt);
    const refuse = (args: string[]) =>
      args[0] === 'worktree' && args[1] === 'remove'
        ? fakeRunnerFail('fatal: refused', 128)
        : undefined;
    const warns: string[] = [];
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: realRunner([], refuse),
      logger: { info: () => undefined, warn: (m) => warns.push(m) },
    });
    expect(result.swept.map((s) => s.taskId)).toEqual(['stuck']);
    expect(existsSync(wt)).toBe(false);
    expect(warns.join('\n')).toContain('fell back to rm -rf');
    expect(git(tmp, 'worktree', 'list', '--porcelain')).not.toContain('stuck');
  });

  it('removes nothing and warns when git worktree list fails', async () => {
    // tmp is not a git repository, so the list fails.
    mkdirSync(join(tmp, '.worktrees', 'plain'), { recursive: true });
    writeFileSync(join(tmp, '.worktrees', 'plain', 'f.txt'), 'x');
    oldDir(join(tmp, '.worktrees', 'plain'));
    const ghCalls: string[][] = [];
    const warns: string[] = [];
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      runner: realRunner(ghCalls, (args) =>
        args[0] === 'worktree' && args[1] === 'list'
          ? fakeRunnerFail('fatal: not a git repository', 128)
          : undefined,
      ),
      logger: { info: () => undefined, warn: (m) => warns.push(m) },
    });
    expect(result.swept).toEqual([]);
    expect(ghCalls).toEqual([]);
    expect(existsSync(join(tmp, '.worktrees', 'plain', 'f.txt'))).toBe(true);
    expect(warns.join('\n')).toContain('git worktree list --porcelain failed');
  });
});

describe('unsaved work is never swept (AISDLC-1519)', () => {
  const dirty = (f: FakeRunner) => f.on(/^git -C .+ status --porcelain/, ok(' M a.ts\n'));
  const unpushed = (f: FakeRunner) => f.on(/^git -C .+ rev-list --count/, ok('3\n'));
  const run = (prs: Pr[], pre: (f: FakeRunner) => void, boardDir = join(tmp, 'board')) => {
    const removes: string[][] = [];
    const fake = wtRunner(prs, undefined, (f) => {
      pre(f);
      f.on(/^git worktree remove/, (a) => {
        removes.push(a);
        return ok();
      });
    });
    const p = sweepMergedWorktrees({
      workDir: tmp,
      boardDir,
      runner: fake.toRunner(),
      logger: { info: () => undefined, warn: () => undefined },
    });
    return { p, removes };
  };

  const cases: Array<[string, Pr[], number]> = [
    ['remove-no-pr', [], 7],
    ['remove-closed', [pr(1, 'CLOSED', 'ai-sdlc/w')], 0],
    ['remove-stale', [pr(1, 'OPEN', 'ai-sdlc/w')], 0],
  ];
  for (const [name, prs, hours] of cases) {
    for (const [why, pre] of [
      ['uncommitted or untracked files', dirty],
      ['commits not on origin', unpushed],
    ] as const) {
      it(`${name} with ${why} is keep-unsaved and nothing is removed`, async () => {
        mkdirSync(join(tmp, '.git'));
        mk('w');
        age('w', hours);
        const { p, removes } = run(prs, (f) => {
          pre(f);
          if (name === 'remove-stale') {
            f.on(/^git -C .+ log -1/, ok(`${Math.floor(Date.now() / 1000) - 20 * 86400}\n`));
          }
        });
        const result = await p;
        expect(result.swept).toEqual([]);
        expect(result.keptUnsaved).toEqual(['w']);
        expect(removes).toEqual([]);
        const rec = JSON.parse(readFileSync(join(tmp, SWEEP_STATUS_FILE), 'utf8'));
        expect(rec.keptUnsaved).toEqual(['w']);
      });
    }
  }

  // AISDLC-1577: with no logger the sweep prints on stdout; a tick whose stdout is parsed as JSON saw this line first.
  it('without a logger the keep-unsaved line goes to console.info (the 2026-12-12 stdout noise)', async () => {
    mkdirSync(join(tmp, '.git'));
    mk('aisdlc-1542');
    age('aisdlc-1542', 7);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    try {
      const fake = wtRunner([], undefined, (f) => dirty(f));
      await sweepMergedWorktrees({
        workDir: tmp,
        boardDir: join(tmp, 'board'),
        runner: fake.toRunner(),
      });
      expect(info.mock.calls.map((c) => String(c[0])).join('\n')).toMatch(
        /^\[step-0-sweep\] ai-sdlc\/aisdlc-1542: keep-unsaved at .*aisdlc-1542; not removed$/m,
      );
    } finally {
      info.mockRestore();
    }
  });

  it('git failing to say counts as unsaved', async () => {
    mk('w');
    age('w', 7);
    const { p, removes } = run([], (f) =>
      f.on(/^git -C .+ rev-list --count/, fakeRunnerFail('x', 1)),
    );
    expect((await p).keptUnsaved).toEqual(['w']);
    expect(removes).toEqual([]);
  });

  it('remove-cap never evicts an unsaved worktree', async () => {
    for (const n of ['a', 'b']) mk(n);
    const fake = wtRunner(
      [pr(1, 'OPEN', 'ai-sdlc/a'), pr(2, 'OPEN', 'ai-sdlc/b')],
      undefined,
      (f) => dirty(f),
    );
    const result = await sweepMergedWorktrees({
      workDir: tmp,
      boardDir: join(tmp, 'board'),
      runner: fake.toRunner(),
      config: { ...WORKTREE_SWEEP_DEFAULTS, ceiling: 1 },
      logger: { info: () => undefined, warn: () => undefined },
    });
    expect(result.swept).toEqual([]);
    expect(result.keptUnsaved).toHaveLength(2);
  });

  it('a merged PR with a dirty tree is still removed and logged', async () => {
    mkdirSync(join(tmp, '.git'));
    mk('w');
    const { p, removes } = run([pr(1, 'MERGED', 'ai-sdlc/w', 't')], dirty);
    expect((await p).swept).toHaveLength(1);
    expect(removes).toHaveLength(1);
  });

  it('every removal attempt appends a log line that survives the next sweep', async () => {
    mkdirSync(join(tmp, '.git'));
    const board = join(tmp, 'board');
    mk('w');
    await run([pr(1, 'MERGED', 'ai-sdlc/w', 't')], () => undefined, board).p;
    mk('w2');
    age('w2', 0);
    await run([pr(2, 'CLOSED', 'ai-sdlc/w2')], () => undefined, board).p;
    const lines = readFileSync(join(board, SWEEP_LOG_FILE), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.taskId, l.disposition, l.unsaved, l.result])).toEqual([
      ['w', 'remove-merged', false, 'removed'],
      ['w2', 'remove-closed', false, 'removed'],
    ]);
    expect(lines[0]).toMatchObject({ branch: 'ai-sdlc/w' });
    expect(typeof lines[0].at).toBe('string');
    expect(lines[0].path).toContain('.worktrees');
  });
});

describe('kept worktrees for triage (AISDLC-1645)', () => {
  it('reports each kept worktree with PR state, landed flag and oldest age', async () => {
    mk('wt-closed');
    mk('wt-landed');
    age('wt-landed', 48);
    mkdirSync(join(tmp, 'backlog', 'completed'), { recursive: true });
    writeFileSync(join(tmp, 'backlog', 'completed', 'wt-landed - done.md'), '');
    mkdirSync(join(tmp, '.git'), { recursive: true });
    const fake = wtRunner([pr(1, 'CLOSED', 'ai-sdlc/wt-closed')], undefined, (f) =>
      f.on(/^git -C .+ status --porcelain/, ok('?? src/a.ts\n')),
    );
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });

    const byId = Object.fromEntries((result.kept ?? []).map((k) => [k.taskId, k]));
    expect(byId['wt-closed']).toMatchObject({ prState: 'CLOSED', closedOrLanded: true });
    expect(byId['wt-landed']).toMatchObject({ prState: null, closedOrLanded: true });
    expect(byId['wt-landed']!.ageMs).toBeGreaterThan(47 * 3_600_000);
    const record = JSON.parse(readFileSync(join(tmp, SWEEP_STATUS_FILE), 'utf8'));
    expect(record.oldestKeptAgeMs).toBeGreaterThan(47 * 3_600_000);
  });
});

describe('branch and sha from the worktree list (AISDLC-1738)', () => {
  const perWorktree = /^git -C .+ rev-parse/;

  /** Sweep one worktree `wt` whose list entry carries `extra` lines after `worktree`. */
  async function sweepListed(extra: string) {
    mk('wt');
    const fake = wtRunner([pr(1, 'MERGED', 'ai-sdlc/wt', 't')], undefined, (f) =>
      f.on(/^git worktree list --porcelain/, () =>
        ok(`worktree ${join(tmp, '.worktrees', 'wt')}\n${extra}\n`),
      ),
    );
    const result = await sweepMergedWorktrees({ workDir: tmp, runner: fake.toRunner() });
    const asked = fake.calls.filter((c) => perWorktree.test(`${c.command} ${c.args.join(' ')}`));
    return { swept: result.swept.map((s) => s.taskId), asked: asked.length };
  }

  it('asks git nothing per worktree when the list has both', async () => {
    expect(await sweepListed('HEAD abc\nbranch refs/heads/ai-sdlc/wt\n')).toEqual({
      swept: ['wt'],
      asked: 0,
    });
  });

  it('leaves a detached worktree alone', async () => {
    expect(await sweepListed('HEAD abc\ndetached\n')).toEqual({ swept: [], asked: 0 });
  });

  it('asks the worktree itself when git marks its entry prunable', async () => {
    expect(await sweepListed('HEAD abc\nbranch refs/heads/other\nprunable gone\n')).toEqual({
      swept: ['wt'],
      asked: 2,
    });
  });
});
