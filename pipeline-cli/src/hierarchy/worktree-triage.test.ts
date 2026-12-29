import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeGitEnv } from '../__test-helpers/git-env.js';
import { classifyResiduePath, parseStatusZ, realWork } from './worktree-residue.js';
import type { KeptWorktree } from '../types.js';
import {
  TRIAGE_RETRY_MS,
  dispatchTriageIfDue,
  gitignoreFixTask,
  launchTriageDetached,
  routedWorktrees,
  runWorktreeTriage,
  triageDir,
} from './worktree-triage.js';

let root: string;
let repo: string;
let board: string;
let archives: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: makeGitEnv(), encoding: 'utf8' });

const put = (dir: string, rel: string, body = 'x') => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), body);
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'wt-triage-')));
  const origin = join(root, 'origin.git');
  repo = join(root, 'repo');
  board = join(root, 'board');
  archives = join(root, 'archives');
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'clone', origin, repo);
  put(repo, '.gitignore', '.worktrees/\n.ai-sdlc/verdicts/\n');
  put(repo, 'src/a.ts');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');
  git(repo, 'push', 'origin', 'HEAD:main');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const addWorktree = (id: string): string => {
  const wt = join(repo, '.worktrees', id);
  git(repo, 'worktree', 'add', '-b', `ai-sdlc/${id}`, wt, 'main');
  return wt;
};

const keptOf = (id: string, over: Partial<KeptWorktree> = {}): KeptWorktree => ({
  taskId: id,
  path: join(repo, '.worktrees', id),
  branch: `ai-sdlc/${id}`,
  prState: 'CLOSED',
  closedOrLanded: true,
  ageMs: 3 * 86_400_000,
  ...over,
});

const dispatch = (kept: KeptWorktree[], launched: string[], now = 1_000_000) =>
  dispatchTriageIfDue({
    boardDir: board,
    repoRoot: repo,
    kept,
    now: () => now,
    launch: (b) => {
      launched.push(b);
      return true;
    },
  });

const run = (lines: string[] = [], filed: string[][] = []) =>
  runWorktreeTriage({
    boardDir: board,
    repoRoot: repo,
    archiveRoot: archives,
    notifyPlanner: (t) => void lines.push(t),
    fileFix: (p) => void filed.push(p),
  });

const branchExists = (id: string) => git(repo, 'branch', '--list', `ai-sdlc/${id}`).trim() !== '';

describe('residue classification', () => {
  it.each([
    ['.ai-sdlc/reviews/x.jsonl', 'runtime'],
    ['.ai-sdlc/verdicts/x.json', 'runtime'],
    ['.ai-sdlc/artifacts/a/b', 'runtime'],
    ['.ai-sdlc/transcripts/t.jsonl', 'runtime'],
    ['.active-task', 'runtime'],
    ['.ai-sdlc/context-index.db.tmp-4242', 'runtime'],
    ['app/node_modules', 'dependency'],
    ['node_modules/pkg/index.js', 'dependency'],
    ['pkg/dist/index.js', 'build'],
    ['pkg/dist/index.d.ts', 'build'],
    ['a/__pycache__/m.pyc', 'build'],
    ['tsconfig.tsbuildinfo', 'build'],
    ['.DS_Store', 'build'],
    ['x/m.pyc', 'build'],
    ['src/build/plan.js', 'work'],
    ['build/release.sh', 'work'],
    ['src/new.ts', 'work'],
    ['migrations/001.sql', 'work'],
    ['backlog/tasks/t.md', 'work'],
    ['nested-repo/', 'work'],
    ['.ai-sdlc/knowledge-protected/c.md', 'work'],
  ])('%s is %s', (path, kind) => {
    expect(classifyResiduePath(path).kind).toBe(kind);
  });

  it('never proposes ignoring the committed ledgers (AISDLC-967)', () => {
    expect(classifyResiduePath('.ai-sdlc/reviews/x.jsonl').pattern).toBeUndefined();
  });

  it('treats every tracked change as work and skips a rename source', () => {
    const entries = parseStatusZ('R  new\0old\0 M .ai-sdlc/reviews/a\0?? dist/a.js\0');
    expect(entries.map((e) => e.path)).toEqual(['new', '.ai-sdlc/reviews/a', 'dist/a.js']);
    expect(realWork(entries)).toEqual(['new', '.ai-sdlc/reviews/a']);
  });
});

