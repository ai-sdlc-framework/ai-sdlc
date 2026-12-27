/**
 * initTask against a REAL git repo (bare origin + clone), with only `gh` and
 * `cli-deps` stubbed: proves Steps 0-5 compose into a worktree with the
 * sentinel, the In Progress flip and a developer prompt on disk.
 */

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDeveloperPrompt } from '../steps/05-build-dev-prompt.js';
import { makeGitEnv } from '../__test-helpers/git-env.js';
import { cleanupTmpProject, makeTmpProject, writeTaskFile } from '../__test-helpers/make-task.js';
import {
  DEV_RETURN,
  makeHarness,
  makeState,
  type Harness,
} from '../__test-helpers/next-step-fixtures.js';
import type { ExecOptions, Runner } from '../runtime/exec.js';
vi.mock('../steps/05-build-dev-prompt.js', async (orig) => {
  const m = await orig<typeof import('../steps/05-build-dev-prompt.js')>();
  return { ...m, buildDeveloperPrompt: vi.fn(m.buildDeveloperPrompt) };
});
import { initTask, statusOf, writeRunFile } from './init.js';
import { preSignRebase, shipTask } from './ship.js';
import { approvedWithoutReviewers } from './review-finalize.js';
import { decideResumeReview } from './resume-decision.js';
import { claimNext, ensureBoardDirs, writeManifest } from '../dispatch/board.js';
import { completeTask } from '../dispatch/complete.js';
import { reenter } from '../hierarchy/reenter.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { makeTask } from '../__test-helpers/next-step-fixtures.js';

const execFileP = promisify(execFile);
const calls: string[] = [];
let depsExit = 0;
let stateScriptExit = 0;
let ghApiOut: string | undefined;

/** Real git, hermetic env; `gh` and the cli-deps / state-script calls are stubbed. */
const runner: Runner = async (command, args, opts: ExecOptions = {}) => {
  calls.push(`${command} ${args.join(' ')}`);
  if (command === 'gh' && args[0] === 'api') {
    return { stdout: ghApiOut ?? '', stderr: '', code: ghApiOut === undefined ? 1 : 0 };
  }
  if (command === 'gh') return { stdout: '[]', stderr: '', code: 0 };
  if (command === 'node' && args[0]?.endsWith('cli-deps.mjs')) {
    return { stdout: '', stderr: depsExit ? 'blocked by AISDLC-1' : '', code: depsExit };
  }
  if (command === 'bash' && args[0]?.endsWith('check-orchestrator-state.sh')) {
    return { stdout: '', stderr: stateScriptExit ? 'parent dirty' : '', code: stateScriptExit };
  }
  try {
    const { stdout, stderr } = await execFileP(command, args, {
      cwd: opts.cwd,
      env: { ...makeGitEnv(), ...opts.env },
      maxBuffer: 8 * 1024 * 1024,
    });
    return { stdout: String(stdout), stderr: String(stderr), code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? String(err),
      code: typeof e.code === 'number' ? e.code : 1,
    };
  }
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, env: makeGitEnv(), encoding: 'utf8' });

let h: Harness;
let origin: string;

beforeEach(() => {
  calls.length = 0;
  depsExit = 0;
  stateScriptExit = 0;
  ghApiOut = undefined;
  h = makeHarness({ runner });
  origin = makeTmpProject();
  git(origin, 'init', '--bare', '-b', 'main', '-q');
  writeTaskFile(h.root, { id: 'AISDLC-900', title: 'Demo task' });
  writeFileSync(
    join(h.root, '.gitignore'),
    '.worktrees/\n.ai-sdlc/artifacts/\n.ai-sdlc/dispatch/\n',
  );
  git(h.root, 'init', '-b', 'main', '-q');
  git(h.root, 'add', '-A');
  git(h.root, 'commit', '-q', '-m', 'init');
  git(h.root, 'remote', 'add', 'origin', origin);
  git(h.root, 'push', '-q', 'origin', 'main');
});
afterEach(() => {
  h.cleanup();
  cleanupTmpProject(origin);
});

