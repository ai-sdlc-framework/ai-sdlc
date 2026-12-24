/**
 * AISDLC-1717 — a `fixesPr` task from init through ship against a REAL git remote; only `gh`
 * and `cli-deps` are faked.
 */

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeGitEnv } from '../__test-helpers/git-env.js';
import { cleanupTmpProject, makeTmpProject, writeTaskFile } from '../__test-helpers/make-task.js';
import {
  DEV_RETURN,
  makeHarness,
  makeState,
  type Harness,
} from '../__test-helpers/next-step-fixtures.js';
import { claimNext, ensureBoardDirs, writeManifest } from '../dispatch/board.js';
import type { ExecOptions, Runner } from '../runtime/exec.js';
import { initTask, type InitSuccess } from './init.js';
import { approvedWithoutReviewers } from './review-finalize.js';
import { leasePreflightStep, preSignRebase, shipTask } from './ship.js';

const execFileP = promisify(execFile);
const BRANCH = 'feat/target';
const PR_URL = 'https://github.com/o/r/pull/42';
const calls: string[] = [];
let head: { headRefName: string; isCrossRepository: boolean } | null;
let prBody = '';

const runner: Runner = async (command, args, opts: ExecOptions = {}) => {
  calls.push(`${command} ${args.join(' ')}`);
  const ok = (stdout: string) => ({ stdout, stderr: '', code: 0 });
  if (command === 'gh') {
    if (args[1] === 'view' && args[4] === 'headRefName,isCrossRepository') {
      return head ? ok(JSON.stringify(head)) : { stdout: '', stderr: 'no such PR', code: 1 };
    }
    if (args[1] === 'view') return ok(JSON.stringify({ body: prBody, url: PR_URL }));
    if (args[1] === 'edit') prBody = args[4]!;
    return ok('[]');
  }
  if (command === 'node') return ok('');
  try {
    const { stdout, stderr } = await execFileP(command, args, {
      cwd: opts.cwd,
      env: { ...makeGitEnv(), ...opts.env },
    });
    return { stdout: String(stdout), stderr: String(stderr), code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? String(err), code: e.code ?? 1 };
  }
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, env: makeGitEnv(), encoding: 'utf8' }).trim();

let h: Harness;
let origin: string;
let targetHead: string;

const board = (): string => join(h.root, '.ai-sdlc', 'dispatch');

function commitFile(cwd: string, name: string, message: string): void {
  writeFileSync(join(cwd, name), `${name}\n`);
  git(cwd, 'add', name);
  git(cwd, 'commit', '-q', '-m', message);
}

/** Someone else adds a commit to the target branch on origin. */
function pushForeign(name: string): string {
  const other = makeTmpProject();
  try {
    git(other, 'clone', '-q', '-b', BRANCH, origin, 'c');
    const clone = join(other, 'c');
    commitFile(clone, name, `feat: ${name}`);
    git(clone, 'push', '-q', 'origin', BRANCH);
    return git(clone, 'rev-parse', 'HEAD');
  } finally {
    cleanupTmpProject(other);
  }
}

function claim(taskId: string): void {
  ensureBoardDirs(board());
  writeManifest(board(), {
    schemaVersion: 'v1',
    taskId,
    branch: BRANCH,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: targetHead,
    workerKind: 'any',
    dispatchedAt: '2026-10-09T00:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: [] },
    fixesPr: 42,
    prHeadRef: BRANCH,
  });
  const res = claimNext(board(), 'in-session-agent', () => new Date(), { onlyTaskId: taskId });
  if (!res.claimed) throw new Error(JSON.stringify(res));
}

/** The developer pass (one commit) then ship. */
async function deliver(taskId: string, init: InitSuccess, file: string) {
  commitFile(init.worktreePath, file, `fix: ${file}`);
  const state = makeState(h.root, {
    taskId,
    taskIdLower: taskId.toLowerCase(),
    branch: init.branch,
    worktreePath: init.worktreePath,
    task: init.task,
    developer: DEV_RETURN,
    verdict: approvedWithoutReviewers(''),
    fixesPr: init.fixesPr,
  });
  // The order a real run takes. Main has advanced past the target branch in this fixture.
  expect(leasePreflightStep(h.ctx, state).status).toBe('skipped');
  expect((await preSignRebase(h.ctx, state)).kind).toBe('skipped');
  return shipTask(h.ctx, state);
}

beforeEach(() => {
  calls.length = 0;
  prBody = 'original';
  head = { headRefName: BRANCH, isCrossRepository: false };
  h = makeHarness({ runner });
  origin = makeTmpProject();
  git(origin, 'init', '--bare', '-b', 'main', '-q');
  writeFileSync(
    join(h.root, '.gitignore'),
    '.worktrees/\n.active-task\n.ai-sdlc/artifacts/\n.ai-sdlc/dispatch/\n',
  );
  git(h.root, 'init', '-b', 'main', '-q');
  git(h.root, 'add', '-A');
  git(h.root, 'commit', '-q', '-m', 'init');
  git(h.root, 'remote', 'add', 'origin', origin);
  git(h.root, 'push', '-q', 'origin', 'main');
  git(h.root, 'checkout', '-q', '-b', BRANCH);
  commitFile(h.root, 'feature.txt', 'feat: target');
  git(h.root, 'push', '-q', 'origin', BRANCH);
  targetHead = git(h.root, 'rev-parse', 'HEAD');
  git(h.root, 'checkout', '-q', 'main');
  git(h.root, 'branch', '-q', '-D', BRANCH);
  // Filed after the target branch was cut, so the branch does not hold them.
  writeTaskFile(h.root, { id: 'AISDLC-900', title: 'Demo task' });
  writeTaskFile(h.root, { id: 'AISDLC-901', title: 'Second task' });
  git(h.root, 'add', '-A');
  git(h.root, 'commit', '-q', '-m', 'file tasks');
  git(h.root, 'push', '-q', 'origin', 'main');
});
afterEach(() => {
  h.cleanup();
  cleanupTmpProject(origin);
});