describe('dispatchTriageIfDue', () => {
  const open = (id: string) => keptOf(id, { prState: 'OPEN', closedOrLanded: false });

  it('dispatches one run when the count reaches the threshold, not one per sweep', () => {
    const launched: string[] = [];
    expect(dispatch([open('a'), open('b')], launched)).toBe(false);
    expect(dispatch([open('a'), open('b'), open('c')], launched)).toBe(true);
    expect(dispatch([open('a'), open('b'), open('c')], launched)).toBe(false);
    expect(launched).toHaveLength(1);
    // A run that left no outcome is retried after the cooldown.
    expect(dispatch([open('a'), open('b'), open('c')], launched, 1_000_000 + TRIAGE_RETRY_MS)).toBe(
      true,
    );
  });

  it('dispatches for a closed or landed worktree still there one sweep later', () => {
    const launched: string[] = [];
    expect(dispatch([keptOf('a')], launched)).toBe(false);
    expect(dispatch([keptOf('a')], launched)).toBe(true);
    expect(launched).toEqual([board]);
  });

  it('does not stamp entries when the launch fails, and waits for a live run', () => {
    const three = [open('a'), open('b'), open('c')];
    const args = { boardDir: board, repoRoot: repo, kept: three };
    expect(dispatchTriageIfDue({ ...args, launch: () => false })).toBe(false);
    mkdirSync(triageDir(board), { recursive: true });
    writeFileSync(join(triageDir(board), 'running.lock'), String(process.pid));
    expect(dispatchTriageIfDue({ ...args, launch: () => true })).toBe(false);
    rmSync(join(triageDir(board), 'running.lock'));
    expect(dispatchTriageIfDue({ ...args, launch: () => true })).toBe(true);
  });

  it('does nothing with nothing kept and nothing tracked', () => {
    expect(dispatch([], [])).toBe(false);
    expect(existsSync(triageDir(board))).toBe(false);
  });
});

