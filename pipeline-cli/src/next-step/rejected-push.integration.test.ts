/**
 * AISDLC-1777: a rejected push, then a new run, against real git. The push step (ship), the
 * pre-sign rebase and both state-machine hosts are real; `gh` and the agents are stubbed.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CAN_EXEC_TMP } from '../__test-helpers/can-exec-tmp.js';
import {
  DEV_RETURN,
  makeHarness,
  makeState,
  makeTask,
  writeDemoTaskFile,
  type Harness,
} from '../__test-helpers/next-step-fixtures.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { workflowNextStep } from '../workflow/execute-host.js';
import { nextStep, type NextStepDeps } from './next-step.js';
import { matchRejectedPush, rejectedPushFile, saveRejectedPush } from './rejected-push.js';
import { approvedWithoutReviewers } from './review-finalize.js';
import type { NextStepContext, ReviewRoundState } from './types.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const BRANCH = 'ai-sdlc/aisdlc-900-demo-task';
const PR = 'https://github.com/o/r/pull/77';

let h: Harness;
let ctx: NextStepContext;
let wt: string;
let bare: string;
let openPr: boolean;
let ghCalls: string[];
let prepared: number;

/** Real git; every `gh` and `node` call is answered here. */
const runner: Runner = async (command, args, opts) => {
  if (command === 'git') {
    // The main checkout holds no repository here: the workflow document is the default one.
    if (opts?.cwd === h.root && args[0] === 'rev-parse') {
      return { code: 0, stdout: 'b'.repeat(40), stderr: '' };
    }
    if (opts?.cwd === h.root && args[0] === 'show') return { code: 1, stdout: '', stderr: '' };
    return defaultRunner(command, args, opts);
  }
  const line = `${command} ${args.join(' ')}`;
  ghCalls.push(line);
  const out = (stdout: string) => ({ code: 0, stdout, stderr: '' });
  if (/^gh pr list --head/.test(line)) {
    return out(openPr ? JSON.stringify([{ number: 77, url: PR, isDraft: true }]) : '[]');
  }
  if (/^gh pr create/.test(line)) return out(`${PR}\n`);
  if (/comments/.test(line)) return out('[]');
  return out('');
};

function hook(file: string, body: string): void {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}
/** The remote refuses every push while this file exists. */
const reject = (): string => join(h.root, 'reject');
/** The main checkout's pre-push gate fails while this file exists. */
const gateRed = (): string => join(h.root, 'gate-red');

beforeEach(() => {
  h = makeHarness();
  ctx = { ...h.ctx, runner };
  openPr = false;
  ghCalls = [];
  prepared = 0;
  wt = join(h.root, '.worktrees', 'aisdlc-900');
  bare = join(h.root, 'remote.git');
  mkdirSync(wt, { recursive: true });
  git(h.root, 'init', '-q', '--bare', '-b', 'main', bare);
  git(wt, 'init', '-q', '-b', 'main');
  git(wt, 'config', 'user.email', 't@t');
  git(wt, 'config', 'user.name', 't');
  git(wt, 'config', 'commit.gpgsign', 'false');
  git(wt, 'remote', 'add', 'origin', bare);
  writeFileSync(join(wt, '.gitignore'), '.ai-sdlc/\n.active-task\n');
  writeDemoTaskFile(wt);
  writeFileSync(join(wt, 'backlog', 'tasks', 'keep.md'), 'keep\n');
  git(wt, 'add', '-A');
  git(wt, 'commit', '-q', '-m', 'base');
  git(wt, 'push', '-q', 'origin', 'main');
  git(wt, 'checkout', '-q', '-b', BRANCH);
  writeFileSync(join(wt, 'b.md'), 'b\n');
  git(wt, 'add', 'b.md');
  git(wt, 'commit', '-q', '-m', 'change');
  hook(join(bare, 'hooks', 'pre-receive'), `[ ! -f '${reject()}' ]`);
  hook(join(h.root, '.husky', '_', 'pre-push'), `[ ! -f '${gateRed()}' ]`);
});
afterEach(() => h.cleanup());

const review: ReviewRoundState = {
  round: 1,
  spawned: [
    {
      reviewer: 'code-reviewer',
      agent: 'code-reviewer',
      harness: 'claude-code',
      leafModel: 'm',
      promptFile: '/files/review.md',
    },
  ],
  autoApproved: [],
  headSha: 'h',
  nonce: 'n',
  harnessNote: '',
  classifier: { reviewers: [], confidence: 1, fellOpen: false },
  incremental: {
    reason: 'no-marker',
    skip: false,
    deltaOnly: false,
    deltaSize: 0,
    lastReviewedSha: null,
    contentHash: '',
  },
};