describe('a fixesPr task (AISDLC-1717)', () => {
  it('starts at the target head, pushes there, creates no PR and leaves the draft alone', async () => {
    claim('AISDLC-900');
    const init = await initTask(h.ctx, 'AISDLC-900');
    expect(init).toMatchObject({ ok: true, branch: BRANCH, fixesPr: 42 });
    if (!init.ok) return;
    expect(init.resumed).toBeUndefined();
    expect(git(init.worktreePath, 'rev-parse', 'HEAD')).toBe(targetHead);
    expect(readFileSync(init.promptFile, 'utf8')).toContain('do NOT open a pull request');

    const done = await deliver('AISDLC-900', init, 'fix.txt');
    expect(done).toMatchObject({ action: 'done', prUrl: PR_URL });
    const tree = git(origin, 'ls-tree', '-r', '--name-only', BRANCH);
    expect(tree).toContain('fix.txt');
    expect(tree).toContain('feature.txt');
    expect(tree).toContain('backlog/completed/');
    expect(tree).not.toContain('backlog/tasks/aisdlc-900');
    expect(prBody).toContain('Fixed by AISDLC-900');
    expect(calls.some((c) => /^gh pr (create|ready)/.test(c))).toBe(false);
  });

  it('keeps a commit pushed to the target between init and ship', async () => {
    claim('AISDLC-900');
    const init = await initTask(h.ctx, 'AISDLC-900');
    if (!init.ok) throw new Error(init.reason);
    const foreign = pushForeign('theirs.txt');
    // A fetch elsewhere in the repo moves the shared remote-tracking ref before ship.
    git(h.root, 'fetch', '-q', 'origin');

    const res = await deliver('AISDLC-900', init, 'fix.txt');
    expect(res).toMatchObject({ action: 'stop', cause: 'fix-target-moved' });
    expect((res as { reason: string }).reason).not.toContain('delete');
    expect(git(origin, 'rev-parse', BRANCH)).toBe(foreign);
    expect(calls.some((c) => c.includes('--force'))).toBe(false);
  });

  it('fast-forwards a retained own worktree that is behind the target', async () => {
    claim('AISDLC-900');
    expect((await initTask(h.ctx, 'AISDLC-900')).ok).toBe(true);
    const foreign = pushForeign('theirs.txt');
    const again = await initTask(h.ctx, 'AISDLC-900');
    if (!again.ok) throw new Error(again.reason);
    expect(git(again.worktreePath, 'rev-parse', 'HEAD')).toBe(foreign);
  });

  it('refuses a retained own worktree that has diverged from the target', async () => {
    claim('AISDLC-900');
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error(first.reason);
    commitFile(first.worktreePath, 'mine.txt', 'fix: mine');
    pushForeign('theirs.txt');
    const again = await initTask(h.ctx, 'AISDLC-900');
    expect(again).toMatchObject({ ok: false, reason: expect.stringContaining('diverged') });
  });

  it('lets the next task on the same PR start while the first worktree is retained', async () => {
    claim('AISDLC-900');
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error(first.reason);
    await deliver('AISDLC-900', first, 'one.txt');

    claim('AISDLC-901');
    const second = await initTask(h.ctx, 'AISDLC-901');
    if (!second.ok) throw new Error(second.reason);
    expect(git(second.worktreePath, 'rev-parse', 'HEAD')).toBe(git(origin, 'rev-parse', BRANCH));
    expect(existsSync(join(first.worktreePath, 'one.txt'))).toBe(true);
    expect(git(first.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');
  });

  it('refuses while another worktree on the branch is still in use', async () => {
    claim('AISDLC-900');
    const first = await initTask(h.ctx, 'AISDLC-900');
    expect(first.ok).toBe(true);
    claim('AISDLC-901');
    const second = await initTask(h.ctx, 'AISDLC-901');
    expect(second).toMatchObject({ ok: false, reason: expect.stringContaining('still in use') });
  });

  it('refuses a local branch holding commits that origin lacks', async () => {
    git(h.root, 'branch', BRANCH, 'main');
    claim('AISDLC-900');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toMatchObject({ ok: false, reason: expect.stringContaining('local commits') });
  });

  it.each([
    ['a fork head', { headRefName: BRANCH, isCrossRepository: true }, 'fork'],
    ['a protected head', { headRefName: 'main', isCrossRepository: false }, 'protected'],
    ['an unreadable PR', null, 'could not resolve'],
    ['a head gone from origin', { headRefName: 'gone', isCrossRepository: false }, 'fetched'],
  ])('refuses %s by name, with no other branch', async (_name, answer, reason) => {
    head = answer;
    claim('AISDLC-900');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toMatchObject({ ok: false, reason: expect.stringContaining(reason) });
    expect(calls.some((c) => c.includes('worktree add'))).toBe(false);
  });
});