describe('runWorktreeTriage', () => {
  const trigger = (ids: string[]) => {
    const kept = ids.map((id) => keptOf(id));
    dispatch(kept, []);
    dispatch(kept, []);
  };

  it('archives and removes residue-only worktrees, keeps the branch, files one gap fix', async () => {
    const deps = join(root, 'shared-modules');
    mkdirSync(deps);
    for (const id of ['r1', 'r2']) {
      const wt = addWorktree(id);
      put(wt, '.ai-sdlc/reviews/r.jsonl', 'ledger');
      put(wt, '.ai-sdlc/artifacts/e.json');
      put(wt, '.ai-sdlc/transcripts/t.jsonl');
      put(wt, 'pkg/dist/index.js');
      put(wt, 'node_modules/dep/index.js');
      mkdirSync(join(wt, 'app'));
      symlinkSync(deps, join(wt, 'app', 'node_modules'));
    }
    trigger(['r1', 'r2']);
    const lines: string[] = [];
    const filed: string[][] = [];
    const report = await run(lines, filed);

    expect(report?.removed).toEqual(['r1', 'r2']);
    expect(lines).toEqual([]);
    for (const id of ['r1', 'r2']) {
      expect(existsSync(join(repo, '.worktrees', id))).toBe(false);
      expect(branchExists(id)).toBe(true);
    }
    const tar = join(archives, basename(repo), 'r1.tar.gz');
    const listing = execFileSync('tar', ['-tzf', tar], { encoding: 'utf8' });
    expect(listing).toContain('.ai-sdlc/reviews/r.jsonl');
    expect(listing).toContain('pkg/dist/index.js');
    expect(listing).toContain('app/node_modules');
    expect(listing).not.toContain('dep/index.js');
    expect(readFileSync(`${tar}.files.txt`, 'utf8')).toContain('node_modules/dep/index.js');
    expect(existsSync(deps)).toBe(true);

    // One filing for both worktrees; the committed ledger is not among the patterns.
    expect(filed).toEqual([
      ['.ai-sdlc/artifacts/', '.ai-sdlc/transcripts/', 'dist/', 'node_modules'],
    ]);
    const wt3 = addWorktree('r3');
    put(wt3, 'pkg/dist/index.js');
    trigger(['r3']);
    await run([], filed);
    expect(filed).toHaveLength(1);
  });

  it('never removes real work and tells the planner once', async () => {
    const dirty = addWorktree('w1');
    put(dirty, 'src/new.ts');
    const committed = addWorktree('w2');
    put(committed, 'src/b.ts');
    git(committed, 'add', '.');
    git(committed, 'commit', '-m', 'local only');
    trigger(['w1', 'w2']);
    const lines: string[] = [];
    expect((await run(lines))?.routed).toEqual(['w1', 'w2']);
    expect(lines[0]).toMatch(/branch ai-sdlc\/w1, PR CLOSED, age 3d\); files: src\/new\.ts/);
    expect(lines[1]).toContain('1 commit(s) not on origin');
    expect(existsSync(dirty) && existsSync(committed)).toBe(true);
    expect(routedWorktrees(board)).toEqual(['w1', 'w2']);

    const again: string[] = [];
    trigger(['w1', 'w2']);
    await run(again);
    expect(again).toEqual([]);
    const launched: string[] = [];
    expect(dispatch([keptOf('w1'), keptOf('w2')], launched, 10 * TRIAGE_RETRY_MS)).toBe(false);
    // Once the worktree is gone, its route record goes.
    git(repo, 'worktree', 'remove', '--force', dirty);
    dispatch([], []);
    expect(routedWorktrees(board)).toEqual(['w2']);
    // A new branch in a kept worktree is new work.
    dispatch([keptOf('w2', { branch: 'ai-sdlc/other' })], []);
    expect(routedWorktrees(board)).toEqual([]);
  });

  it('does not tell the planner again after a sweep that left a routed worktree out', async () => {
    put(addWorktree('w1'), 'src/new.ts');
    trigger(['w1']);
    const lines: string[] = [];
    await run(lines);
    // A gh or git failure: the worktree is on disk but not in `kept`.
    dispatch([], []);
    expect(routedWorktrees(board)).toEqual(['w1']);
    const launched: string[] = [];
    trigger(['w1']);
    expect(dispatch([keptOf('w1')], launched, 10 * TRIAGE_RETRY_MS)).toBe(false);
    await run(lines);
    expect(lines).toHaveLength(1);
  });

  it('retries an unfiled gitignore fix after the worktrees are gone', async () => {
    put(addWorktree('r1'), 'pkg/dist/a.js');
    trigger(['r1']);
    const failing = () =>
      runWorktreeTriage({
        boardDir: board,
        repoRoot: repo,
        archiveRoot: archives,
        now: () => 1_000_000,
        notifyPlanner: () => {},
        fileFix: () => {
          throw new Error('offline');
        },
      });
    expect(await failing()).toMatchObject({ removed: ['r1'], filedPatterns: [] });

    const launched: string[] = [];
    expect(dispatch([], launched, 1_000_000 + 1)).toBe(false);
    expect(dispatch([], launched, 1_000_000 + TRIAGE_RETRY_MS)).toBe(true);
    const filed: string[][] = [];
    expect((await run([], filed))?.filedPatterns).toEqual(['dist/']);
    expect(filed).toEqual([['dist/']]);
    expect(dispatch([], launched, 10 * TRIAGE_RETRY_MS)).toBe(false);
    expect(launched).toHaveLength(1);
  });

  it('retries the planner line, skips a claimed worktree and honours the lock', async () => {
    put(addWorktree('w1'), 'src/new.ts');
    put(addWorktree('r1'), '.DS_Store');
    put(repo, '.worktrees/r1/.active-task', 'r1');
    trigger(['w1', 'r1']);
    const report = await runWorktreeTriage({
      boardDir: board,
      repoRoot: repo,
      archiveRoot: archives,
      notifyPlanner: () => {
        throw new Error('no planner');
      },
      fileFix: () => {},
    });
    expect(report?.skipped).toEqual(['w1', 'r1']);
    expect(existsSync(join(triageDir(board), 'routed', 'w1.json'))).toBe(false);

    writeFileSync(join(triageDir(board), 'running.lock'), String(process.pid));
    expect(await run()).toBeNull();
  });

  it('keeps the worktree when the archive fails and survives a failed filing', async () => {
    put(addWorktree('r1'), 'pkg/dist/a.js');
    trigger(['r1']);
    writeFileSync(archives, 'a file where the archive directory should be');
    expect((await run())?.skipped).toEqual(['r1']);
    expect(existsSync(join(repo, '.worktrees', 'r1'))).toBe(true);

    rmSync(archives);
    const report = await runWorktreeTriage({
      boardDir: board,
      repoRoot: repo,
      archiveRoot: archives,
      notifyPlanner: () => {},
      fileFix: () => {
        throw new Error('offline');
      },
    });
    expect(report).toMatchObject({ removed: ['r1'], filedPatterns: [] });
  });

  it.each([
    [['dist/']],
    [['node_modules']],
    [['.ai-sdlc/transcripts/']],
    [['.ai-sdlc/artifacts/', '.DS_Store', 'node_modules']],
  ])('writes a fix task the real DoR check accepts: %j', (patterns) => {
    const task = gitignoreFixTask(patterns);
    const file = join(repo, 'backlog', 'tasks', task.fileName);
    put(repo, `backlog/tasks/${task.fileName}`, task.markdown);
    const bin = fileURLToPath(new URL('../../bin/cli-dor-check.mjs', import.meta.url));
    // Throws on a non-zero exit, which is what makes cli-file refuse the task.
    execFileSync(process.execPath, [bin, '--task', file], {
      cwd: repo,
      env: makeGitEnv(),
      stdio: 'pipe',
    });
  });

  it('writes a fix task whose id follows the patterns', () => {
    const task = gitignoreFixTask(['dist/']);
    expect(task.id).toMatch(/^GITIGNORE-\d+$/);
    expect(task.id).toBe(gitignoreFixTask(['dist/']).id);
    expect(task.markdown).toContain('- [ ] #1 .gitignore contains: `dist/`');
  });
});

describe('launchTriageDetached', () => {
  it('starts the bin with its output in run.log, and reports an unopenable log', () => {
    expect(launchTriageDetached(board, repo)).toBe(false);
    mkdirSync(triageDir(board), { recursive: true });
    expect(launchTriageDetached(board, repo)).toBe(true);
    expect(existsSync(join(triageDir(board), 'run.log'))).toBe(true);
  });
});