describe('initTask', () => {
  it('creates the worktree, flips the task, writes the sentinel and the developer prompt', async () => {
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.branch).toBe('ai-sdlc/aisdlc-900-demo-task');
    expect(res.worktreePath).toBe(join(h.root, '.worktrees', 'aisdlc-900'));
    expect(res.fromStatus).toBe('To Do');
    expect(readFileSync(join(res.worktreePath, '.active-task'), 'utf8').trim()).toBe('AISDLC-900');
    expect(git(res.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(res.branch);
    const taskFile = join(res.worktreePath, 'backlog', 'tasks', 'aisdlc-900 - demo-task.md');
    expect(readFileSync(taskFile, 'utf8')).toContain('status: In Progress');
    const prompt = readFileSync(res.promptFile, 'utf8');
    expect(prompt).toContain('AISDLC-900');
    expect(prompt).toContain('Demo task');
    expect(prompt).toContain(res.worktreePath);
    expect(res.promptFile).toBe(join(h.ctx.filesDir, 'developer-prompt-1.md'));
  });

  it('runs the dependency preflight through cli-deps, before the worktree exists', async () => {
    await initTask(h.ctx, 'AISDLC-900');
    const preflight = calls.findIndex((c) => c.includes('cli-deps.mjs preflight AISDLC-900'));
    const add = calls.findIndex((c) => c.includes('worktree add'));
    expect(preflight).toBeGreaterThan(-1);
    expect(add).toBeGreaterThan(preflight);
  });

  it('refuses (and creates no worktree) when the dependency preflight fails', async () => {
    depsExit = 1;
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toEqual({
      ok: false,
      cause: 'dependency-blocked',
      reason: expect.stringContaining('dependency preflight failed'),
    });
    if (!res.ok) expect(res.reason).toContain('cli-deps.mjs frontier --format table');
    expect(existsSync(join(h.root, '.worktrees', 'aisdlc-900'))).toBe(false);
  });

  it('refuses when the orchestrator-state check refuses a dirty parent (Step 0)', async () => {
    stateScriptExit = 1;
    h.present.add(join(h.ctx.pluginScriptsDir, 'check-orchestrator-state.sh'));
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toEqual({
      ok: false,
      reason: expect.stringContaining('orchestrator-state check refused'),
    });
    expect(calls.some((c) => c.includes('worktree add'))).toBe(false);
  });

  it('starts with a non-backlog untracked file in the parent and keeps it (AISDLC-1710)', async () => {
    writeFileSync(join(h.root, 'stray.txt'), 'oops');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    expect(readFileSync(join(h.root, 'stray.txt'), 'utf8')).toBe('oops');
  });

  it('passes Step 0.5 with the dispatch board and harness dirs present (AISDLC-811)', async () => {
    writeFileSync(
      join(h.root, '.gitignore'),
      readFileSync(join(__dirname, '..', '..', '..', '.gitignore'), 'utf8'),
    );
    git(h.root, 'add', '.gitignore');
    git(h.root, 'commit', '-q', '-m', 'ignore runtime state');
    mkdirSync(join(h.root, '.ai-sdlc', 'dispatch', 'queue'), { recursive: true });
    writeFileSync(join(h.root, '.ai-sdlc', 'dispatch', 'queue', 'x.json'), '{}');
    mkdirSync(join(h.root, '.codex'), { recursive: true });
    writeFileSync(join(h.root, '.codex', 'config.toml'), '');
    writeFileSync(join(h.root, 'AGENTS.md'), 'x');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
  });

  describe('under a dispatch session (AISDLC-981)', () => {
    const session = () => ({ ...h.ctx, env: { AI_SDLC_HIERARCHY_SESSION: 'alpha' } });

    it('only asserts the parent: no recovery, sweep or sync runs', async () => {
      h.present.add(join(h.ctx.pluginScriptsDir, 'check-orchestrator-state.sh'));
      writeFileSync(join(h.root, 'stray.txt'), 'untouched');
      const res = await initTask(session(), 'AISDLC-900');
      expect(res.ok).toBe(true);
      expect(calls.some((c) => c.includes('check-orchestrator-state.sh'))).toBe(false);
      expect(calls.some((c) => c.startsWith('gh pr list'))).toBe(false);
      expect(existsSync(join(h.root, 'stray.txt'))).toBe(true);
    });

    it('refuses a dirty parent, names the file and carries the parent-dirty cause', async () => {
      writeFileSync(join(h.root, '.gitignore'), 'changed\n');
      const res = await initTask(session(), 'AISDLC-900');
      expect(res).toEqual({
        ok: false,
        reason: expect.stringContaining('.gitignore'),
        cause: 'parent-dirty',
      });
      expect(calls.some((c) => c.includes('worktree add'))).toBe(false);
    });

    it('refuses a parent that is not on main', async () => {
      git(h.root, 'checkout', '-q', '-b', 'side');
      const res = await initTask(session(), 'AISDLC-900');
      expect(res).toEqual({ ok: false, reason: expect.stringContaining('not main') });
    });

    it('refuses a parent ahead of origin/main', async () => {
      writeFileSync(join(h.root, 'extra.txt'), 'x');
      git(h.root, 'add', 'extra.txt');
      git(h.root, 'commit', '-q', '-m', 'local only');
      const res = await initTask(session(), 'AISDLC-900');
      expect(res).toEqual({ ok: false, reason: expect.stringContaining('origin/main') });
    });

    it('runs the repairs inline when AI_SDLC_PARENT_UPKEEP=inline', async () => {
      stateScriptExit = 1;
      h.present.add(join(h.ctx.pluginScriptsDir, 'check-orchestrator-state.sh'));
      const ctx = {
        ...h.ctx,
        env: { AI_SDLC_HIERARCHY_SESSION: 'alpha', AI_SDLC_PARENT_UPKEEP: 'inline' },
      };
      const res = await initTask(ctx, 'AISDLC-900');
      expect(res).toEqual({
        ok: false,
        reason: expect.stringContaining('orchestrator-state check refused'),
      });
    });
  });

  it('refuses an unknown task', async () => {
    const res = await initTask(h.ctx, 'AISDLC-404');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/no task file/i);
  });

  it('refuses a task that is already Done', async () => {
    writeTaskFile(h.root, { id: 'AISDLC-901', title: 'Shipped', status: 'Done' });
    // Committed: an untracked task file would be filed by parent upkeep, which calls real `gh`.
    git(h.root, 'add', '-A');
    git(h.root, 'commit', '-q', '-m', 'shipped');
    git(h.root, 'push', '-q', 'origin', 'main');
    const res = await initTask(h.ctx, 'AISDLC-901');
    expect(res).toMatchObject({ ok: false, reason: expect.stringMatching(/already shipped/) });
  });

  it('resumes an existing worktree and branch with commits (AISDLC-762.1)', async () => {
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error('init failed');
    writeFileSync(join(first.worktreePath, 'work.txt'), 'x');
    git(first.worktreePath, 'add', 'work.txt');
    git(first.worktreePath, 'commit', '-q', '-m', 'work');
    const head = git(first.worktreePath, 'rev-parse', 'HEAD');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    expect(git(first.worktreePath, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('reuses a zero-commit branch with no worktree (AISDLC-762.1)', async () => {
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error('init failed');
    git(h.root, 'worktree', 'remove', '--force', first.worktreePath);
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    expect(existsSync(join(first.worktreePath, '.git'))).toBe(true);
  });

  it('re-adds a worktree from a branch that exists only on origin (dispatch resume)', async () => {
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error('init failed');
    git(h.root, 'push', '-q', 'origin', first.branch);
    git(h.root, 'worktree', 'remove', '--force', first.worktreePath);
    git(h.root, 'branch', '-q', '-D', first.branch);
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
  });

  it('resumes a task whose file is only in backlog/completed/ on the branch (AISDLC-849)', async () => {
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error('init failed');
    const wt = first.worktreePath;
    mkdirSync(join(wt, 'backlog', 'completed'), { recursive: true });
    git(wt, 'mv', 'backlog/tasks/aisdlc-900 - demo-task.md', 'backlog/completed/');
    const moved = join(wt, 'backlog', 'completed', 'aisdlc-900 - demo-task.md');
    writeFileSync(
      moved,
      readFileSync(moved, 'utf8').replace('status: In Progress', 'status: Done'),
    );
    git(wt, 'add', '-A');
    git(wt, 'commit', '-q', '-m', 'move to completed');
    git(h.root, 'rm', '-q', 'backlog/tasks/aisdlc-900 - demo-task.md');
    git(h.root, 'commit', '-q', '-m', 'drop from parent');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    expect(existsSync(moved)).toBe(true);
  });

  it('rolls the task back when prompt building throws (AISDLC-849)', async () => {
    vi.mocked(buildDeveloperPrompt).mockRejectedValueOnce(new Error('boom'));
    await expect(initTask(h.ctx, 'AISDLC-900')).rejects.toThrow('boom');
    const file = join(
      h.root,
      '.worktrees',
      'aisdlc-900',
      'backlog',
      'tasks',
      'aisdlc-900 - demo-task.md',
    );
    if (existsSync(file)) expect(readFileSync(file, 'utf8')).not.toContain('status: In Progress');
  });

  it('still refuses a missing task file when there is no prior work (AISDLC-849)', async () => {
    const res = await initTask(h.ctx, 'AISDLC-777');
    expect(res.ok).toBe(false);
  });

  it('leaves resume unset for a fresh task', async () => {
    await initTask(h.ctx, 'AISDLC-900');
    expect(calls.some((c) => c.includes('worktree add') && c.includes('-b'))).toBe(true);
  });
});

describe('resume branch sources (AISDLC-762.2)', () => {
  const writeInflight = (resume: Record<string, unknown>, branch = 'ai-sdlc/aisdlc-900'): void => {
    const dir = join(h.root, '.ai-sdlc', 'dispatch', 'inflight');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'AISDLC-900.dispatch.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        taskId: 'AISDLC-900',
        branch,
        worktree: '.worktrees/aisdlc-900',
        baseSha: 'a'.repeat(40),
        workerKind: 'any',
        dispatchedAt: '2026-10-11T00:00:00.000Z',
        dispatchedBy: 'dispatch',
        spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: [] },
        resume: {
          note: 'n',
          resumedAt: '2026-10-11T00:00:00.000Z',
          resumedBy: 'dispatch',
          ...resume,
        },
      }),
    );
  };
  const pushShortBranch = (branch: string): void => {
    git(h.root, 'branch', branch);
    git(h.root, 'push', '-q', 'origin', branch);
    git(h.root, 'branch', '-q', '-D', branch);
  };

  it('reproduces DEC-0128: a short-form branch is resumed, not the recomputed slug', async () => {
    pushShortBranch('ai-sdlc/aisdlc-900');
    writeInflight({});
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;
    expect(res.branch).toBe('ai-sdlc/aisdlc-900');
    expect(git(res.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(
      'ai-sdlc/aisdlc-900',
    );
    expect(h.logs.join('\n')).toContain('source: manifest');
  });

  it('refuses a resume block whose branch does not exist, naming the manifest field (AISDLC-1015)', async () => {
    writeInflight({}, 'ai-sdlc/aisdlc-900-never-ran');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toContain('inflight/AISDLC-900.dispatch.json has a `resume` block');
    expect(res.reason).toContain("'ai-sdlc/aisdlc-900-never-ran' (field `branch`)");
    expect(existsSync(join(h.root, '.worktrees', 'aisdlc-900'))).toBe(false);
  });

  it('a fresh manifest from reenter (no resume block, a note) passes init and reaches the prompt (AISDLC-1626)', async () => {
    writeInflight({}, 'ai-sdlc/aisdlc-900-never-ran');
    const file = join(h.root, '.ai-sdlc', 'dispatch', 'inflight', 'AISDLC-900.dispatch.json');
    const m = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown>;
    delete m.resume;
    writeFileSync(file, JSON.stringify({ ...m, note: 'raise the next-step timeout' }));
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(readFileSync(res.promptFile, 'utf-8')).toContain('raise the next-step timeout');
  });

  it('rebases onto the repaired main before the round (AISDLC-1751)', async () => {
    pushShortBranch('ai-sdlc/aisdlc-900');
    writeFileSync(join(h.root, 'repair.txt'), 'x');
    git(h.root, 'add', 'repair.txt');
    git(h.root, 'commit', '-q', '-m', 'repair');
    git(h.root, 'push', '-q', 'origin', 'main');
    writeInflight({ rebaseOntoMain: true });
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(existsSync(join(res.worktreePath, 'repair.txt'))).toBe(true);
    // Done once: a later resume does not rebase reviewed work again.
    const file = join(h.root, '.ai-sdlc', 'dispatch', 'inflight', 'AISDLC-900.dispatch.json');
    const manifest = JSON.parse(readFileSync(file, 'utf-8')) as { resume: object };
    expect(manifest.resume).not.toHaveProperty('rebaseOntoMain');
  });

  it('stops with rebase-conflict when the autostash does not re-apply (AISDLC-1751)', async () => {
    const commitMain = (text: string): void => {
      writeFileSync(join(h.root, 'clash.txt'), text);
      git(h.root, 'add', 'clash.txt');
      git(h.root, 'commit', '-q', '-m', text);
      git(h.root, 'push', '-q', 'origin', 'main');
    };
    commitMain('base');
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error('init failed');
    writeFileSync(join(first.worktreePath, 'clash.txt'), 'uncommitted');
    commitMain('main');
    writeInflight({ rebaseOntoMain: true }, first.branch);
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toMatchObject({ ok: false, cause: 'rebase-conflict' });
    if (res.ok) return;
    expect(res.reason).toContain('clash.txt');
  });

  it('stops with rebase-conflict when that rebase does not apply (AISDLC-1751)', async () => {
    writeInflight({ rebaseOntoMain: true });
    git(h.root, 'checkout', '-q', '-b', 'ai-sdlc/aisdlc-900');
    writeFileSync(join(h.root, 'clash.txt'), 'task');
    git(h.root, 'add', 'clash.txt');
    git(h.root, 'commit', '-q', '-m', 'task');
    git(h.root, 'checkout', '-q', 'main');
    writeFileSync(join(h.root, 'clash.txt'), 'main');
    git(h.root, 'add', 'clash.txt');
    git(h.root, 'commit', '-q', '-m', 'main');
    git(h.root, 'push', '-q', 'origin', 'main');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toMatchObject({ ok: false, cause: 'rebase-conflict' });
  });

  it('gives the developer the resume feedback without the developer-round flag (AISDLC-1715)', async () => {
    pushShortBranch('ai-sdlc/aisdlc-900');
    writeInflight({ note: 'close the open hole', prNumber: 5, resumeMode: 'push-only' });
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const prompt = readFileSync(res.promptFile, 'utf-8');
    expect(prompt).toContain('close the open hole');
    expect(prompt).not.toContain('RESUME MODE');
    expect(res.developerRound).toBeUndefined();
    expect(res.resume?.resumePrNumber).toBe(5);
  });

  it.each([
    ['--executor-round', { executorRound: true }],
    ['no round flag', {}],
  ])(
    'a reenter note with %s reaches the first developer prompt (AISDLC-1715)',
    async (_n, extra) => {
      pushShortBranch('ai-sdlc/aisdlc-900');
      const board = join(h.root, '.ai-sdlc', 'dispatch');
      ensureBoardDirs(board);
      writeManifest(board, {
        schemaVersion: 'v1',
        taskId: 'AISDLC-900',
        branch: 'ai-sdlc/aisdlc-900',
        worktree: '.worktrees/aisdlc-900',
        baseSha: 'a'.repeat(40),
        workerKind: 'any',
        dispatchedAt: '2026-10-11T00:00:00.000Z',
        dispatchedBy: 'dispatch',
        spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: [] },
      });
      claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-a' });
      completeTask(board, {
        taskId: 'AISDLC-900',
        outcome: 'failed',
        workerId: 'exec-a',
        prNumber: 7,
      });
      const gh: CommandRunner = (file, args) => ({
        status: 0,
        stderr: '',
        stdout:
          file === 'gh' && args[1] === 'view'
            ? JSON.stringify({
                number: 7,
                title: 'feat: demo (AISDLC-900)',
                state: 'OPEN',
                headRefName: 'ai-sdlc/aisdlc-900',
                headRefOid: 'a'.repeat(40),
                mergeStateStatus: 'BEHIND',
                statusCheckRollup: [],
              })
            : '',
      });
      const sent = reenter(
        { target: '7', note: 'fix the token leak in the handler', ...extra },
        { boardDir: board, run: gh, cwd: h.root, reenteredBy: 'dispatch' },
      );
      expect(sent.kind).toBe('manifest');
      claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-b' });

      const res = await initTask(h.ctx, 'AISDLC-900');
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.developerRound).toBe(true);
      expect(readFileSync(res.promptFile, 'utf-8')).toContain('fix the token leak in the handler');
    },
  );

  it('prefers the PR head ref recorded in the manifest over manifest.branch', async () => {
    pushShortBranch('feat/recorded');
    writeInflight({ prNumber: 5, prHeadRef: 'feat/recorded' }, 'ai-sdlc/other');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok && res.branch).toBe('feat/recorded');
    expect(calls.some((c) => c.startsWith('gh api'))).toBe(false);
  });

  it('falls back to the PR head ref over REST when the manifest branch was guessed', async () => {
    pushShortBranch('ai-sdlc/aisdlc-900-from-pr');
    writeInflight({ prNumber: 7, branchGuessed: true });
    ghApiOut = 'ai-sdlc/aisdlc-900-from-pr\n';
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok && res.branch).toBe('ai-sdlc/aisdlc-900-from-pr');
    expect(calls.some((c) => c.includes('pulls/7'))).toBe(true);
    expect(h.logs.join('\n')).toContain('source: pr');
  });

  it('adopts an existing worktree whose branch differs from the slug, without renaming', async () => {
    const first = await initTask(h.ctx, 'AISDLC-900');
    if (!first.ok) throw new Error('init failed');
    git(first.worktreePath, 'branch', '-m', 'ai-sdlc/aisdlc-900');
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok && res.branch).toBe('ai-sdlc/aisdlc-900');
    expect(
      git(h.root, 'worktree', 'list')
        .split('\n')
        .filter((l) => l.includes('.worktrees/aisdlc-900')),
    ).toHaveLength(1);
    expect(git(first.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(
      'ai-sdlc/aisdlc-900',
    );
    expect(h.logs.join('\n')).toContain('source: worktree');
  });

  it('ignores an unreadable PR head and computes the branch for a fresh task', async () => {
    writeInflight({ prNumber: 7, branchGuessed: true });
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res.ok && res.branch).toBe('ai-sdlc/aisdlc-900-demo-task');
  });
});

