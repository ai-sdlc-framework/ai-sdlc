/** AISDLC-1998: the #4613 history. A ship-step rebase conflict starts one conflict round. */
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  claimNext,
  collectVerdicts,
  ensureBoardDirs,
  readInflightManifest,
  writeManifest,
} from '../dispatch/board.js';
import { completeTask } from '../dispatch/complete.js';
import { runPlaybook, type PlaybookDeps } from './playbook.js';
import {
  gatherFacts,
  LIVE_CONFLICT_NOTE,
  QUEUE_REENTRY_ACTION,
  readGuard,
  readLanding,
  reconcile,
  REPEAT_CONFLICT_NOTE,
  type ActionContext,
} from './reconcile.js';
import { reenter } from './reenter.js';
import type { CommandRunner } from './types.js';

const TASK = 'AISDLC-950';
const BRANCH = 'ai-sdlc/aisdlc-950-conflicted';
const HEAD = 'aaaaaaa1111111';

let root: string;
let board: string;
let executed: string[];
let routed: string[];

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'conflict-round-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  ensureBoardDirs(board);
  executed = [];
  routed = [];
});
afterEach(() => removeFixtureDir(root));

/** GitHub and git as they stood for #4613: one conflicted draft PR. */
const run =
  (merge = 'DIRTY'): CommandRunner =>
  (file, args) => {
    const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });
    const pr = {
      number: 7,
      title: `feat: thing (${TASK})`,
      state: 'OPEN',
      headRefName: BRANCH,
      headRefOid: HEAD,
      isDraft: true,
      isCrossRepository: false,
      author: { login: 'me' },
      mergeStateStatus: merge,
      statusCheckRollup: [],
    };
    if (file === 'git') {
      return args[0] === 'ls-remote'
        ? ok(`${HEAD}\trefs/heads/${BRANCH}\n`)
        : { status: 1, stdout: '', stderr: '' };
    }
    if (args[0] === 'api') return ok('me\n');
    if (args[1] === 'list') return ok(JSON.stringify([pr]));
    return ok(JSON.stringify(pr));
  };

function tick(merge?: string) {
  const facts = gatherFacts(run(merge), root, board)!;
  const report = reconcile(facts, {
    boardDir: board,
    notifyPlanner: (t) => routed.push(t),
    execute: (ctx: ActionContext) => {
      // As the real executor: a route is recorded only, it runs no command.
      if (ctx.action !== QUEUE_REENTRY_ACTION) return { ran: false };
      executed.push(ctx.action);
      reenter(
        { target: String(ctx.pr), executorRound: true },
        { boardDir: board, run: run(), cwd: root, reenteredBy: 'operator-dispatch' },
      );
      return { ran: true };
    },
  });
  return report;
}

const claim = (worker: string) =>
  claimNext(board, 'in-session-agent', undefined, { workerId: worker });

function stopRun(worker: string, cause?: string): void {
  completeTask(board, {
    taskId: TASK,
    outcome: 'failed',
    workerId: worker,
    notes: 'rebase-conflict: Step 10.5 rebase conflict in three files',
    ...(cause ? { cause } : {}),
  });
}

function start(): void {
  writeManifest(board, {
    schemaVersion: 'v1',
    taskId: TASK,
    branch: BRANCH,
    worktree: `.worktrees/${TASK.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2027-01-01T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: ['pnpm build'] },
  });
  claim('exec-a');
}

const playbook = () => {
  const deps: PlaybookDeps = {
    run: run(),
    repoRoot: root,
    operational: new Set(),
    forcePushMode: 'never',
    protectedBranches: [],
    ownWorktree: () => null,
    requeue: () => ({ retryCount: 1 }),
    emit: () => {},
    workerId: 'operator-dispatch',
    openPrOf: () => readLanding(board, 7)?.pr,
  };
  return runPlaybook(collectVerdicts(board).filter((v) => v.outcome === 'failed')[0]!, deps);
};

const queued = () => readdirSync(path.join(board, 'queue'));

describe('a rebase conflict at the ship step (AISDLC-1998)', () => {
  it('starts one conflict round with no planner route and no escalation', async () => {
    start();
    tick();
    expect(readLanding(board, 7)?.note).toBe(LIVE_CONFLICT_NOTE);
    expect(executed).toEqual([]);

    stopRun('exec-a', 'rebase-conflict');
    expect(collectVerdicts(board)[0]?.cause).toBe('rebase-conflict');
    expect((await playbook()).escalation).toBeUndefined();

    tick();
    tick();
    expect(executed).toEqual(['queue-reentry']);
    expect(queued()).toEqual([`${TASK}.dispatch.json`]);
    expect(routed).toEqual([]);
  });

  it('routes a second stop on the same head to the planner once', async () => {
    start();
    tick();
    stopRun('exec-a', 'rebase-conflict');
    tick();
    claim('exec-b');
    expect(readInflightManifest(board, TASK)?.resume?.note).toContain('conflict round');
    tick();
    stopRun('exec-b', 'rebase-conflict');
    expect((await playbook()).escalation).toBeUndefined();

    tick();
    tick();
    expect(executed).toEqual(['queue-reentry']);
    expect(routed).toHaveLength(1);
    expect(routed[0]).toContain(REPEAT_CONFLICT_NOTE);
    expect(queued()).toEqual([]);
  });

  it('keeps the route of a failure with another cause', async () => {
    start();
    tick();
    stopRun('exec-a', 'dirty-worktree');
    expect((await playbook()).escalation).toBeDefined();
    tick();
    expect(readLanding(board, 7)).toMatchObject({ owner: 'unowned', action: 'route-to-planner' });
    expect(executed).toEqual([]);
  });

  it('keeps the route of a draft PR with no verdict at all', () => {
    tick();
    expect(readLanding(board, 7)).toMatchObject({ owner: 'unowned', action: 'route-to-planner' });
    expect(executed).toEqual([]);
  });

  it('leaves a conflict stop GitHub does not report as a conflict with the planner', () => {
    start();
    stopRun('exec-a', 'rebase-conflict');
    tick('CLEAN');
    expect(readLanding(board, 7)).toMatchObject({ owner: 'unowned' });
  });

  it('records nothing in the loop guard when reenter meets a live claim', () => {
    start();
    const r = reenter(
      { target: '7', executorRound: true },
      { boardDir: board, run: run(), cwd: root, reenteredBy: 'operator-dispatch' },
    );
    expect(r).toMatchObject({ kind: 'machine', action: 'in-session' });
    expect(readGuard(board, 7)).toEqual([]);
  });

  it('escalates a conflict stop that has no open pull request', async () => {
    start();
    stopRun('exec-a', 'rebase-conflict');
    expect((await playbook()).escalation).toBeDefined();
  });
});