function deps(resumed: boolean): Partial<NextStepDeps> {
  return {
    initTask: async () => {
      // Step 3 of a resumed run fetches the task branch.
      if (resumed) await defaultRunner('git', ['fetch', '-q', 'origin'], { cwd: wt });
      return {
        ok: true,
        branch: BRANCH,
        worktreePath: wt,
        task: makeTask(),
        fromStatus: 'To Do',
        promptFile: '/files/developer-prompt-1.md',
        ...(resumed ? { resumed: true } : {}),
      };
    },
    leasePreflight: () => ({ status: 'skipped', blocking: false, failing: [], message: '' }),
    runVerify: async () =>
      ({ ok: true, results: [], verifications: DEV_RETURN.verifications }) as never,
    prepareReview: async () => {
      prepared += 1;
      return { kind: 'spawn', review, classifierLine: 'Classifier decision: []' };
    },
    finalizeReview: async () => ({
      ok: true,
      verdict: approvedWithoutReviewers(''),
      warnings: [],
    }),
  };
}

const HOSTS = [
  ['state machine', nextStep],
  ['workflow engine', workflowNextStep],
] as const;

describe.skipIf(!CAN_EXEC_TMP).each(HOSTS)('rejected push, %s (AISDLC-1777)', (_name, run) => {
  /** A first run up to and including its push. */
  async function firstRun() {
    const a = await run(ctx, { task: 'AISDLC-900' }, deps(false));
    expect(a.instruction.action, JSON.stringify(a.instruction)).toBe('spawn-developer');
    const b = await run(
      ctx,
      { task: 'AISDLC-900', result: JSON.stringify(DEV_RETURN) },
      deps(false),
    );
    expect(b.instruction.action, JSON.stringify(b.instruction)).toBe('spawn-reviewers');
    const reports = JSON.stringify({
      reviewers: [{ agent: 'code-reviewer', agentId: 'a', approved: true, findings: [] }],
    });
    return (await run(ctx, { task: 'AISDLC-900', result: reports }, deps(false))).instruction;
  }

  /** What `--fresh` does, then the first call of the next run. */
  async function newRun() {
    rmSync(ctx.statePath, { force: true });
    ghCalls = [];
    prepared = 0;
    return (await run(ctx, { task: 'AISDLC-900' }, deps(true))).instruction;
  }

  const remoteHead = (): string => git(bare, 'rev-parse', `refs/heads/${BRANCH}`);
  const creates = (): string[] => ghCalls.filter((c) => c.startsWith('gh pr create'));

  async function rejectedFirstRun(): Promise<void> {
    writeFileSync(reject(), '');
    expect(await firstRun()).toMatchObject({ action: 'stop', cause: 'push-failed' });
    rmSync(reject());
    expect(existsSync(rejectedPushFile(ctx, wt, 'AISDLC-900'))).toBe(true);
  }

  it('unchanged content goes to the push step with no developer or review round', async () => {
    await rejectedFirstRun();

    expect(await newRun()).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });
    expect(prepared).toBe(0);
    expect(remoteHead()).toBe(git(wt, 'rev-parse', 'HEAD'));
    expect(creates()).toHaveLength(1);
    expect(existsSync(rejectedPushFile(ctx, wt, 'AISDLC-900'))).toBe(false);
  });

  it('changed content runs the full round', async () => {
    await rejectedFirstRun();
    writeFileSync(join(wt, 'b.md'), 'changed\n');
    git(wt, 'commit', '-q', '-am', 'more');

    expect((await newRun()).action).toBe('spawn-developer');
  });

  it('with an open PR the retry pushes and creates none', async () => {
    openPr = true;
    await rejectedFirstRun();

    expect(await newRun()).toMatchObject({ action: 'done', prUrl: PR });
    expect(remoteHead()).toBe(git(wt, 'rev-parse', 'HEAD'));
    expect(creates()).toEqual([]);
  });

  it.each([
    ['the branch was not on the remote', false],
    ['the branch already held this run', true],
  ])('a foreign commit is never overwritten by the retry when %s', async (_case, pushedBefore) => {
    // A verified main checkout whose policy permits the lease fallback, as this repository's does.
    git(h.root, 'init', '-q');
    mkdirSync(join(h.root, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(h.root, '.ai-sdlc', 'agent-role.yaml'),
      'spec:\n  governance:\n    allowForcePush: lease\n',
    );
    if (pushedBefore) git(wt, 'push', '-q', 'origin', BRANCH);
    const other = join(h.root, 'other-clone');
    git(h.root, 'clone', '-q', bare, other);
    git(other, 'config', 'user.email', 'o@o');
    git(other, 'config', 'user.name', 'o');
    git(other, 'config', 'commit.gpgsign', 'false');
    git(other, 'checkout', '-q', ...(pushedBefore ? [BRANCH] : ['-b', BRANCH]));
    writeFileSync(join(other, 'foreign.md'), 'f\n');
    git(other, 'add', 'foreign.md');
    git(other, 'commit', '-q', '-m', 'foreign');
    git(other, 'push', '-q', 'origin', BRANCH);
    const foreign = git(other, 'rev-parse', 'HEAD');

    expect(await firstRun()).toMatchObject({ action: 'stop', outcome: 'aborted' });
    for (let i = 0; i < 2; i += 1) {
      expect(await newRun()).toMatchObject({ action: 'stop', outcome: 'aborted' });
      expect(prepared).toBe(0);
      expect(remoteHead()).toBe(foreign);
    }
    expect(creates()).toEqual([]);
  });

  it('a failing push gate stops the retry as it stops a first push', async () => {
    writeFileSync(gateRed(), '');
    const first = await firstRun();
    const retry = await newRun();

    for (const out of [first, retry]) {
      expect(out).toMatchObject({ action: 'stop', outcome: 'aborted', cause: 'push-failed' });
    }
    expect(prepared).toBe(0);
    expect(creates()).toEqual([]);
    expect(() => remoteHead()).toThrow();
  });

  it('a base that moved on the retry is rebased and, content unchanged, needs no review', async () => {
    await rejectedFirstRun();
    git(wt, 'stash', 'push', '-q', '--include-untracked');
    git(wt, 'checkout', '-q', 'main');
    writeFileSync(join(wt, 'other.md'), 'o\n');
    git(wt, 'add', 'other.md');
    git(wt, 'commit', '-q', '-m', 'main moved');
    git(wt, 'push', '-q', 'origin', 'main');
    git(wt, 'checkout', '-q', BRANCH);

    expect((await newRun()).action).toBe('done');
    expect(prepared).toBe(0);
  });
});