describe('conflict round ordered by the planner (AISDLC-1788)', () => {
  const BRANCH = 'ai-sdlc/aisdlc-900';
  const manifest = (): string =>
    join(h.root, '.ai-sdlc', 'dispatch', 'inflight', 'AISDLC-900.dispatch.json');

  const commit = (cwd: string, file: string, text: string): void => {
    writeFileSync(join(cwd, file), text);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-q', '-m', text.trim());
  };

  /** A pushed task branch and a main that changed the same line; the round is flagged. */
  const setup = (): void => {
    git(h.root, 'config', 'user.name', 't');
    git(h.root, 'config', 'user.email', 't@example.com');
    commit(h.root, 'clash.txt', 'base\n');
    git(h.root, 'checkout', '-q', '-b', BRANCH);
    commit(h.root, 'clash.txt', 'branch\n');
    git(h.root, 'push', '-q', 'origin', BRANCH);
    git(h.root, 'checkout', '-q', 'main');
    commit(h.root, 'clash.txt', 'main\n');
    git(h.root, 'push', '-q', 'origin', 'main');
    mkdirSync(join(h.root, '.ai-sdlc', 'dispatch', 'inflight'), { recursive: true });
    writeFileSync(
      manifest(),
      JSON.stringify({
        schemaVersion: 'v1',
        taskId: 'AISDLC-900',
        branch: BRANCH,
        resume: {
          note: 'n',
          prNumber: 7,
          resumedAt: '2026-10-11T00:00:00.000Z',
          resumedBy: 'planner',
          developerRound: true,
          resolveConflict: true,
        },
      }),
    );
  };

  /** Step 3, then what the developer does: rebase and resolve the semantic conflict. */
  const developerResolves = async () => {
    const init = await initTask(h.ctx, 'AISDLC-900');
    if (!init.ok) throw new Error(init.reason);
    const wt = init.worktreePath;
    expect(() => git(wt, 'rebase', '--autostash', 'origin/main')).toThrow();
    writeFileSync(join(wt, 'clash.txt'), 'both\n');
    git(wt, 'add', 'clash.txt');
    git(wt, '-c', 'core.editor=true', 'rebase', '--continue');
    const state = makeState(h.root, {
      branch: init.branch,
      worktreePath: wt,
      task: init.task,
      developer: DEV_RETURN,
      verdict: approvedWithoutReviewers(''),
      leaseHead: init.leaseHead,
    });
    return { init, wt, state };
  };

  /** A commit pushed to the task branch from a second clone. */
  const pushForeign = (): void => {
    const other = makeTmpProject();
    git(other, 'clone', '-q', '-b', BRANCH, origin, 'c');
    const clone = join(other, 'c');
    git(clone, 'config', 'user.name', 't');
    git(clone, 'config', 'user.email', 't@example.com');
    commit(clone, 'foreign.txt', 'foreign\n');
    git(clone, 'push', '-q', 'origin', BRANCH);
    cleanupTmpProject(other);
  };

  const remoteHead = (): string => git(origin, 'rev-parse', `refs/heads/${BRANCH}`).trim();

  it('passes Step 10.5 and pushes the resolved branch with the lease', async () => {
    setup();
    const pinned = remoteHead();
    const { init, wt, state } = await developerResolves();
    expect(init.leaseHead).toBe(pinned);
    expect(readFileSync(init.promptFile, 'utf8')).toContain('git rebase --autostash origin/main');
    // The resolution changed content: no record covers the new head, so reviewers run.
    const review = await decideResumeReview(h.ctx, wt, { pullRequest: 7 });
    expect(review.branch).toBe('full');

    expect((await preSignRebase(h.ctx, state)).kind).toBe('skipped');
    await shipTask(h.ctx, state);
    expect(remoteHead()).toBe(git(wt, 'rev-parse', 'HEAD').trim());
    expect(git(origin, 'show', `${BRANCH}:clash.txt`)).toBe('both\n');
    expect(calls.some((c) => c.includes(`--force-with-lease=refs/heads/${BRANCH}:${pinned}`))).toBe(
      true,
    );
  });

  it('refuses a remote head that moved since Step 3, even once it was fetched', async () => {
    setup();
    const { wt, state } = await developerResolves();
    pushForeign();
    git(wt, 'fetch', '-q', 'origin');
    const foreign = remoteHead();
    const res = await shipTask(h.ctx, state);
    expect(res).toMatchObject({ action: 'stop' });
    expect(remoteHead()).toBe(foreign);
  });

  it('refuses at Step 3 a remote head holding work the worktree never had', async () => {
    setup();
    git(h.root, 'worktree', 'add', '-q', join('.worktrees', 'aisdlc-900'), BRANCH);
    pushForeign();
    const res = await initTask(h.ctx, 'AISDLC-900');
    expect(res).toMatchObject({ ok: false, cause: 'push-non-fast-forward' });
  });
});

describe('helpers', () => {
  it('statusOf falls back to To Do', () => {
    expect(statusOf(makeTask({ status: ' In Progress ' }))).toBe('In Progress');
    expect(statusOf(makeTask({ status: '' }))).toBe('To Do');
  });

  it('writeRunFile creates the files directory on demand', () => {
    const file = writeRunFile(h.ctx, 'x.md', 'hello');
    expect(readFileSync(file, 'utf8')).toBe('hello');
  });
});