describe('rejected-push record (AISDLC-1777)', () => {
  const state = (over = {}) =>
    makeState(h.root, {
      developer: DEV_RETURN,
      verdict: approvedWithoutReviewers(''),
      worktreePath: wt,
      ...over,
    });

  it('matches only for its own task', async () => {
    git(wt, 'fetch', '-q', 'origin');
    await saveRejectedPush(ctx, state(), '');
    expect(await matchRejectedPush(ctx, wt, 'AISDLC-900')).not.toBeNull();
    expect(await matchRejectedPush(ctx, wt, 'AISDLC-901')).toBeNull();
  });

  it('is not written for an unapproved or needs-human round', async () => {
    await saveRejectedPush(ctx, state({ needsHumanAttention: true }), '');
    await saveRejectedPush(ctx, state({ verdict: null }), '');
    expect(existsSync(rejectedPushFile(ctx, wt, 'AISDLC-900'))).toBe(false);
  });

  it('a later unapproved round drops the approved record', async () => {
    git(wt, 'fetch', '-q', 'origin');
    await saveRejectedPush(ctx, state(), '');
    await saveRejectedPush(ctx, state({ needsHumanAttention: true }), '');
    expect(await matchRejectedPush(ctx, wt, 'AISDLC-900')).toBeNull();
  });

  it('a write failure only warns, and an unreadable record is no match', async () => {
    git(wt, 'fetch', '-q', 'origin');
    const blocked = join(h.root, 'a-file');
    writeFileSync(blocked, '');
    await saveRejectedPush({ ...ctx, env: { ARTIFACTS_DIR: blocked } }, state(), '');
    expect(h.logs.join('\n')).toContain('rejected-push record not written');

    const file = rejectedPushFile(ctx, wt, 'AISDLC-900');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'not json');
    expect(await matchRejectedPush(ctx, wt, 'AISDLC-900')).toBeNull();
  });
});
