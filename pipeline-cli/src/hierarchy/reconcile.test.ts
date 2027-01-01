import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { claimNext, collectVerdicts, writeManifest, writeVerdict } from '../dispatch/board.js';
import { completeTask } from '../dispatch/complete.js';
import { PR_STATES, type PrState } from './pr-state.js';
import {
  actionCommands,
  AUTHORITY_HOLD_NOTE,
  authorityHoldReason,
  commandExecutor,
  convertedToDraftOf,
  conflictRoundDelayMs,
  decide,
  detectKind,
  DRAFT_HOLD_NOTE,
  DRAFT_TIMELINE_UNREAD_NOTE,
  CHANGES_REQUESTED_NOTE,
  CODEQL_NOT_GREEN_NOTE,
  REVIEWS_UNREAD_NOTE,
  DOCS_ACTIONS,
  allowedAuthors,
  gatherFacts,
  gatherDocsBump,
  gatherMainHealth,
  landingPath,
  readDocsSitePin,
  LIVE_CLAIM_NOTE,
  prBelongsToTask,
  listLanding,
  normaliseCheck,
  readLanding,
  writeLanding,
  reconcile,
  heldPlannerRouteCount,
  summariseLanding,
  takeSuppressedNote,
  taskIdFrom,
  TASK_ACTIONS,
  TRUST_REFUSAL_NOTE,
  trustRefusalReason,
  type ActionContext,
  type LandingRecord,
  type ReconcilePr,
} from './reconcile.js';
import { finalizeVerdictRecord } from '../attestation/verdict-record.js';
import type { CommandRunner } from './types.js';
import { reviewAuthorityRefusal } from '../governance/rfc-review-authorities.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(os.tmpdir(), 'reconcile-'));
});
afterEach(() => removeFixtureDir(board));

const fixedNow = () => new Date('2026-10-14T00:00:00.000Z');
const green = [{ name: 'ai-sdlc/pr-ready', conclusion: 'success' as const }];

const taskPr = (over: Partial<ReconcilePr> = {}): ReconcilePr => ({
  prNumber: 10,
  taskId: 'AISDLC-1',
  title: 'feat: x (AISDLC-1)',
  headBranch: 'ai-sdlc/aisdlc-1-x',
  headSha: 'abc123',
  draft: false,
  mergeStateStatus: 'CLEAN',
  checks: green,
  ...over,
});
const docsPr = (over: Partial<ReconcilePr> = {}): ReconcilePr => ({
  prNumber: 20,
  taskId: '',
  title: 'chore(docs): file x',
  headBranch: 'ai-sdlc/file-x',
  headSha: 'def456',
  draft: false,
  mergeStateStatus: 'CLEAN',
  checks: green,
  ...over,
});

describe('waiting for main (AISDLC-1751)', () => {
  it('holds an unmerged PR and not a merged one', () => {
    expect(decide(taskPr({ waitingForMain: true }))).toMatchObject({
      action: 'held',
      ruling: 'waiting for main',
    });
    expect(decide(taskPr({ waitingForMain: true, merged: true })).action).not.toBe('held');
  });
});

describe('reconcile idempotency (AC1)', () => {
  it('writes one record per PR and changes nothing on a second pass', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const facts = [
      taskPr({
        checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'test x failed' }],
      }),
      docsPr({ mergeStateStatus: 'DIRTY' }),
    ];
    const first = reconcile(facts, { boardDir: board, execute, now: fixedNow });
    expect(first.records).toHaveLength(2);
    expect(listLanding(board).map((r) => r.pr)).toEqual([10, 20]);
    const before = readFileSync(path.join(board, 'landing', '10.json'), 'utf-8');
    expect(execute).toHaveBeenCalledTimes(2);

    const second = reconcile(facts, {
      boardDir: board,
      execute,
      now: () => new Date('2026-10-14T01:00:00Z'),
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(second.acted).toEqual([]);
    expect(readFileSync(path.join(board, 'landing', '10.json'), 'utf-8')).toBe(before);
    expect(readLanding(board, 10)?.history).toHaveLength(1);
  });

  it('retries a failed action on the next pass without a new history entry', () => {
    const red = [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' as const, summary: 'boom' }];
    const execute = vi
      .fn<(c: ActionContext) => { ran: boolean; failed?: boolean }>()
      .mockReturnValueOnce({ ran: true, failed: true })
      .mockReturnValue({ ran: true });
    const facts = [taskPr({ checks: red })];
    reconcile(facts, { boardDir: board, execute, now: fixedNow });
    expect(readLanding(board, 10)?.actionFailed).toBe(true);
    const second = reconcile(facts, { boardDir: board, execute, now: fixedNow });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(second.acted).toHaveLength(1);
    expect(readLanding(board, 10)?.actionFailed).toBeUndefined();
    expect(readLanding(board, 10)?.history).toHaveLength(1);
    reconcile(facts, { boardDir: board, execute, now: fixedNow });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  describe('failed-action retry loop (AISDLC-1125)', () => {
    const red = [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' as const, summary: 'boom' }];
    const failing = () =>
      vi.fn<(c: ActionContext) => { ran: boolean; failed?: boolean }>(() => ({
        ran: true,
        failed: true,
      }));
    const routes = (r: { acted: { action: string; pr: number }[] }) =>
      r.acted.filter((a) => a.action === 'route-to-planner');

    it('routes once after a second failure on the same head and stops retrying', () => {
      const execute = failing();
      const facts = [taskPr({ checks: red })];
      const t = (h: number) => () => new Date(`2026-10-14T0${h}:00:00.000Z`);
      const p1 = reconcile(facts, { boardDir: board, execute, now: t(0) });
      expect(routes(p1)).toHaveLength(0);
      const p2 = reconcile(facts, { boardDir: board, execute, now: t(1) });
      expect(routes(p2)).toHaveLength(1);
      expect(routes(p2)[0]).toMatchObject({ pr: 10 });
      expect(JSON.stringify(routes(p2)[0])).toContain('abc123');
      expect(JSON.stringify(routes(p2)[0])).toContain('failed x2');
      expect(readLanding(board, 10)?.lastActionAt).toBe('2026-10-14T01:00:00.000Z');
      const p3 = reconcile(facts, { boardDir: board, execute, now: t(2) });
      expect(routes(p3)).toHaveLength(0);
      expect(execute).toHaveBeenCalledTimes(2);
    });

    it('re-runs once on a new head after a failure', () => {
      const execute = failing();
      reconcile([taskPr({ checks: red })], { boardDir: board, execute, now: fixedNow });
      reconcile([taskPr({ checks: red, headSha: 'new999' })], {
        boardDir: board,
        execute,
        now: fixedNow,
      });
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[1]![0].headSha).toBe('new999');
    });

    it('a failed record still reaches the aging cap', () => {
      const execute = failing();
      const facts = [taskPr({ checks: red })];
      reconcile(facts, { boardDir: board, execute, now: fixedNow });
      const rec = readLanding(board, 10)!;
      writeFileSync(
        path.join(board, 'landing', '10.json'),
        JSON.stringify({ ...rec, agedAttempts: 3 }),
      );
      const later = () => new Date('2026-10-14T12:00:00.000Z');
      const r = reconcile(facts, { boardDir: board, execute, now: later });
      expect(routes(r)).toHaveLength(1);
      expect(JSON.stringify(routes(r)[0])).toContain('failed');
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('replays frozen failed records (agedAttempts 2) to the planner on the first pass', () => {
      const execute = failing();
      for (const pr of [2093, 2127, 2129]) {
        const f = taskPr({ prNumber: pr, taskId: `AISDLC-${pr}`, checks: red });
        reconcile([f], { boardDir: board, execute, now: fixedNow });
        const rec = readLanding(board, pr)!;
        const { failedAttempts: _drop, ...old } = rec;
        writeFileSync(
          path.join(board, 'landing', `${pr}.json`),
          JSON.stringify({
            ...old,
            actionFailed: true,
            agedAttempts: 2,
            lastActionAt: '2026-10-29T00:00:00.000Z',
          }),
        );
      }
      const facts = [2093, 2127, 2129].map((pr) =>
        taskPr({ prNumber: pr, taskId: `AISDLC-${pr}`, checks: red }),
      );
      const r = reconcile(facts, { boardDir: board, execute, now: fixedNow });
      expect(
        routes(r)
          .map((a) => a.pr)
          .sort(),
      ).toEqual([2093, 2127, 2129]);
    });
  });

  it('appends history and runs the new action when the head SHA changes', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const red = [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' as const, summary: 'boom' }];
    reconcile([taskPr({ checks: red })], { boardDir: board, execute, now: fixedNow });
    reconcile([taskPr({ checks: red, headSha: 'new' })], {
      boardDir: board,
      execute,
      now: fixedNow,
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(readLanding(board, 10)?.history).toHaveLength(2);
  });
});

describe('manifest-branch-mismatch (AISDLC-901)', () => {
  it('rewrites a queued manifest even while the PR is a draft, and only reports an inflight one', () => {
    const queued = decide(
      taskPr({ draft: true, manifestBranch: 'ai-sdlc/aisdlc-1', manifestState: 'queue' }),
    );
    expect(queued).toMatchObject({ state: 'manifest-branch-mismatch', action: 'rewrite-manifest' });
    const inflight = decide(
      taskPr({ draft: true, manifestBranch: 'ai-sdlc/aisdlc-1', manifestState: 'inflight' }),
    );
    expect(inflight.action).toBe('report-only');
    const ctx: ActionContext = {
      pr: 10,
      taskId: 'AISDLC-1',
      kind: 'task',
      action: 'rewrite-manifest',
      state: 'manifest-branch-mismatch',
      boardDir: board,
    };
    const cmds = actionCommands(ctx, '/bin');
    expect(cmds?.[0]?.args).toContain('--from-pr');
    expect(cmds?.[0]?.args).toContain('write-manifest');
  });

  it('tick auto-repair: reconcile runs the rewrite for a queued mismatch and records it', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const report = reconcile(
      [taskPr({ draft: true, manifestBranch: 'ai-sdlc/aisdlc-1', manifestState: 'queue' })],
      { boardDir: board, execute, now: fixedNow },
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(report.acted[0]).toMatchObject({ pr: 10, action: 'rewrite-manifest', ran: true });
  });
});

describe('action table (AC2)', () => {
  const taskFacts: Record<PrState, ReconcilePr> = {
    merged: taskPr({ merged: true }),
    'manifest-branch-mismatch': taskPr({ manifestBranch: 'other' }),
    'behind-or-dirty': taskPr({ mergeStateStatus: 'BEHIND' }),
    'needs-re-review': taskPr({
      checks: [
        { name: 'ai-sdlc/attestation', conclusion: 'failure', summary: 'content hash mismatch' },
      ],
    }),
    'rate-limited': taskPr({
      checks: [
        {
          name: 'ai-sdlc/pr-ready',
          conclusion: 'failure',
          summary: 'API rate limit exceeded for installation',
        },
      ],
    }),
    'stale-verdict-check': taskPr({
      staleVerdictCheck: true,
      checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'x' }],
    }),
    'real-failure': taskPr({
      checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'x' }],
    }),
    'cancelled-or-infra': taskPr({ checks: [{ name: 'ci', conclusion: 'cancelled' }] }),
    'ready-to-flip': taskPr({ draft: true, approvedVerdict: true, executorDead: true }),
    'armed-clean': taskPr({ autoMergeArmed: true }),
    pending: taskPr({ checks: [{ name: 'ci', conclusion: 'pending' }] }),
    'no-match': taskPr({
      checks: [{ name: 'ci', conclusion: 'success' }],
      autoMergeArmed: false,
      mergeStateStatus: 'BLOCKED',
    }),
  };

  for (const state of PR_STATES) {
    it(`task set maps ${state} to ${TASK_ACTIONS[state]}`, () => {
      const d = decide(taskFacts[state]);
      expect(d.state).toBe(state);
      expect(d.action).toBe(TASK_ACTIONS[state]);
    });
    it(`docs set has exactly one action for ${state}`, () => {
      expect(typeof DOCS_ACTIONS[state]).toBe('string');
    });
  }

  it('a docs PR that is DIRTY yields rebase-in-place', () => {
    expect(decide(docsPr({ mergeStateStatus: 'DIRTY' })).action).toBe('rebase-in-place');
  });

  it('a task PR with a real red yields reenter carrying the failing line and head SHA', () => {
    const execute = vi.fn(() => ({ ran: true }));
    reconcile([taskFacts['real-failure']!], { boardDir: board, execute, now: fixedNow });
    const ctx = (execute.mock.calls[0] as unknown as [ActionContext])[0];
    expect(ctx.action).toBe('reenter');
    expect(ctx.headSha).toBe('abc123');
    const cmds = actionCommands({ ...ctx, failingLine: 'test x failed' }, '/bin');
    const args = cmds![0]!.args.join(' ');
    // `reenter` reads the head and the failing line from the PR itself.
    expect(args).toContain('reenter');
    expect(args).not.toContain('resume');
  });

  it('a coverage or failing-test red reenters with a developer round (AISDLC-1093)', () => {
    const base = {
      pr: 7,
      taskId: 'T-1',
      kind: 'task',
      action: 'reenter',
      state: 'real-failure',
      boardDir: 'b',
    } as unknown as ActionContext;
    for (const line of [
      '[patch-coverage] FAIL: patch coverage 87.27% < 89% threshold. low: a.ts',
      '3 tests failed',
    ]) {
      const args = actionCommands({ ...base, failingLine: line }, '/bin')![0]!.args;
      expect(args).toContain('--developer-round');
      expect(args[args.indexOf('--note') + 1]).toContain(line);
    }
    expect(actionCommands({ ...base, failingLine: 'lint broke' }, '/bin')![0]!.args).not.toContain(
      '--developer-round',
    );
    expect(actionCommands({ ...base }, '/bin')![0]!.args).not.toContain('--developer-round');
    expect(
      actionCommands({ ...base, action: 'review-resume', failingLine: 'coverage' }, '/bin')![0]!
        .args,
    ).not.toContain('--developer-round');
  });

  it('docs: DoR failure reruns DoR, other failure goes to the planner, green CLEAN arms', () => {
    expect(
      decide(docsPr({ checks: [{ name: 'DoR gate', conclusion: 'failure' }, ...green] })).action,
    ).toBe('rerun-dor');
    expect(
      decide(docsPr({ checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' }] })).action,
    ).toBe('route-to-planner');
    expect(decide(docsPr()).action).toBe('arm');
    expect(decide(docsPr({ autoMergeArmed: true })).action).toBe('none');
    expect(decide(docsPr({ mergeStateStatus: 'BLOCKED' })).action).toBe('route-to-planner');
  });

  it('decisions-sync: armed with its own source kind, never routed on a green CLEAN head, re-armed on head change', () => {
    const sync = (over: Partial<ReconcilePr> = {}) =>
      docsPr({ headBranch: 'ai-sdlc/decisions-sync', title: 'chore: sync decisions', ...over });
    const d = decide(sync());
    expect(d).toMatchObject({ kind: 'decisions-sync', action: 'arm' });
    const ctx: ActionContext = {
      pr: 20,
      taskId: '',
      kind: 'decisions-sync',
      action: 'arm',
      state: d.state,
      boardDir: '/b',
    };
    expect(actionCommands(ctx, '/bin')![0]!.args).toEqual([
      '/bin/cli-merge-if-eligible.mjs',
      '20',
      '--source-kind',
      'decisions-sync',
      '--arm',
    ]);
    const execute = vi.fn((_c: ActionContext) => ({ ran: true }));
    reconcile([sync()], { boardDir: board, execute, now: fixedNow });
    reconcile([sync({ headSha: 'new999' })], { boardDir: board, execute, now: fixedNow });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls.map((c) => [c[0].kind, c[0].action, c[0].headSha])).toEqual([
      ['decisions-sync', 'arm', 'def456'],
      ['decisions-sync', 'arm', 'new999'],
    ]);
  });

  it('an undelivered draft task PR is left to its executor', () => {
    const d = decide(
      taskPr({ draft: true, checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' }] }),
    );
    expect(d.action).toBe('none');
    expect(decide(taskPr({ draft: true, approvedVerdict: true })).action).toBe('none');
  });

  it('reports the release-please PR and never acts on it', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const r = reconcile(
      [
        {
          prNumber: 5,
          taskId: '',
          title: 'chore: release main',
          headBranch: 'release-please--branches--main',
        },
      ],
      { boardDir: board, execute, now: fixedNow },
    );
    expect(r.reported).toEqual([{ pr: 5, title: 'chore: release main' }]);
    expect(execute).not.toHaveBeenCalled();
    expect(listLanding(board)).toEqual([]);
  });
});

describe('arming a head with a replaced gate run (AISDLC-1968)', () => {
  type Conclusion = 'success' | 'failure' | 'cancelled';
  const row = (name: string, conclusion: Conclusion, runId: number) => ({
    name,
    conclusion,
    runId,
    workflowName: 'AI-SDLC PR Ready Gate',
  });
  const cancelled = [
    row('Detect Changes', 'cancelled', 1),
    row('Integration Tests', 'cancelled', 1),
    row('ai-sdlc/pr-ready', 'failure', 1),
  ];
  const job = row('Integration Tests (pipeline-cli)', 'success', 2);
  const passed = [job, row('ai-sdlc/pr-ready', 'success', 2)];
  const lanes = [
    ['task', taskPr],
    ['docs', docsPr],
  ] as const;

  it.each(lanes)('arms a green CLEAN %s PR', (kind, pr) => {
    expect(decide(pr({ checks: [...cancelled, ...passed] }))).toMatchObject({
      kind,
      action: 'arm',
    });
  });

  it.each(lanes)('does not arm a %s PR when the replacing run failed', (_kind, pr) => {
    const red = [job, row('ai-sdlc/pr-ready', 'failure', 2)];
    expect(decide(pr({ checks: [...cancelled, ...red] })).action).not.toBe('arm');
    const redJob = [...passed, row('Lint', 'failure', 2)];
    expect(decide(pr({ checks: [...cancelled, ...redJob] })).action).not.toBe('arm');
  });

  it.each(lanes)('does not arm a %s PR when no run replaced the cancelled one', (_kind, pr) => {
    expect(decide(pr({ checks: cancelled })).action).not.toBe('arm');
    const other = { ...row('Service archive', 'cancelled', 3), workflowName: 'Service archive' };
    expect(decide(pr({ checks: [...passed, other] })).action).not.toBe('arm');
  });
});

describe('ownership (AC4)', () => {
  it('a filing PR is machine-owned at first sight; a task PR flips to machine when delivered', () => {
    const execute = () => ({ ran: false });
    reconcile([docsPr({ title: 'no id here' }), taskPr({ draft: true, executor: 'alpha' })], {
      boardDir: board,
      execute,
      now: fixedNow,
    });
    expect(readLanding(board, 20)).toMatchObject({ owner: 'machine', kind: 'docs' });
    expect(readLanding(board, 10)?.owner).toBe('executor:alpha');
    reconcile([taskPr({ draft: false })], { boardDir: board, execute, now: fixedNow });
    expect(readLanding(board, 10)).toMatchObject({ owner: 'machine' });
    expect(readLanding(board, 10)?.delivered).toBeDefined();
    expect(summariseLanding(board)).toContain('#20 docs');
  });

  it('the progress summary omits closed-unlanded records and keeps their files (AISDLC-1696)', () => {
    const execute = () => ({ ran: false });
    reconcile([docsPr(), taskPr()], { boardDir: board, execute, now: fixedNow });
    const closed = {
      ...readLanding(board, 10)!,
      state: 'rate-limited' as const,
      closedUnlanded: '2026-10-14T00:00:00.000Z',
    };
    writeLanding(board, closed);
    const summary = summariseLanding(board);
    expect(summary).toContain('#20 docs');
    expect(summary).not.toContain('#10');
    expect(summary).not.toContain('rate-limited:');
    expect(readLanding(board, 10)).toEqual(closed);
  });

  it('an unownedReason fact yields owner unowned with the reason in the note (AISDLC-1091)', () => {
    const execute = () => ({ ran: false });
    reconcile([docsPr({ unownedReason: 'no lane can land this' })], {
      boardDir: board,
      execute,
      now: fixedNow,
    });
    const landing = readLanding(board, 20);
    expect(landing?.owner).toBe('unowned');
    expect(landing?.note).toContain('no lane can land this');
  });

  it('marks a merged PR landed', () => {
    const execute = vi.fn(() => ({ ran: true }));
    reconcile([taskPr({ merged: true })], { boardDir: board, execute, now: fixedNow });
    expect(readLanding(board, 10)?.landed).toBe('2026-10-14T00:00:00.000Z');
    expect(execute).not.toHaveBeenCalled();
    expect(summariseLanding(board)).toBe('');
  });

  it('a merged filing PR naming a task id lands as docs and stores its head branch (AISDLC-1297)', () => {
    reconcile(
      [
        taskPr({
          prNumber: 2693,
          taskId: 'AISDLC-1285',
          title: 'chore(docs): file backlog task AISDLC-1285 (AISDLC-1285)',
          headBranch: 'ai-sdlc/file-aisdlc-1285',
          merged: true,
        }),
      ],
      { boardDir: board, execute: () => ({ ran: true }), now: fixedNow },
    );
    expect(readLanding(board, 2693)).toMatchObject({
      kind: 'docs',
      headBranch: 'ai-sdlc/file-aisdlc-1285',
    });
  });

  it('completes an inflight iterate-needed task whose PR merged and names it', () => {
    writeManifest(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      branch: 'ai-sdlc/aisdlc-1-x',
      worktree: '.worktrees/aisdlc-1',
      baseSha: 'abc1234',
      workerKind: 'in-session-agent',
      dispatchedAt: '2026-10-13T00:00:00.000Z',
      dispatchedBy: 'test',
      spec: { taskFile: 'backlog/tasks/aisdlc-1.md', verifyCommands: [] },
    });
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-1' });
    completeTask(board, {
      taskId: 'AISDLC-1',
      outcome: 'iterate-needed',
      prNumber: 10,
      workerId: 'executor-1',
    });
    const report = reconcile([taskPr({ merged: true })], {
      boardDir: board,
      execute: () => ({ ran: true }),
      now: fixedNow,
    });
    expect(report.acted).toContainEqual(
      expect.objectContaining({ pr: 10, action: 'auto-complete', ran: true }),
    );
    expect(collectVerdicts(board).find((v) => v.taskId === 'AISDLC-1')).toMatchObject({
      outcome: 'success',
      prNumber: 10,
    });
  });

  it('takes over from a dead executor', () => {
    reconcile([taskPr({ draft: true, approvedVerdict: true, executorDead: true })], {
      boardDir: board,
      execute: () => ({ ran: true }),
      now: fixedNow,
    });
    expect(readLanding(board, 10)).toMatchObject({
      owner: 'machine',
      action: 'flip-ready-takeover',
    });
  });
});

describe('helpers', () => {
  it('detects kinds and task ids', () => {
    expect(detectKind({ headBranch: 'docs/x', taskId: 'A-1' })).toBe('docs');
    expect(detectKind({ headBranch: 'ai-sdlc/decisions-sync' })).toBe('decisions-sync');
    expect(detectKind({ headBranch: 'ai-sdlc/file-x' })).toBe('docs');
    expect(detectKind({ headBranch: 'ai-sdlc/close-x', taskId: 'X-1' })).toBe('docs');
    // AISDLC-1241: a `task --close` PR is a filing, never a task PR that records a landing.
    expect(
      detectKind({
        headBranch: 'ai-sdlc/file-aisdlc-1179.1',
        title: 'chore(docs): close backlog task AISDLC-1179.1 (AISDLC-1179.1)',
        taskId: 'AISDLC-1179.1',
      }),
    ).toBe('docs');
    expect(
      detectKind({
        headBranch: 'ai-sdlc/update-aisdlc-1179.1',
        title: 'chore(docs): file backlog task AISDLC-1179.1',
        taskId: 'AISDLC-1179.1',
      }),
    ).toBe('docs');
    expect(detectKind({ taskId: 'A-1' })).toBe('task');
    expect(detectKind({ title: 'chore: release main' })).toBe('release');
    expect(taskIdFrom('ai-sdlc/aisdlc-12.3-foo')).toBe('AISDLC-12.3');
    expect(taskIdFrom('x', 'fix: y (AISDLC-9)')).toBe('AISDLC-9');
    expect(taskIdFrom('x', 'nothing')).toBe('');
  });

  it('normalises checks', () => {
    expect(
      normaliseCheck({ name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }).conclusion,
    ).toBe('success');
    expect(normaliseCheck({ name: 'a', status: 'IN_PROGRESS' }).conclusion).toBe('pending');
    expect(normaliseCheck({ context: 'b', state: 'FAILURE', description: 'd' })).toEqual({
      name: 'b',
      conclusion: 'failure',
      summary: 'd',
    });
    expect(normaliseCheck({ name: 'a', conclusion: 'SKIPPED' })).toMatchObject({
      conclusion: 'success',
      skipped: true,
    });
    expect(normaliseCheck({ name: 'a', conclusion: 'CANCELLED' }).conclusion).toBe('cancelled');
    expect(normaliseCheck({ name: 'a', conclusion: 'TIMED_OUT' }).conclusion).toBe('infra');
    // AISDLC-1462: the run id and workflow name let a superseded cancelled run be told apart.
    expect(
      normaliseCheck({
        name: 'a',
        conclusion: 'FAILURE',
        workflowName: 'AI-SDLC PR Ready Gate',
        detailsUrl: 'https://github.com/o/r/actions/runs/45950341394/job/7',
      }),
    ).toMatchObject({ runId: 45950341394, workflowName: 'AI-SDLC PR Ready Gate' });
  });

  it('builds commands for each action', () => {
    const base: ActionContext = {
      pr: 3,
      taskId: 'AISDLC-1',
      kind: 'task',
      action: '',
      state: 'pending',
      headSha: 'sha',
      boardDir: '/b',
    };
    const run = (action: string, over: Partial<ActionContext> = {}) =>
      actionCommands({ ...base, action, ...over }, '/bin');
    expect(run('flip-ready-takeover')![0]).toEqual({ file: 'gh', args: ['pr', 'ready', '3'] });
    expect(run('rebase-in-place')![0]!.args).toContain('rebase');
    expect(run('arm')![0]!.args).toContain('--arm');
    for (const a of ['retrigger-once', 'rerun-rate-limited', 'rerun-dor']) {
      const cmds = run(a)!;
      expect(cmds).toHaveLength(2);
      expect(cmds[0]!.args.slice(0, 4)).toEqual(['run', 'list', '--commit', 'sha']);
      expect(cmds[0]!.captureRunId).toBe(true);
      expect(cmds[1]!.args).toEqual(['run', 'rerun', '{runId}', '--failed']);
      expect(cmds.flatMap((c) => (c.args[1] === 'rerun' ? c.args : []))).not.toContain('--commit');
    }
    expect(run('rerun-dor', { headSha: undefined })).toBeNull();
    for (const a of ['land-prep', 'review-resume', 'reenter']) {
      expect(run(a)![0]!.args.slice(1, 3)).toEqual(['reenter', '3']);
    }
    expect(run('none')).toBeNull();
  });

  it('arm: source kind follows the PR (decisions-sync, backlog, else planner)', () => {
    const base: ActionContext = {
      pr: 9,
      taskId: '',
      kind: 'docs',
      action: 'arm',
      state: 'pending',
      boardDir: '/b',
    };
    expect(actionCommands({ ...base, kind: 'decisions-sync' }, '/bin')![0]!.args).toContain(
      'decisions-sync',
    );
    const backlog = actionCommands({ ...base, kind: 'task', taskId: 'AISDLC-5' }, '/bin')![0]!.args;
    expect(backlog[backlog.indexOf('--source-kind') + 1]).toBe('backlog');
    const docs = actionCommands(base, '/bin')![0]!.args;
    expect(docs[docs.indexOf('--source-kind') + 1]).toBe('docs');
    expect(actionCommands({ ...base, kind: 'task' }, '/bin')).toBeNull();
    const r = commandExecutor(
      () => ({ status: 0, stdout: '', stderr: '' }),
      '/',
      '/bin',
    )({
      ...base,
      kind: 'task',
    });
    expect(r.ran).toBe(false);
    expect(r.note).toContain('planner');
  });

  it('commandExecutor records a stdout-only refusal reason', () => {
    const out: CommandRunner = () => ({
      status: 1,
      stdout: '\nrefused: not linked\nx',
      stderr: '',
    });
    const ctx: ActionContext = {
      pr: 3,
      taskId: 'T-1',
      kind: 'task',
      action: 'flip-ready-takeover',
      state: 'ready-to-flip',
      boardDir: '/b',
    };
    expect(commandExecutor(out, '/', '/bin')(ctx).note).toBe('gh failed: refused: not linked');
  });

  it('commandExecutor runs argv and reports failures', () => {
    const calls: string[] = [];
    const ok: CommandRunner = (f, a) => (
      calls.push(f + a.join(' ')),
      { status: 0, stdout: '', stderr: '' }
    );
    const bad: CommandRunner = () => ({ status: 1, stdout: '', stderr: 'nope\nmore' });
    const ctx: ActionContext = {
      pr: 3,
      taskId: 'T-1',
      kind: 'task',
      action: 'flip-ready-takeover',
      state: 'ready-to-flip',
      boardDir: '/b',
    };
    expect(commandExecutor(ok, '/', '/bin')(ctx)).toEqual({ ran: true });
    expect(commandExecutor(bad, '/', '/bin')(ctx)).toEqual({
      ran: true,
      failed: true,
      note: 'gh failed: nope',
    });
    expect(commandExecutor(ok, '/', '/bin')({ ...ctx, action: 'none' }).ran).toBe(false);
  });
});

describe('decision filing PRs (AISDLC-1374)', () => {
  const decisionPr = (over: Partial<ReconcilePr> = {}): ReconcilePr =>
    docsPr({
      taskId: 'DEC-0422',
      title: 'record DEC-0422 (planner)',
      headBranch: 'ai-sdlc/file-dec-0422-opened-1200',
      ...over,
    });

  it('is a docs PR armed with the docs source kind, not routed to the planner', () => {
    const d = decide(decisionPr());
    expect(d).toMatchObject({ kind: 'docs', action: 'arm' });
    const cmds = actionCommands(
      {
        pr: 9,
        taskId: 'DEC-0422',
        kind: 'docs',
        action: 'arm',
        state: 'no-match',
        headSha: 'sha',
        boardDir: '/b',
      },
      '/bin',
    )!;
    expect(cmds[0]!.args).toEqual(expect.arrayContaining(['--source-kind', 'docs', '--arm']));
    expect(cmds[0]!.args).not.toContain('backlog');
  });

  it('a task filing PR is armed as docs and a task PR still arms as backlog', () => {
    expect(
      decide(docsPr({ taskId: 'AISDLC-1374', headBranch: 'ai-sdlc/file-aisdlc-1374' })).action,
    ).toBe('arm');
    const ctx: ActionContext = {
      pr: 9,
      taskId: 'AISDLC-1',
      kind: 'task',
      action: 'arm',
      state: 'no-match',
      headSha: 'sha',
      boardDir: '/b',
    };
    expect(actionCommands(ctx, '/bin')![0]!.args).toContain('backlog');
  });

  it('without auto-merge it runs no arm command and routes nothing', () => {
    const d = decide(decisionPr({ autoMergeUnavailable: true }));
    expect(d.action).toBe('none');
    const execute = vi.fn(() => ({ ran: true }));
    const notify = vi.fn();
    reconcile([decisionPr({ autoMergeUnavailable: true })], {
      boardDir: board,
      execute,
      now: fixedNow,
    });
    expect(execute).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('gatherFacts marks the repo as lacking auto-merge', () => {
    const facts = gatherFacts(
      (_f, args) => {
        const key = args.slice(0, 2).join(' ');
        if (key === 'api user') return { status: 0, stdout: 'me\n', stderr: '' };
        if (key === 'repo view') return { status: 0, stdout: 'false\n', stderr: '' };
        if (key === 'pr list')
          return {
            status: 0,
            stdout: JSON.stringify([
              {
                number: 5,
                title: 'record DEC-0422 (planner)',
                headRefName: 'ai-sdlc/file-dec-0422-opened-1200',
                isCrossRepository: false,
                author: { login: 'me' },
              },
            ]),
            stderr: '',
          };
        return { status: 0, stdout: '{}', stderr: '' };
      },
      '/',
      board,
    )!;
    expect(facts[0]).toMatchObject({ prNumber: 5, autoMergeUnavailable: true });
  });
});

describe('gatherFacts', () => {
  const runner =
    (responses: Record<string, string | number>): CommandRunner =>
    (_f, args) => {
      const key =
        args.slice(0, 2).join(' ') + (args[2] && /^\d+$/.test(args[2]) ? ` ${args[2]}` : '');
      const r = responses[key];
      if (r === undefined || typeof r === 'number')
        return { status: typeof r === 'number' ? r : 1, stdout: '', stderr: 'err' };
      return { status: 0, stdout: r, stderr: '' };
    };

  it('returns undefined when the list cannot be read', () => {
    expect(gatherFacts(runner({}), '/', board)).toBeUndefined();
    expect(gatherFacts(runner({ 'pr list': 'not json' }), '/', board)).toBeUndefined();
    // Authenticated user unknown: fail closed.
    expect(gatherFacts(runner({ 'pr list': '[]' }), '/', board)).toBeUndefined();
  });

  it('builds facts, detects docs-only and finds merged records', () => {
    reconcile([taskPr({ prNumber: 77 })], {
      boardDir: board,
      execute: () => ({ ran: false }),
      now: fixedNow,
    });
    const list = JSON.stringify([
      {
        number: 1,
        title: 'fix (AISDLC-1)',
        headRefName: 'ai-sdlc/aisdlc-1-x',
        headRefOid: 's1',
        isCrossRepository: false,
        author: { login: 'Me' },
        isDraft: true,
        mergeStateStatus: 'CLEAN',
        autoMergeRequest: { x: 1 },
        files: [{ path: 'docs/a.md' }],
      },
      { number: 2, isCrossRepository: false, author: { login: 'me' } },
    ]);
    writeVerdict(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-1',
      outcome: 'success',
      prNumber: 1,
      completedAt: '2026-10-14T00:00:00.000Z',
    } as never);
    const facts = gatherFacts(
      runner({
        'api user': 'me\n',
        'pr list': list,
        'pr view 1': JSON.stringify({
          statusCheckRollup: [{ name: 'c', status: 'COMPLETED', conclusion: 'SUCCESS' }],
        }),
        'pr view 2': 'bad',
        'pr view 77': JSON.stringify({ state: 'MERGED' }),
      }),
      '/',
      board,
    )!;
    expect(facts[0]).toMatchObject({
      prNumber: 1,
      taskId: 'AISDLC-1',
      docsOnly: true,
      autoMergeArmed: true,
      draft: true,
    });
    expect(facts[0]!.checks).toHaveLength(1);
    expect(facts[1]).toMatchObject({ prNumber: 2, docsOnly: false, checks: [] });
    expect(facts.find((f) => f.prNumber === 77)).toMatchObject({ merged: true });
  });
});

describe('gatherFacts trust filter', () => {
  const pr = (over: Record<string, unknown>) => ({
    number: 5,
    title: 'feat: x (AISDLC-9)',
    headRefName: 'ai-sdlc/aisdlc-9-x',
    isCrossRepository: false,
    author: { login: 'me' },
    ...over,
  });
  const run =
    (list: unknown[]): CommandRunner =>
    (_f, args) => {
      if (args[0] === 'api') return { status: 0, stdout: 'me', stderr: '' };
      if (args[1] === 'list') return { status: 0, stdout: JSON.stringify(list), stderr: '' };
      return { status: 0, stdout: '{}', stderr: '' };
    };
  const done = (prNumber: number, prUrl?: string) =>
    writeVerdict(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-9',
      outcome: 'success',
      prNumber,
      ...(prUrl ? { prUrl } : {}),
      completedAt: '2026-10-14T00:00:00.000Z',
    } as never);

  it('skips cross-repository PRs and PRs with no recorded cross-repo flag', () => {
    done(5);
    const facts = gatherFacts(
      run([pr({ isCrossRepository: true }), pr({ number: 6, isCrossRepository: undefined })]),
      '/',
      board,
    )!;
    expect(facts).toEqual([]);
  });

  it('skips authors outside the allow-list for task and docs PRs', () => {
    done(5);
    const facts = gatherFacts(
      run([
        pr({ author: { login: 'mallory' } }),
        pr({
          number: 7,
          title: 'chore(docs): file x',
          headRefName: 'ai-sdlc/file-x',
          author: { login: 'mallory' },
        }),
      ]),
      '/',
      board,
    )!;
    // AISDLC-1091: not dropped, an unowned row with the reason.
    expect(facts.map((f) => f.unownedReason)).toEqual([
      expect.stringContaining('mallory'),
      expect.stringContaining('mallory'),
    ]);
  });

  it('owns a task PR through its branch even when the verdict lacks the PR (AISDLC-1091)', () => {
    const facts = gatherFacts(run([pr({})]), '/', board)!;
    expect(facts.map((f) => [f.prNumber, f.taskId, f.unownedReason])).toEqual([
      [5, 'AISDLC-9', undefined],
    ]);
    done(5);
    expect(gatherFacts(run([pr({})]), '/', board)!.map((f) => f.prNumber)).toEqual([5]);
  });

  it('keeps dependabot PRs as the deps kind and flags chore branches with no lane', () => {
    const facts = gatherFacts(
      run([
        pr({
          number: 20,
          title: 'Bump x',
          headRefName: 'dependabot/npm/x-1',
          author: { login: 'app/dependabot' },
        }),
        pr({ number: 21, title: 'chore: pin sync', headRefName: 'chore/pin-sync' }),
      ]),
      '/',
      board,
    )!;
    expect(facts[0]).toMatchObject({ prNumber: 20, taskId: '' });
    expect(facts[0]!.unownedReason).toBeUndefined();
    expect(facts[1]!.unownedReason).toContain('chore/pin-sync');
  });

  it('unowned PRs get the planner with a reason, never none (AISDLC-1091)', () => {
    const d = decide({ prNumber: 1, taskId: '', unownedReason: 'no lane', draft: true });
    expect(d).toMatchObject({ action: 'route-to-planner', note: 'unowned: no lane' });
  });

  it('names the write-manifest repair for a draft with no manifest and no verdict (AISDLC-1508)', () => {
    const d = decide({
      prNumber: 77,
      taskId: 'AISDLC-9',
      draft: true,
      unownedReason: 'draft task PR with no live manifest on the board and no done verdict',
    });
    expect(d.action).toBe('route-to-planner');
    expect(d.note).toContain('cli-dispatch write-manifest --task-id AISDLC-9 --from-pr 77');
    expect(d.note).toContain('no role guard');
    expect(d.note).toContain('no queued manifest');
  });

  it('names the re-branch repair for a branch with no task id (AISDLC-1508)', () => {
    const d = decide({
      prNumber: 78,
      taskId: '',
      unownedReason:
        'branch "x" names no task id and is not a docs-lane branch, so no source kind can land it',
    });
    expect(d.note).toContain('file a task and push the work on a `<type>/<task-id>-...` branch');
    expect(d.note).toContain('operator lands it by hand');
  });

  it('classifies ai-sdlc/mcp-envelope-* as envelope and arms it with no planner routing (AISDLC-1548)', () => {
    const green = {
      prNumber: 3396,
      taskId: '',
      headBranch: 'ai-sdlc/mcp-envelope-0.51.0',
      draft: false,
      mergeStateStatus: 'CLEAN',
      autoMergeArmed: false,
      checks: [{ name: 'ci', conclusion: 'success' as const }],
    };
    expect(decide(green)).toMatchObject({ kind: 'envelope', action: 'arm' });
    expect(decide({ ...green, mergeStateStatus: 'BLOCKED' }).action).toBe('route-to-planner');
    const ctx = {
      pr: 3396,
      taskId: '',
      kind: 'envelope' as const,
      action: 'arm',
      state: 'no-match' as const,
      boardDir: '/b',
    };
    const args = actionCommands(ctx, '/bin')![0]!.args;
    expect(args).toContain('envelope');
    expect(args).toContain('--arm');
  });

  it('arms a green dependabot PR with the deps source kind and updates a BEHIND one', () => {
    const green = {
      prNumber: 20,
      taskId: '',
      headBranch: 'dependabot/npm/x',
      draft: false,
      mergeStateStatus: 'CLEAN',
      autoMergeArmed: false,
      checks: [{ name: 'ci', conclusion: 'success' as const }],
    };
    expect(decide(green)).toMatchObject({ kind: 'deps', action: 'arm' });
    const ctx = {
      pr: 20,
      taskId: '',
      kind: 'deps' as const,
      action: 'arm',
      state: 'no-match' as const,
      boardDir: '/b',
    };
    expect(actionCommands(ctx, '/bin')![0]!.args).toContain('deps');
    expect(decide({ ...green, mergeStateStatus: 'BEHIND' }).action).toBe('update-branch');
    expect(actionCommands({ ...ctx, action: 'update-branch' }, '/bin')![0]!.args).toEqual([
      'pr',
      'update-branch',
      '20',
    ]);
  });

  it('a draft of a done task that is green is flipped by the reconciler alone', () => {
    const f = {
      prNumber: 24,
      taskId: 'AISDLC-9',
      headBranch: 'ai-sdlc/aisdlc-9-x',
      draft: true,
      executorDead: true,
      approvedVerdict: true,
      mergeStateStatus: 'CLEAN',
      checks: [{ name: 'ci', conclusion: 'success' as const }],
    };
    expect(decide(f).action).toBe('flip-ready-takeover');
    expect(decide({ ...f, draft: false })).toMatchObject({ action: 'arm' });
  });

  it('re-arms a green CLEAN ready task PR whose auto-merge GitHub dropped (AISDLC-1097)', () => {
    expect(decide(taskPr({ autoMergeArmed: false }))).toMatchObject({ action: 'arm' });
    expect(decide(taskPr({ autoMergeArmed: true })).action).toBe('none');
  });

  it('owns a draft of a done task and flags a draft with no claim and no verdict', () => {
    done(5);
    const doneFacts = gatherFacts(run([pr({ isDraft: true })]), '/', board)!;
    expect(doneFacts[0]).toMatchObject({ executorDead: true, approvedVerdict: true });
    const orphan = gatherFacts(
      run([
        pr({
          number: 9,
          title: 'feat: y (AISDLC-77)',
          headRefName: 'ai-sdlc/aisdlc-77-y',
          isDraft: true,
        }),
      ]),
      '/',
      board,
    )!;
    expect(orphan[0]!.unownedReason).toContain('draft task PR');
  });

  describe('draft task PR with a failed verdict (AISDLC-1139)', () => {
    const orphanRun = () =>
      run([
        pr({
          number: 9,
          title: 'feat: y (AISDLC-77)',
          headRefName: 'ai-sdlc/aisdlc-77-y',
          isDraft: true,
        }),
      ]);
    const failed = (extra: Record<string, unknown>) =>
      writeVerdict(board, {
        schemaVersion: 'v1',
        taskId: 'AISDLC-77',
        outcome: 'failed',
        completedAt: '2026-10-31T00:00:00.000Z',
        ...extra,
      } as never);

    it('routes an iterate-needed draft to the planner with the notes and repair (AISDLC-1656)', () => {
      writeVerdict(board, {
        schemaVersion: 'v1',
        taskId: 'AISDLC-77',
        outcome: 'iterate-needed',
        notes: `one open finding:\n${'x'.repeat(300)}`,
        completedAt: '2026-10-31T00:00:00.000Z',
      } as never);
      const facts = gatherFacts(orphanRun(), '/', board)!;
      const reason = `iteration cap hit: one open finding: ${'x'.repeat(182)}`;
      expect(facts[0]!.unownedReason).toBe(reason);
      expect(decide(facts[0]!)).toMatchObject({
        action: 'route-to-planner',
        note: `unowned: ${reason} | repair: \`cli-dispatch reenter 9 --developer-round --note-file <absolute path>\` (a file naming the open finding)`,
      });
    });

    it('keeps the no-claim reason for a draft with no verdict and no manifest (AISDLC-1656)', () => {
      const facts = gatherFacts(orphanRun(), '/', board)!;
      expect(facts[0]!.unownedReason).toBe(
        'draft task PR with no live manifest on the board and no done verdict',
      );
    });

    it('reports the iteration cap even when the verdict has no notes (AISDLC-1656)', () => {
      writeVerdict(board, {
        schemaVersion: 'v1',
        taskId: 'AISDLC-77',
        outcome: 'iterate-needed',
        completedAt: '2026-10-31T00:00:00.000Z',
      } as never);
      const facts = gatherFacts(orphanRun(), '/', board)!;
      expect(facts[0]!.unownedReason).toBe('iteration cap hit: ');
    });

    it('reclaims a draft whose failed verdict records a signed attestation', () => {
      failed({ signedAt: '2026-10-31T00:00:00.000Z' });
      const facts = gatherFacts(orphanRun(), '/', board)!;
      expect(facts[0]!.unownedReason).toBeUndefined();
      expect(facts[0]!.reclaimable).toBe(true);
      expect(decide(facts[0]!).action).toBe('rewrite-manifest');
      expect(decide({ ...facts[0]!, manifestState: 'queue' }).action).toBe('push-only-reenter');
    });

    it('keeps an unapproved failed verdict and no verdict routed to the planner', () => {
      failed({});
      const noApproval = gatherFacts(orphanRun(), '/', board)!;
      expect(noApproval[0]!.unownedReason).toContain('draft task PR');
      expect(decide(noApproval[0]!)).toMatchObject({
        action: 'route-to-planner',
        note: expect.stringContaining('no done verdict'),
      });
    });

    it('routes a twice-failed push-only reenter on the same head to the planner', () => {
      const f: ReconcilePr = {
        prNumber: 9,
        taskId: 'AISDLC-77',
        headBranch: 'ai-sdlc/aisdlc-77-y',
        headSha: 'H',
        draft: true,
        reclaimable: true,
        manifestState: 'queue',
        checks: [],
      };
      const record = {
        pr: 9,
        kind: 'task',
        owner: 'x',
        state: 'pending',
        action: 'none',
        history: [{ ts: 't', state: 'pending', action: 'push-only-reenter', headSha: 'H' }],
      } as unknown as LandingRecord;
      expect(decide(f, record)).toMatchObject({
        action: 'route-to-planner',
        note: 'push-only-reenter@H x2',
      });
    });

    it('waits when the last pass already ran push-only reenter on this head', () => {
      const f: ReconcilePr = {
        prNumber: 9,
        taskId: 'AISDLC-77',
        headBranch: 'ai-sdlc/aisdlc-77-y',
        headSha: 'H',
        draft: true,
        reclaimable: true,
        manifestState: 'queue',
        checks: [],
      };
      const record = {
        pr: 9,
        kind: 'task',
        owner: 'x',
        state: 'pending',
        action: 'push-only-reenter',
        history: [{ ts: 't', state: 'pending', action: 'push-only-reenter', headSha: 'H' }],
      } as unknown as LandingRecord;
      expect(decide(f, record).action).toBe('none');
    });

    it('runs reenter with --push-only', () => {
      const cmds = actionCommands(
        {
          pr: 9,
          taskId: 'AISDLC-77',
          kind: 'task',
          action: 'push-only-reenter',
          state: 'pending',
          boardDir: board,
        },
        '/bin',
      );
      expect(cmds![0]!.args).toEqual(expect.arrayContaining(['reenter', '9', '--push-only']));
    });
  });

  it('keeps allowed docs PRs and same-repo release PRs', () => {
    const facts = gatherFacts(
      run([
        pr({ number: 7, title: 'chore(docs): file x', headRefName: 'ai-sdlc/file-x' }),
        pr({
          number: 9,
          title: 'chore: release main',
          headRefName: 'release-please--x',
          author: {},
        }),
      ]),
      '/',
      board,
    )!;
    expect(facts.map((f) => f.prNumber)).toEqual([7, 9]);
  });

  it('prBelongsToTask keeps the tie through a landing record after the verdict moved', () => {
    mkdirSync(path.join(board, 'landing'), { recursive: true });
    writeFileSync(
      path.join(board, 'landing', '5.json'),
      JSON.stringify({ pr: 5, kind: 'task', taskId: 'AISDLC-9' }),
    );
    expect(prBelongsToTask(board, 'AISDLC-9', 5, 'b', [])).toBe(true);
    expect(prBelongsToTask(board, 'AISDLC-8', 5, 'b', [])).toBe(false);
  });

  it('prBelongsToTask accepts a verdict url or an inflight branch', () => {
    expect(
      prBelongsToTask(board, 'AISDLC-9', 5, 'b', [
        { taskId: 'AISDLC-9', prUrl: 'https://x/pull/5' },
      ]),
    ).toBe(true);
    expect(prBelongsToTask(board, 'AISDLC-9', 5, 'b', [{ taskId: 'AISDLC-8', prNumber: 5 }])).toBe(
      false,
    );
  });

  it('prBelongsToTask accepts an inflight resume PR number or branch', () => {
    mkdirSync(path.join(board, 'inflight'), { recursive: true });
    writeFileSync(
      path.join(board, 'inflight', 'AISDLC-9.dispatch.json'),
      JSON.stringify({
        taskId: 'AISDLC-9',
        branch: 'ai-sdlc/aisdlc-9-x',
        resume: { prNumber: 12 },
      }),
    );
    expect(prBelongsToTask(board, 'AISDLC-9', 12, 'zzz', [])).toBe(true);
    expect(prBelongsToTask(board, 'AISDLC-9', 13, 'ai-sdlc/aisdlc-9-x', [])).toBe(true);
    expect(prBelongsToTask(board, 'AISDLC-9', 13, 'evil', [])).toBe(false);
  });

  it('allowedAuthors prefers the env list', () => {
    const r = run([]);
    expect([...allowedAuthors(r, '/', { AI_SDLC_RECONCILE_AUTHORS: ' A, b ' })!]).toEqual([
      'a',
      'b',
    ]);
    expect([...allowedAuthors(r, '/', {})!]).toEqual(['me']);
    const bad: CommandRunner = () => ({ status: 1, stdout: '', stderr: '' });
    expect(allowedAuthors(bad, '/', {})).toBeUndefined();
  });
});

describe('rerun is run-id based (AISDLC-945)', () => {
  const ctx: ActionContext = {
    pr: 3,
    taskId: 'AISDLC-1',
    kind: 'task',
    action: 'retrigger-once',
    state: 'pending',
    headSha: 'sha',
    boardDir: '/b',
  };
  const stub = (listOut: string) => {
    const calls: string[][] = [];
    const runner = ((_f: string, args: string[]) => {
      calls.push(args);
      return { status: 0, stdout: args[1] === 'list' ? listOut : '', stderr: '' };
    }) as unknown as Parameters<typeof commandExecutor>[0];
    return { calls, result: commandExecutor(runner, '/cwd', '/bin')(ctx) };
  };

  const newest = (status: string, conclusion: string) =>
    JSON.stringify({ databaseId: 777, status, conclusion });

  it.each(['cancelled', 'failure'])('reruns a newest run that ended %s', (conclusion) => {
    const { calls, result } = stub(newest('completed', conclusion));
    expect(result).toEqual({ ran: true });
    expect(calls[0]).toContain('databaseId,status,conclusion');
    expect(calls[1]).toEqual(['run', 'rerun', '777', '--failed']);
  });

  it.each([
    ['queued', ''],
    ['in_progress', ''],
    ['completed', 'success'],
  ])('starts no rerun while the newest run is %s %s (AISDLC-1966)', (status, conclusion) => {
    const { calls, result } = stub(newest(status, conclusion));
    expect(result).toEqual({ ran: false, note: 'gate run needs no rerun' });
    expect(calls).toHaveLength(1);
  });

  it('counts no failed attempt for a skipped rerun (AISDLC-1966)', () => {
    const runner = ((_f: string, args: string[]) => {
      if (args[1] === 'rerun') throw new Error('no rerun expected');
      return { status: 0, stdout: newest('in_progress', ''), stderr: '' };
    }) as unknown as Parameters<typeof commandExecutor>[0];
    const report = reconcile([taskPr({ checks: [{ name: 'Lint', conclusion: 'cancelled' }] })], {
      boardDir: board,
      execute: commandExecutor(runner, '/cwd', '/bin'),
      now: fixedNow,
    });
    expect(report.records[0]!.action).toBe('retrigger-once');
    expect(report.records[0]!.actionFailed).toBeUndefined();
    expect(report.records[0]!.failedAttempts).toBeUndefined();
  });

  it('returns a note, not a failure, when no gate run exists for the head', () => {
    const { calls, result } = stub('null\n');
    expect(result).toEqual({ ran: false, note: 'no gate run for head' });
    expect(calls).toHaveLength(1);
  });
});

describe('rate-limited wait-and-rerun (AISDLC-926)', () => {
  const limited = (over: Partial<ReconcilePr> = {}) =>
    taskPr({
      checks: [
        {
          name: 'ai-sdlc/pr-ready',
          conclusion: 'failure',
          summary: 'API rate limit exceeded for installation',
        },
      ],
      ...over,
    });
  const at = (iso: string) => () => new Date(iso);

  it('waits first: no action, no manifest, summary shows count and reset', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const report = reconcile([limited()], { boardDir: board, execute, now: fixedNow });
    expect(execute).not.toHaveBeenCalled();
    expect(report.records[0]!.state).toBe('rate-limited');
    expect(report.records[0]!.rateLimitResetAt).toBe('2026-10-14T01:00:00.000Z');
    expect(summariseLanding(board)).toContain('rate-limited: 1 (reset 2026-10-14T01:00:00.000Z)');
  });

  it('reruns once per head sha after the reset, never before', () => {
    const execute = vi.fn(() => ({ ran: true }));
    reconcile([limited()], { boardDir: board, execute, now: fixedNow });
    reconcile([limited()], { boardDir: board, execute, now: at('2026-10-14T00:30:00.000Z') });
    expect(execute).not.toHaveBeenCalled();
    reconcile([limited()], { boardDir: board, execute, now: at('2026-10-14T01:05:00.000Z') });
    expect(execute).toHaveBeenCalledTimes(1);
    const ctx = (execute.mock.calls[0] as unknown as [ActionContext])[0];
    expect(ctx.action).toBe('rerun-rate-limited');
    expect(actionCommands(ctx, '/bin')![1]!.args).toEqual(['run', 'rerun', '{runId}', '--failed']);
    reconcile([limited()], { boardDir: board, execute, now: at('2026-10-14T03:00:00.000Z') });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(readLanding(board, 10)!.rerunHeadSha).toBe('abc123');
  });

  it('a new head sha gets its own rerun', () => {
    const execute = vi.fn(() => ({ ran: true }));
    reconcile([limited()], { boardDir: board, execute, now: fixedNow });
    reconcile([limited()], { boardDir: board, execute, now: at('2026-10-14T01:05:00.000Z') });
    reconcile([limited({ headSha: 'new999' })], {
      boardDir: board,
      execute,
      now: at('2026-10-14T02:00:00.000Z'),
    });
    reconcile([limited({ headSha: 'new999' })], {
      boardDir: board,
      execute,
      now: at('2026-10-14T03:05:00.000Z'),
    });
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe('route-to-planner dedupe (AISDLC-924)', () => {
  const gate = (summary: string) => [
    { name: 'ai-sdlc/pr-ready', conclusion: 'failure' as const, summary },
  ];
  const failing = (over: Partial<ReconcilePr> = {}) =>
    docsPr({ checks: gate('Build and Test failed'), ...over });
  const run = (pr: ReconcilePr) =>
    reconcile([pr], { boardDir: board, execute: () => ({ ran: false }), now: fixedNow });
  const routed = (r: ReturnType<typeof run>) =>
    r.acted.filter((a) => a.action === 'route-to-planner').length;

  it('sends the first report and suppresses repeats of the same key', () => {
    const first = run(failing());
    expect(routed(first)).toBe(1);
    const second = run(failing());
    expect(routed(second)).toBe(0);
    expect(second.suppressed).toBe(1);
    expect(run(failing()).suppressed).toBe(1);
  });

  it('sends again on a new head sha or a new reason', () => {
    expect(routed(run(failing()))).toBe(1);
    expect(routed(run(failing({ headSha: 'new999' })))).toBe(1);
    const r = run(failing({ headSha: 'new999', checks: gate('Lint failed') }));
    expect(routed(r)).toBe(1);
  });

  it('shows the suppressed count in the next summary, once', () => {
    run(failing());
    run(failing());
    run(failing());
    expect(takeSuppressedNote(board)).toBe('planner reports suppressed: 2');
    expect(takeSuppressedNote(board)).toBe('');
  });

  it('persists on the board across a restart', () => {
    run(failing());
    const raw = readFileSync(path.join(board, 'landing', 'planner-routes.json'), 'utf-8');
    expect(JSON.parse(raw).sent).toHaveLength(1);
    // A fresh reconcile call holds no memory: only the file carries the state.
    expect(run(failing()).suppressed).toBe(1);
  });
});

describe('planner delivery (AISDLC-1190)', () => {
  const failing = () =>
    docsPr({
      checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'Build failed' }],
    });
  const run = (notifyPlanner: (t: string) => void) =>
    reconcile([failing()], {
      boardDir: board,
      execute: () => ({ ran: false }),
      now: fixedNow,
      notifyPlanner,
    });

  it('AC-1: notifies once per key', () => {
    const notify = vi.fn();
    run(notify);
    run(notify);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toContain('needs the planner');
  });

  it('AC-2: a failed send is retried on the next pass', () => {
    const notify = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('no planner');
      })
      .mockImplementation(() => undefined);
    run(notify);
    run(notify);
    run(notify);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('AC-6: keys recorded before the change are reported once', () => {
    run(() => undefined);
    const file = path.join(board, 'landing', 'planner-routes.json');
    const old = JSON.parse(readFileSync(file, 'utf-8'));
    delete old.delivered;
    writeFileSync(file, JSON.stringify(old));
    const notify = vi.fn();
    run(notify);
    run(notify);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('AC-3: a red main reaches the planner; a failed send retries', () => {
    const notify = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('x');
      })
      .mockImplementation(() => undefined);
    const pass = () =>
      reconcile([], {
        boardDir: board,
        execute: () => ({ ran: false }),
        mainHealth: { status: 'red', sha: 'abcdef1234' },
        notifyPlanner: notify,
      });
    pass();
    pass();
    pass();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1]![0]).toContain('main: RED at abcdef12');
  });
});

describe('main health (AISDLC-929)', () => {
  const runner =
    (head: string | number, runs: string | number): CommandRunner =>
    (_f, args) => {
      const v = args[0] === 'api' ? head : runs;
      return typeof v === 'number'
        ? { status: v, stdout: '', stderr: 'err' }
        : { status: 0, stdout: v, stderr: '' };
    };
  const red = JSON.stringify([{ conclusion: 'failure', url: 'https://x/runs/1' }]);

  it('reads red, green and unknown', () => {
    expect(gatherMainHealth(runner('abcdef123456\n', red), '/')).toEqual({
      status: 'red',
      sha: 'abcdef123456',
      runUrl: 'https://x/runs/1',
    });
    expect(
      gatherMainHealth(runner('abc', JSON.stringify([{ conclusion: 'success' }])), '/'),
    ).toEqual({ status: 'green', sha: 'abc' });
    expect(gatherMainHealth(runner('abc', '[]'), '/')).toEqual({ status: 'unknown', sha: 'abc' });
    expect(gatherMainHealth(runner('abc', 'nope'), '/').status).toBe('unknown');
    expect(
      gatherMainHealth(runner('abc', JSON.stringify([{ conclusion: 'cancelled' }])), '/').status,
    ).toBe('unknown');
    expect(gatherMainHealth(runner(1, red), '/').status).toBe('unknown');
    expect(gatherMainHealth(runner('', red), '/').status).toBe('unknown');
  });

  it('routes a red sha once and routes nothing for green or unknown', () => {
    const health = { status: 'red' as const, sha: 'abcdef123456', runUrl: 'https://x/runs/1' };
    const opts = { boardDir: board, execute: () => ({ ran: false }), now: fixedNow };
    const first = reconcile([], { ...opts, mainHealth: health });
    expect(first.main).toBe('main: RED at abcdef12 https://x/runs/1');
    expect(first.routed).toEqual({ action: 'route-to-planner', text: first.main });
    const again = reconcile([], { ...opts, mainHealth: health });
    expect(again.main).toBe(first.main);
    expect(again.routed).toBeUndefined();
    const next = reconcile([], { ...opts, mainHealth: { ...health, sha: '999999999999' } });
    expect(next.routed).toBeDefined();
    const green = reconcile([], { ...opts, mainHealth: { status: 'green', sha: 'a' } });
    expect(green).toMatchObject({ main: 'main: green' });
    expect(green.routed).toBeUndefined();
    const unknown = reconcile([], { ...opts, mainHealth: { status: 'unknown' } });
    expect(unknown.main).toBe('main: unknown');
    expect(unknown.routed).toBeUndefined();
    expect(reconcile([], opts).main).toBeUndefined();
  });

  it('red without a run url still routes', () => {
    const r = reconcile([], {
      boardDir: board,
      execute: () => ({ ran: false }),
      mainHealth: { status: 'red', sha: 'abcdef123456' },
    });
    expect(r.main).toBe('main: RED at abcdef12');
  });
});

describe('same-head loop guard (AISDLC-883)', () => {
  const dirty = (sha: string) => taskPr({ mergeStateStatus: 'BEHIND', headSha: sha });
  const quiet = (sha: string) => taskPr({ mergeStateStatus: 'BLOCKED', headSha: sha, checks: [] });

  it('routes a repeat of the same action on the same head to the planner, and resets on a new head', () => {
    const execute = vi.fn((_ctx: ActionContext) => ({ ran: true }));
    const rebases = () => execute.mock.calls.filter(([c]) => c.action === 'land-prep').length;
    const pass = (f: ReconcilePr) => reconcile([f], { boardDir: board, execute, now: fixedNow });

    pass(dirty('H'));
    expect(rebases()).toBe(1);
    // The same facts again are the idempotent no-op, not a repeat.
    pass(dirty('H'));
    expect(rebases()).toBe(1);

    pass(quiet('H'));
    const guarded = pass(dirty('H'));
    expect(guarded.records[0]!.action).toBe('route-to-planner');
    expect(guarded.records[0]!.note).toBe('rebase@H x2');
    expect(guarded.acted[0]!.note).toBe('rebase@H x2');
    expect(rebases()).toBe(1);

    // Stays guarded, and stable, while the head does not move.
    pass(dirty('H'));
    expect(
      readLanding(board, 10)!.history.filter((h) => h.action === 'route-to-planner'),
    ).toHaveLength(1);

    // A push to a new head allows one rebase again.
    const next = pass(dirty('H2'));
    expect(next.records[0]!.action).toBe('land-prep');
    expect(rebases()).toBe(2);
  });

  it('a larger maxSameHeadActions from config allows more same-head actions before parking', () => {
    const execute = vi.fn((_ctx: ActionContext) => ({ ran: true }));
    const rebases = () => execute.mock.calls.filter(([c]) => c.action === 'land-prep').length;
    const pass = (f: ReconcilePr) =>
      reconcile([f], { boardDir: board, execute, now: fixedNow, maxSameHeadActions: 2 });
    pass(dirty('H'));
    pass(quiet('H'));
    expect(pass(dirty('H')).records[0]!.action).toBe('land-prep');
    pass(quiet('H'));
    const parked = pass(dirty('H'));
    expect(parked.records[0]!.action).toBe('route-to-planner');
    expect(parked.records[0]!.note).toBe('rebase@H x3');
    expect(rebases()).toBe(2);
  });
});

describe('superseded close (AISDLC-1011)', () => {
  it('closes a would-be route-to-planner PR once and records it as closed-unlanded', () => {
    const f = docsPr({ checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' }] });
    const execute = vi.fn(() => ({ ran: true }));
    const closeSuperseded = vi.fn(() => 99);
    const r = reconcile([f], { boardDir: board, execute, now: fixedNow, closeSuperseded });
    expect(closeSuperseded).toHaveBeenCalledWith(20);
    expect(r.acted[0]).toMatchObject({ action: 'superseded-close', note: 'superseded by #99' });
    expect(execute).not.toHaveBeenCalled();
    expect(readLanding(board, 20)?.closedUnlanded).toBeDefined();
  });

  it('keeps route-to-planner when the closer declines, and never asks for other actions', () => {
    const failing = docsPr({ checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' }] });
    const closeSuperseded = vi.fn(() => undefined);
    const r = reconcile([failing], {
      boardDir: board,
      execute: () => ({ ran: false }),
      now: fixedNow,
      closeSuperseded,
    });
    expect(r.acted[0]?.action).toBe('route-to-planner');
    const g = docsPr({ prNumber: 21 });
    closeSuperseded.mockClear();
    reconcile([g], {
      boardDir: board,
      execute: () => ({ ran: true }),
      now: fixedNow,
      closeSuperseded,
    });
    expect(closeSuperseded).not.toHaveBeenCalled();
  });
});

describe('open PR aging sweep (AISDLC-1092)', () => {
  const red = () =>
    taskPr({ checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'x' }] });
  const at = (h: number) => () => new Date(Date.parse('2026-10-14T00:00:00.000Z') + h * 3_600_000);

  it('re-runs the action after 7h unchanged, not after 1h', () => {
    const execute = vi.fn(() => ({ ran: true }));
    reconcile([red()], { boardDir: board, execute, now: at(0) });
    reconcile([red()], { boardDir: board, execute, now: at(1) });
    expect(execute).toHaveBeenCalledTimes(1);
    reconcile([red()], { boardDir: board, execute, now: at(7) });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(readLanding(board, 10)?.agedAttempts).toBe(2);
    expect(readLanding(board, 10)?.lastActionAt).toBe(at(7)().toISOString());
  });

  it('routes one line to the planner after three attempts and stops retrying', () => {
    const execute = vi.fn(() => ({ ran: true }));
    for (const h of [0, 7, 14, 21, 28, 35]) {
      reconcile([red()], { boardDir: board, execute, now: at(h) });
    }
    expect(execute).toHaveBeenCalledTimes(3);
    const report = reconcile([red()], { boardDir: board, execute, now: at(42) });
    expect(report.acted).toHaveLength(0);
    expect(execute).toHaveBeenCalledTimes(3);
  });
});

describe('route-to-planner is not a terminal state (AISDLC-1156, DEC-0291)', () => {
  const unowned = () =>
    docsPr({
      unownedReason: 'draft task PR with no live manifest on the board and no done verdict',
    });
  const at = (iso: string) => () => new Date(iso);
  const run = (nowIso: string, extra: { stuckAfterMinutes?: number } = {}) =>
    reconcile([unowned()], {
      boardDir: board,
      execute: () => ({ ran: false }),
      now: at(nowIso),
      ...extra,
    });

  it('writes a routing record on the first route (#2282 had none)', () => {
    const r = run('2026-11-02T10:00:00.000Z');
    expect(r.acted.filter((a) => a.action === 'route-to-planner')).toHaveLength(1);
    const routes = JSON.parse(
      readFileSync(path.join(board, 'landing', 'planner-routes.json'), 'utf-8'),
    ) as { sent: string[] };
    expect(routes.sent).toHaveLength(1);
  });

  it('routes an existing unchanged record that has no routing key yet (#2282)', () => {
    run('2026-11-02T10:00:00.000Z');
    rmSync(path.join(board, 'landing', 'planner-routes.json'));
    const r = run('2026-11-02T10:01:00.000Z');
    expect(r.acted.filter((a) => a.action === 'route-to-planner')).toHaveLength(1);
    expect(r.stalls).toEqual([]);
  });

  it('re-escalates as a stall once per threshold window, not as a repeated message', () => {
    run('2026-11-02T10:00:00.000Z');
    const early = run('2026-11-02T10:30:00.000Z');
    expect(early.stalls).toEqual([]);
    expect(early.acted).toEqual([]);
    const late = run('2026-11-02T11:01:00.000Z');
    expect(late.stalls).toHaveLength(1);
    expect(late.stalls[0]).toMatchObject({ ageMinutes: 61 });
    expect(late.acted).toEqual([
      {
        pr: 20,
        action: 'route-to-planner',
        ran: false,
        note: expect.stringContaining('stalled 61 min'),
      },
    ]);
    // The window restarts: the next pass inside it stalls nothing, the one after it stalls again.
    expect(run('2026-11-02T11:30:00.000Z').stalls).toEqual([]);
    expect(run('2026-11-02T12:02:00.000Z').stalls).toHaveLength(1);
    expect(readLanding(board, 20)?.stalledRoutes).toBe(2);
  });

  it('honours stuckAfterMinutes from the options', () => {
    run('2026-11-02T10:00:00.000Z', { stuckAfterMinutes: 5 });
    expect(run('2026-11-02T10:06:00.000Z', { stuckAfterMinutes: 5 }).stalls).toHaveLength(1);
  });
});

describe('failing check on a live claim (AISDLC-1202)', () => {
  const red = [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' as const, summary: 'boom' }];

  it('does not count or act on a failure while the task is inflight with a live claim', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const errs = vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = reconcile([taskPr({ checks: red, manifestState: 'inflight' })], {
      boardDir: board,
      execute,
      now: fixedNow,
    });
    errs.mockRestore();
    expect(execute).not.toHaveBeenCalled();
    expect(report.acted).toHaveLength(0);
    expect(report.skippedFailures).toEqual([
      { pr: 10, taskId: 'AISDLC-1', reason: LIVE_CLAIM_NOTE },
    ]);
    expect(readLanding(board, 10)?.history.filter((h) => h.action === 'reenter')).toHaveLength(0);
  });

  it('does not route a no-match head to the planner while the executor is mid-round (AISDLC-1382)', () => {
    // PR #2915: the executor is live (inflight, fresh heartbeat), review has no verdict for the new head yet.
    const noVerdict = [
      {
        name: 'ai-sdlc/attestation',
        conclusion: 'failure' as const,
        summary: 'no verdict ref for this head',
      },
      { name: 'ai-sdlc/pr-ready', conclusion: 'success' as const },
    ];
    const pr = taskPr({ checks: noVerdict, manifestState: 'inflight' });
    expect(decide(taskPr({ checks: noVerdict })).action).toBe('route-to-planner');
    expect(decide(pr)).toMatchObject({ state: 'no-match', action: 'none', note: LIVE_CLAIM_NOTE });
    expect(decide({ ...pr, executorDead: true }).action).toBe('route-to-planner');
  });

  it('counts the same failure once the claim is released', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const report = reconcile([taskPr({ checks: red })], {
      boardDir: board,
      execute,
      now: fixedNow,
    });
    expect(report.skippedFailures).toHaveLength(0);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(readLanding(board, 10)?.history.filter((h) => h.action === 'reenter')).toHaveLength(1);
  });
});

describe('stale verdict-check (AISDLC-1232)', () => {
  const sha = 'a'.repeat(40);
  const red = (name: string) => ({ name, status: 'COMPLETED', conclusion: 'FAILURE' });
  const checks = (completedAt: string) => [
    { name: 'Review verdict (code PRs)', conclusion: 'failure', completedAt },
    { name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'verdict missing' },
  ];
  const listOf = (extra: Record<string, unknown> = {}) =>
    JSON.stringify([
      {
        number: 5,
        title: 'fix (AISDLC-1)',
        headRefName: 'ai-sdlc/aisdlc-1-x',
        headRefOid: sha,
        isCrossRepository: false,
        author: { login: 'me' },
        isDraft: false,
        ...extra,
      },
    ]);
  const stored = (pullRequest = 5, independenceTier: 'none' | 'isolated' = 'isolated') =>
    finalizeVerdictRecord(
      {
        verdict: 'approved',
        reviewers: ['code-reviewer', 'test-reviewer', 'security-reviewer'].map((name) => ({
          name,
          harness: 'claude-code',
          model: 'm',
          independenceTier,
          verdict: 'approved' as const,
        })),
        coverage: {
          policy: 'review-policy@builtin',
          required: ['code-reviewer', 'test-reviewer', 'security-reviewer'],
          satisfied: true,
        },
        leaves: [{ reviewer: 'code-reviewer' }],
      },
      { subject: { headSha: sha, treeSha: sha, baseSha: sha, repository: 'o/r', pullRequest } },
    );
  interface Scenario {
    ref?: boolean;
    record?: string;
    leaves?: string;
    lookupError?: boolean;
    extra?: ReturnType<typeof red>[];
    policy?: string;
    policyUnreadable?: boolean;
  }
  const gather = (s: Scenario = {}) => {
    const good = stored(5, s.policy ? 'none' : 'isolated');
    const run: CommandRunner = (file, args) => {
      const a = args.join(' ');
      const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });
      const no = { status: 1, stdout: '', stderr: 'x' };
      if (file === 'git') {
        if (args[0] === 'ls-tree') {
          if (s.policyUnreadable) return { status: 128, stdout: '', stderr: 'x' };
          return ok(s.policy ? 'blob\n' : '');
        }
        if (s.policy && a.endsWith('independence-policy.yaml')) return ok(s.policy);
        return { status: 128, stdout: '', stderr: 'x' };
      }
      if (a === 'api user --jq .login') return ok('me\n');
      if (a.startsWith('pr list')) return ok(listOf({ files: [{ path: 'src/a.ts' }] }));
      if (a.startsWith('pr view 5')) {
        return ok(
          JSON.stringify({
            statusCheckRollup: [
              {
                ...red('Review verdict (code PRs)'),
                completedAt: '2026-10-14T00:00:00Z',
              },
              { ...red('ai-sdlc/pr-ready'), description: 'verdict missing' },
              // `gh` gives a commit status no description.
              { context: 'ai-sdlc/attestation', state: 'FAILURE' },
              ...(s.extra ?? []),
            ],
          }),
        );
      }
      if (a.includes('/git/ref/')) return s.ref === false ? no : ok('refsha\n');
      // The record commit predates the failed job: its date must not matter.
      if (a.includes('/git/commits/')) return ok('2026-10-13T23:59:00Z\n');
      if (s.lookupError && a.includes('/contents/')) return no;
      if (a.includes('/contents/record.json')) return ok(s.record ?? JSON.stringify(good.record));
      if (a.includes('/contents/leaves.jsonl')) return ok(s.leaves ?? good.leavesJsonl);
      return no;
    };
    return gatherFacts(run, '/', board)!.find((f) => f.prNumber === 5)!;
  };

  it('reruns a red verdict-check once when the record is valid now, recording rerun', () => {
    const f = gather();
    expect(f.staleVerdictCheck).toBe(true);
    expect(f.staleRerunCount).toBe(0);
    expect(decide(f).state).toBe('stale-verdict-check');
    const calls: string[][] = [];
    const runner = ((_f: string, args: string[]) => {
      calls.push(args);
      return { status: 0, stdout: args[1] === 'list' ? '777\n' : '', stderr: '' };
    }) as unknown as Parameters<typeof commandExecutor>[0];
    const exec = commandExecutor(runner, '/cwd', '/bin');
    const ctx: ActionContext = {
      pr: 5,
      taskId: 'AISDLC-1',
      kind: 'task',
      action: decide(f).action,
      state: 'stale-verdict-check',
      headSha: sha,
      boardDir: board,
    };
    expect(ctx.action).toBe('rerun-stale-verdict-check');
    expect(exec(ctx)).toEqual({ ran: true });
    expect(calls[1]).toEqual(['run', 'rerun', '777', '--failed']);
    const guard = JSON.parse(
      readFileSync(path.join(board, 'landing', '5', 'reentered.json'), 'utf-8'),
    ) as { action: string; headSha: string }[];
    expect(guard).toMatchObject([{ action: 'rerun', headSha: sha }]);
    const again = gather();
    expect(again.staleRerunCount).toBe(1);
    expect(decide(again).action).toBe('route-to-planner');
  });

  it.each<[string, Scenario]>([
    ['the head has no verdict ref', { ref: false }],
    ['the record fails the schema', { record: '{}' }],
    ['the record is not JSON', { record: 'nope' }],
    ['the record is for another PR', { record: JSON.stringify(stored(6).record) }],
    ['the leaves do not match the record', { leaves: '{}\n' }],
    ['the record lookup fails', { lookupError: true }],
    ['a build check is red too', { extra: [red('Build & Test')] }],
    ['the record is below the base policy tier', { policy: 'requiredTier: isolated\n' }],
    ['the base policy cannot be read', { policyUnreadable: true }],
  ])('keeps real-failure when %s', (_name, scenario) => {
    const f = gather(scenario);
    expect(f.staleVerdictCheck).toBeUndefined();
    const d = decide(f);
    expect(d.state).toBe('real-failure');
    expect(d.action).toBe('reenter');
  });

  it('routes the second stale classification on a head to the planner', () => {
    const d = decide(
      taskPr({
        staleVerdictCheck: true,
        staleRerunCount: 1,
        checks: checks('2026-10-14T00:00:00Z') as ReconcilePr['checks'],
      }),
    );
    expect(d.action).toBe('route-to-planner');
    expect(d.note).toBe('stale-verdict-check@2');
  });
});

describe('docs site pin (AISDLC-1316)', () => {
  const runner =
    (list: string | number, view: string | number = '{}'): CommandRunner =>
    (_f, args) => {
      const v = args[1] === 'list' ? list : view;
      return typeof v === 'number'
        ? { status: v, stdout: '', stderr: 'err' }
        : { status: 0, stdout: v, stderr: '' };
    };
  const run = (conclusion: string) =>
    JSON.stringify([{ databaseId: 7, conclusion, url: 'https://x/runs/7' }]);
  const jobs = (conclusion: string) =>
    JSON.stringify({
      jobs: [
        {
          steps: [
            { name: 'Open or update the bump PR in the site repository', conclusion },
            { name: 'other' },
          ],
        },
      ],
    });
  const opts = () => ({ boardDir: board, execute: () => ({ ran: false }), now: fixedNow });

  it('reads ok, skipped, failed and unknown', () => {
    expect(gatherDocsBump(runner(run('success'), jobs('success')), '/')).toEqual({
      state: 'ok',
      runUrl: 'https://x/runs/7',
    });
    expect(gatherDocsBump(runner(run('success'), jobs('skipped')), '/').state).toBe('skipped');
    expect(gatherDocsBump(runner(run('success'), '{"jobs":[{}]}'), '/').state).toBe('ok');
    expect(gatherDocsBump(runner(run('failure')), '/')).toEqual({
      state: 'failed',
      runUrl: 'https://x/runs/7',
    });
    expect(gatherDocsBump(runner(run('cancelled')), '/').state).toBe('unknown');
    expect(gatherDocsBump(runner('[]'), '/').state).toBe('unknown');
    expect(gatherDocsBump(runner(run('success'), 1), '/').state).toBe('unknown');
  });

  it('a gh error records nothing and tells nobody', () => {
    const notify = vi.fn();
    const r = reconcile([], {
      ...opts(),
      docsBump: gatherDocsBump(runner(1), '/'),
      notifyPlanner: notify,
    });
    expect(r.docsBump).toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
    expect(readDocsSitePin(board)).toBeUndefined();
  });

  it('tells the planner once when the state changes to skipped or failed', () => {
    const notify = vi.fn();
    const base = { ...opts(), notifyPlanner: notify };
    const skipped = { state: 'skipped' as const, runUrl: 'https://x/runs/7' };
    expect(reconcile([], { ...base, docsBump: skipped }).docsBump).toContain(
      'docs site pin: skipped',
    );
    expect(readDocsSitePin(board)).toEqual(skipped);
    expect(reconcile([], { ...base, docsBump: skipped }).docsBump).toBeUndefined();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(reconcile([], { ...base, docsBump: { state: 'failed' } }).docsBump).toContain('failed');
    expect(notify).toHaveBeenCalledTimes(2);
    // back to ok records the state and sends nothing
    expect(reconcile([], { ...base, docsBump: { state: 'ok' } }).docsBump).toBeUndefined();
    expect(readDocsSitePin(board)).toEqual({ state: 'ok' });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('a failed send is not recorded, so the next pass retries', () => {
    const notify = vi.fn(() => {
      throw new Error('down');
    });
    reconcile([], { ...opts(), docsBump: { state: 'skipped' }, notifyPlanner: notify });
    expect(readDocsSitePin(board)).toBeUndefined();
  });
});

describe('heldPlannerRouteCount (AISDLC-1391)', () => {
  it('counts sent keys that were not delivered', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'held-routes-'));
    try {
      expect(heldPlannerRouteCount(dir)).toBe(0);
      mkdirSync(path.join(dir, 'landing'), { recursive: true });
      writeFileSync(
        path.join(dir, 'landing', 'planner-routes.json'),
        JSON.stringify({ sent: ['1|a|x', '2|b|y'], suppressed: 0, delivered: ['1|a|x'] }),
      );
      expect(heldPlannerRouteCount(dir)).toBe(1);
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('a filing PR that merges between ticks (AISDLC-1428)', () => {
  const runner: CommandRunner = (_f, args) => {
    if (args[0] === 'api') return { status: 0, stdout: 'me', stderr: '' };
    if (args[1] === 'list') return { status: 0, stdout: '[]', stderr: '' };
    if (args[1] === 'view' && args[2] === '13')
      return {
        status: 0,
        stdout: JSON.stringify({ state: 'MERGED', mergeCommit: { oid: 'f1c33325' } }),
        stderr: '',
      };
    return { status: 1, stdout: '', stderr: 'err' };
  };
  const seed = (record: Partial<LandingRecord>): void => {
    const file = landingPath(board, 13);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({
        pr: 13,
        taskId: 'ENT-12',
        owner: 'machine',
        state: 'no-match',
        action: 'arm',
        headSha: '032689b9',
        lastActionAt: '2026-11-25T16:56:40.669Z',
        history: [{ ts: '2026-11-25T16:56:40.669Z', state: 'no-match', action: 'arm' }],
        ...record,
      }),
    );
    for (const d of ['failed', 'blocked']) mkdirSync(path.join(board, d), { recursive: true });
    writeFileSync(
      path.join(board, 'failed', 'ENT-12.verdict.json'),
      JSON.stringify({ schemaVersion: 'v1', taskId: 'ENT-12', outcome: 'failed' }),
    );
    writeFileSync(path.join(board, 'blocked', 'ENT-12.manifest.json'), '{"taskId":"ENT-12"}');
  };
  const tick = () =>
    reconcile(gatherFacts(runner, '/', board)!, {
      boardDir: board,
      execute: () => ({ ran: true }),
      now: fixedNow,
    });
  const untouched = () => {
    const ls = (d: string) => readdirSync(path.join(board, d));
    expect(ls('failed')).toContain('ENT-12.verdict.json');
    expect(ls('blocked')).toContain('ENT-12.manifest.json');
  };

  it('keeps kind docs and the head branch, and moves no verdict or manifest', () => {
    seed({ kind: 'docs', headBranch: 'ai-sdlc/file-ent-12' });
    tick();
    const r = readLanding(board, 13)!;
    expect(r).toMatchObject({
      kind: 'docs',
      headBranch: 'ai-sdlc/file-ent-12',
      state: 'merged',
      landedSha: 'f1c33325',
    });
    untouched();
  });

  it('keeps the earlier kind when the record has no head branch', () => {
    seed({ kind: 'docs' });
    tick();
    expect(readLanding(board, 13)).toMatchObject({ kind: 'docs', state: 'merged' });
    expect(readLanding(board, 13)!.headBranch).toBeUndefined();
    untouched();
  });

  it('a task record still retires only when the task is completed on main', () => {
    seed({ kind: 'task' });
    const run = (completed: ReadonlyMap<string, string> | undefined) =>
      reconcile(gatherFacts(runner, '/', board)!, {
        boardDir: board,
        execute: () => ({ ran: true }),
        now: fixedNow,
        completedOnMain: () => completed,
      });
    run(new Map());
    untouched();
  });
});

describe('hold label (AISDLC-1386)', () => {
  const held = { held: true };
  it('takes no arm, flip or merge action on a held PR, and shows it as held', () => {
    const armable = taskPr({ autoMergeArmed: false, ...held });
    const flippable = taskPr({ draft: true, executorDead: true, approvedVerdict: true, ...held });
    const docs = docsPr(held);
    for (const f of [armable, flippable, docs]) {
      expect(decide(f)).toMatchObject({ action: 'held', ruling: 'label ai-sdlc/hold' });
    }
    // Without the label the same facts arm and flip.
    expect(decide(taskPr({ autoMergeArmed: false })).action).toBe('arm');
    expect(decide({ ...flippable, held: false }).action).toBe('flip-ready-takeover');
    // A held PR that merged anyway is still marked landed.
    expect(decide(taskPr({ merged: true, ...held })).action).toBe('mark-landed');

    const execute = vi.fn(() => ({ ran: true }));
    const report = reconcile([armable, docs], { boardDir: board, execute, now: fixedNow });
    expect(execute).not.toHaveBeenCalled();
    expect(readLanding(board, 10)).toMatchObject({ action: 'held', ruling: 'label ai-sdlc/hold' });
    expect(report.acted.map((a) => a.action)).toEqual(['held', 'held']);
  });

  it('disarms a held PR that is armed, then holds it', () => {
    const armed = taskPr({ autoMergeArmed: true, ...held });
    expect(decide(armed).action).toBe('disarm-held');
    expect(
      actionCommands(
        {
          pr: 10,
          taskId: 'AISDLC-1',
          kind: 'task',
          action: 'disarm-held',
          state: 'armed-clean',
          boardDir: board,
        },
        '/bin',
      ),
    ).toEqual([{ file: 'gh', args: ['pr', 'merge', '10', '--disable-auto'] }]);

    const execute = vi.fn((_ctx: ActionContext) => ({ ran: true }));
    reconcile([armed], { boardDir: board, execute, now: fixedNow });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]![0]).toMatchObject({ pr: 10, action: 'disarm-held' });
    // Once disarmed, the next pass only records the hold.
    reconcile([{ ...armed, autoMergeArmed: false }], { boardDir: board, execute, now: fixedNow });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(readLanding(board, 10)).toMatchObject({ action: 'held' });
  });

  it('keeps the hold date across a rebuilt record and notes a green, clean held PR (AISDLC-1529)', () => {
    const execute = vi.fn(() => ({ ran: true }));
    const pending = taskPr({ autoMergeArmed: false, ...held });
    reconcile([pending], { boardDir: board, execute, now: fixedNow });
    writeLanding(board, { ...readLanding(board, 10)!, holdUntil: '2999-01-01T00:00:00.000Z' });
    const ready = {
      ...pending,
      headSha: 'newhead',
      draft: false,
      mergeStateStatus: 'CLEAN',
      checks: [{ name: 'build', conclusion: 'success' as const }],
    };
    reconcile([ready], { boardDir: board, execute, now: fixedNow });
    expect(readLanding(board, 10)).toMatchObject({
      action: 'held',
      holdUntil: '2999-01-01T00:00:00.000Z',
      heldReady: true,
    });
  });

  it('gatherFacts requests labels and marks a PR carrying the hold label', () => {
    const calls: string[][] = [];
    const list = [
      { name: 'ai-sdlc/hold', n: 5 },
      { name: 'other', n: 6 },
    ].map(({ name, n }) => ({
      number: n,
      title: `feat: x (AISDLC-${n})`,
      headRefName: `ai-sdlc/aisdlc-${n}-x`,
      isCrossRepository: false,
      author: { login: 'me' },
      labels: [{ name }],
    }));
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'api') return { status: 0, stdout: 'me', stderr: '' };
      if (args[1] === 'list') return { status: 0, stdout: JSON.stringify(list), stderr: '' };
      return { status: 0, stdout: '{}', stderr: '' };
    };
    const facts = gatherFacts(run, '/', board)!;
    expect(calls.find((a) => a[1] === 'list')!.join(' ')).toMatch(/,labels\b/);
    expect(facts.find((f) => f.prNumber === 5)?.held).toBe(true);
    expect(facts.find((f) => f.prNumber === 6)?.held).toBeUndefined();
  });
});

describe('a PR converted back to draft is not flipped ready (AISDLC-1385)', () => {
  const listed = [
    {
      number: 205,
      title: 'feat: legal pages (AISDLC-9)',
      headRefName: 'ai-sdlc/aisdlc-9-legal',
      headRefOid: 'head205a',
      isDraft: true,
      isCrossRepository: false,
      author: { login: 'me' },
      mergeStateStatus: 'CLEAN',
    },
  ];
  const timelineCalls: string[][] = [];
  const runner =
    (timeline: { status: number; stdout: string }): CommandRunner =>
    (_f, args) => {
      if (args[0] === 'api' && String(args[2] ?? '').endsWith('/timeline')) {
        timelineCalls.push([...args]);
        return { ...timeline, stderr: '' };
      }
      if (args[0] === 'api' && String(args[2] ?? '').endsWith('/reviews')) {
        return { status: 0, stdout: '[]', stderr: '' };
      }
      if (args[0] === 'api') return { status: 0, stdout: 'me', stderr: '' };
      if (args[1] === 'list') return { status: 0, stdout: JSON.stringify(listed), stderr: '' };
      if (args[1] === 'view') {
        const rollup = [{ name: 'ai-sdlc/pr-ready', status: 'COMPLETED', conclusion: 'SUCCESS' }];
        return { status: 0, stdout: JSON.stringify({ statusCheckRollup: rollup }), stderr: '' };
      }
      return { status: 0, stdout: '{}', stderr: '' };
    };
  beforeEach(() => {
    timelineCalls.length = 0;
    writeVerdict(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-9',
      outcome: 'success',
      prNumber: 205,
      completedAt: '2026-10-14T00:00:00.000Z',
    } as never);
  });
  const tick = (run: CommandRunner, notifyPlanner?: (t: string) => void) => {
    const executed: string[] = [];
    const report = reconcile(gatherFacts(run, '/', board)!, {
      boardDir: board,
      execute: (ctx) => {
        executed.push(ctx.action);
        return { ran: true };
      },
      now: fixedNow,
      ...(notifyPlanner ? { notifyPlanner } : {}),
    });
    return { report, executed };
  };
  const converted = {
    status: 0,
    stdout: 'convert_to_draft:someone-else\nconvert_to_draft:planner-bot\n',
  };

  it('AC1: holds a green approved draft a human converted back and routes the actor', () => {
    const notify = vi.fn();
    const { report, executed } = tick(runner(converted), notify);
    expect(executed).not.toContain('flip-ready-takeover');
    expect(report.acted).toEqual([
      expect.objectContaining({ pr: 205, action: 'route-to-planner', note: DRAFT_HOLD_NOTE }),
    ]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toContain('converted to draft by planner-bot');
    expect(readLanding(board, 205)).toMatchObject({
      action: 'route-to-planner',
      failingLine: expect.stringContaining('cli-hierarchy pr-hold 205 --reason'),
    });
  });

  it('AC2: the same draft with no convert-to-draft event is still flipped', () => {
    const { executed } = tick(runner({ status: 0, stdout: '' }));
    expect(executed).toEqual(['flip-ready-takeover']);
    expect(timelineCalls).toHaveLength(1);
    expect(timelineCalls[0]).toContain('--paginate');
  });

  it('AC3: a failed timeline read does not flip', () => {
    const facts = gatherFacts(runner({ status: 1, stdout: '' }), '/', board)!;
    expect(facts[0]).toMatchObject({ draftTimelineUnread: true });
    expect(decide(facts[0]!)).toMatchObject({
      action: 'none',
      note: DRAFT_TIMELINE_UNREAD_NOTE,
    });
    const { executed, report } = tick(runner({ status: 1, stdout: '' }));
    expect(executed).toEqual([]);
    expect(report.acted).toEqual([]);
  });

  it('AC4: routes once per head sha, not every tick', () => {
    const notify = vi.fn();
    tick(runner(converted), notify);
    const second = tick(runner(converted), notify);
    tick(runner(converted), notify);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(second.report.acted.filter((a) => a.action === 'route-to-planner')).toEqual([]);
    expect(second.executed).toEqual([]);
    listed[0]!.headRefOid = 'head205b';
    try {
      tick(runner(converted), notify);
    } finally {
      listed[0]!.headRefOid = 'head205a';
    }
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('reads no timeline for a draft that is not green', () => {
    const red: CommandRunner = (f, args, o) =>
      args[1] === 'view'
        ? {
            status: 0,
            stdout: JSON.stringify({
              statusCheckRollup: [
                { name: 'ai-sdlc/pr-ready', status: 'IN_PROGRESS', conclusion: '' },
              ],
            }),
            stderr: '',
          }
        : runner(converted)(f, args, o);
    gatherFacts(red, '/', board);
    expect(timelineCalls).toEqual([]);
  });

  it('convertedToDraftOf names the last actor, undefined with none, null on a failed read', () => {
    const r =
      (status: number, stdout: string): CommandRunner =>
      () => ({
        status,
        stdout,
        stderr: '',
      });
    expect(convertedToDraftOf(r(0, 'convert_to_draft:a\nconvert_to_draft:b\n'), '/', 1)).toBe('b');
    expect(convertedToDraftOf(r(0, 'convert_to_draft:\n'), '/', 1)).toBe('unknown');
    expect(convertedToDraftOf(r(0, 'me\n'), '/', 1)).toBeUndefined();
    expect(
      convertedToDraftOf(r(0, 'convert_to_draft:a\nready_for_review:b\n'), '/', 1),
    ).toBeUndefined();
    expect(convertedToDraftOf(r(1, ''), '/', 1)).toBeNull();
  });
});

describe('review-authority hold (AISDLC-1449, DEC-0440)', () => {
  const RFC = 'spec/rfcs/RFC-0049-system-one-judgment-layer.md';
  const BASE =
    '---\nid: RFC-0049\nreviewAuthorities:\n  - { role: product, login: akillies }\n' +
    '  - { role: design, login: mohirt }\n---\n# body\n';
  // A docs-lane PR shaped like #3088: an RFC amendment on a docs/* head, green, CLEAN, unarmed.
  const amendment = (over: Partial<ReconcilePr> = {}): ReconcilePr =>
    docsPr({
      prNumber: 3088,
      title: 'docs(rfc): RFC-0049 operator-question auto-answer amendment',
      headBranch: 'docs/rfc-0049-amendment',
      headSha: 'e'.repeat(40),
      ...over,
    });

  it('routes the PR to the planner once with the refusal text and never arms it again', async () => {
    const reason = await reviewAuthorityRefusal(
      [{ path: RFC, status: 'modified' }],
      async () => BASE,
    );
    expect(reason).not.toBeNull();
    const calls: string[][] = [];
    const run: CommandRunner = (file, args) => {
      calls.push([file, ...args]);
      return { status: 1, stdout: `PR #3088 | REFUSED | ${reason}\n`, stderr: '' };
    };
    const notify = vi.fn();
    const pass = (at: string) =>
      reconcile([amendment()], {
        boardDir: board,
        execute: commandExecutor(run, '/repo', '/bin'),
        now: () => new Date(at),
        notifyPlanner: notify,
      });
    expect(decide(amendment()).action).toBe('arm');
    const r1 = pass('2026-11-26T10:00:00.000Z');
    pass('2026-11-26T10:05:00.000Z');
    pass('2026-11-26T10:20:00.000Z');
    // One arm attempt, refused by the gate; never a retry and never an arm that succeeded.
    expect(calls.filter((c) => c.includes('--arm'))).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toContain('merge by hand after they reply (DEC-0440)');
    expect(notify.mock.calls[0]![0]).toContain('design (mohirt)');
    expect(r1.acted).toEqual([
      expect.objectContaining({ pr: 3088, action: 'route-to-planner', note: AUTHORITY_HOLD_NOTE }),
    ]);
    const rec = readLanding(board, 3088)!;
    expect(rec).toMatchObject({
      action: 'route-to-planner',
      failingLine: reason,
      authorityHold: { headSha: 'e'.repeat(40), reason },
    });
    expect(rec.actionFailed).toBeUndefined();
  });

  it('a new head is evaluated by the gate again', () => {
    const calls: string[][] = [];
    const run: CommandRunner = (file, args) => {
      calls.push([file, ...args]);
      return {
        status: 1,
        stdout: 'PR #3088 | REFUSED | x — merge by hand after they reply (DEC-0440)\n',
        stderr: '',
      };
    };
    const opts = { boardDir: board, execute: commandExecutor(run, '/repo', '/bin'), now: fixedNow };
    reconcile([amendment()], opts);
    reconcile([amendment({ headSha: 'f'.repeat(40) })], opts);
    expect(calls.filter((c) => c.includes('--arm'))).toHaveLength(2);
  });

  it('an ordinary arm failure is not a hold', () => {
    expect(authorityHoldReason('PR #1 | REFUSED | checks pending\n', '')).toBeUndefined();
    expect(authorityHoldReason('', 'x merge by hand after they reply (DEC-0440)')).toBe(
      'x merge by hand after they reply (DEC-0440)',
    );
    const run: CommandRunner = () => ({
      status: 1,
      stdout: 'PR #1 | REFUSED | nope\n',
      stderr: '',
    });
    const r = commandExecutor(
      run,
      '/repo',
      '/bin',
    )({
      pr: 1,
      taskId: '',
      kind: 'docs',
      action: 'arm',
      state: 'no-match',
      headSha: 'sha',
      boardDir: board,
    });
    expect(r).toMatchObject({ ran: true, failed: true });
    expect(r.hold).toBeUndefined();
  });
});

describe('merge gate trust refusal (AISDLC-1387)', () => {
  const HEAD = 'a'.repeat(40);
  const AUTHOR_REFUSAL =
    'the head commit author "Akillies2099" is not on the spec.governance.mergeAuthors allow-list';
  const ID_REFUSAL =
    'no backlog task id (ARC-<n>[.<n>]) could be derived from head branch ' +
    '"feat/dec-0012-x" (expected ai-sdlc/<id>-...) or the PR title (trailing "(<ID>)")';
  const gate = (reason: string | null) => {
    const calls: string[][] = [];
    const run: CommandRunner = (file, args) => {
      calls.push([file, ...args]);
      return reason === null
        ? { status: 0, stdout: 'PR #10 | ARMED | eligible\n', stderr: '' }
        : { status: 1, stdout: `PR #10 | REFUSED | ${reason}\n`, stderr: '' };
    };
    return { calls, run };
  };
  const passes = (pr: (at: number) => ReconcilePr, run: CommandRunner, n: number) => {
    const notify = vi.fn();
    const reports = [];
    for (let i = 0; i < n; i++) {
      reports.push(
        reconcile([pr(i)], {
          boardDir: board,
          execute: commandExecutor(run, '/repo', '/bin'),
          now: () => new Date(Date.parse('2026-11-27T10:00:00.000Z') + i * 10 * 60_000),
          notifyPlanner: notify,
        }),
      );
    }
    return { notify, reports };
  };

  it('a head commit author off mergeAuthors is not armed and is routed once with the reason', () => {
    const { calls, run } = gate(AUTHOR_REFUSAL);
    const { notify, reports } = passes(() => taskPr({ headSha: HEAD }), run, 4);
    expect(calls.filter((c) => c.includes('--arm'))).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toContain(AUTHOR_REFUSAL);
    expect(reports[0]!.acted).toEqual([
      expect.objectContaining({ pr: 10, action: 'route-to-planner', note: TRUST_REFUSAL_NOTE }),
    ]);
    const rec = readLanding(board, 10)!;
    expect(rec).toMatchObject({
      action: 'route-to-planner',
      failingLine: AUTHOR_REFUSAL,
      note: TRUST_REFUSAL_NOTE,
      authorityHold: { headSha: HEAD, reason: AUTHOR_REFUSAL, note: TRUST_REFUSAL_NOTE },
    });
    // Never an `arm failed` record for the head: the refusal is the gate's answer, not a failure.
    expect(rec.actionFailed).toBeUndefined();
    expect(rec.history.filter((h) => h.action === 'arm')).toHaveLength(0);
  });

  it('a task-kind PR with no derivable id is not armed and is routed once with the reason', () => {
    const { calls, run } = gate(ID_REFUSAL);
    const pr = () =>
      taskPr({
        taskId: 'DEC-0012',
        title: 'docs: file DEC-0012 decision',
        headBranch: 'feat/dec-0012-x',
        headSha: HEAD,
      });
    expect(decide(pr())).toMatchObject({ kind: 'task', action: 'arm' });
    const { notify } = passes(pr, run, 3);
    expect(calls.filter((c) => c.includes('--arm'))).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toContain(ID_REFUSAL);
    expect(readLanding(board, 10)!.actionFailed).toBeUndefined();
  });

  it('a new title or a new head is evaluated by the gate again', () => {
    const { calls, run } = gate(ID_REFUSAL);
    const base = { taskId: 'DEC-0012', headBranch: 'feat/dec-0012-x', headSha: HEAD };
    const titles = ['docs: file DEC-0012', 'docs: file DEC-0012', 'docs: file DEC-0012 (ARC-56)'];
    passes((i) => taskPr({ ...base, title: titles[i]! }), run, 3);
    expect(calls.filter((c) => c.includes('--arm'))).toHaveLength(2);
    passes(() => taskPr({ ...base, title: titles[2]!, headSha: 'b'.repeat(40) }), run, 1);
    expect(calls.filter((c) => c.includes('--arm'))).toHaveLength(3);
  });

  it('an eligible PR is armed as before', () => {
    const { calls, run } = gate(null);
    const { notify, reports } = passes(() => taskPr({ headSha: HEAD }), run, 1);
    expect(calls.filter((c) => c.includes('--arm'))).toHaveLength(1);
    expect(reports[0]!.acted).toEqual([expect.objectContaining({ pr: 10, action: 'arm' })]);
    expect(notify).not.toHaveBeenCalled();
    const rec = readLanding(board, 10)!;
    expect(rec.action).toBe('arm');
    expect(rec.authorityHold).toBeUndefined();
  });

  it('a transient refusal stays a failed arm, not a trust hold', () => {
    expect(trustRefusalReason('PR #1 | REFUSED | checks pending\n', '')).toBeUndefined();
    expect(
      trustRefusalReason('', 'could not read the head commit author from GitHub — refusing'),
    ).toBeUndefined();
    expect(trustRefusalReason('', `x ${AUTHOR_REFUSAL}`)).toBe(`x ${AUTHOR_REFUSAL}`);
    const { run } = gate('could not read the PR from GitHub — refusing (fail-closed)');
    const r = commandExecutor(
      run,
      '/repo',
      '/bin',
    )({
      pr: 10,
      taskId: 'AISDLC-1',
      kind: 'task',
      action: 'arm',
      state: 'no-match',
      headSha: HEAD,
      boardDir: board,
    });
    expect(r).toMatchObject({ ran: true, failed: true });
    expect(r.hold).toBeUndefined();
  });
});

describe('conflict round starts on the first tick (AISDLC-1595)', () => {
  it('queues the executor round for a DIRTY task PR at once when no run is live', () => {
    for (const manifestState of [undefined, 'inflight' as const]) {
      const d = decide(
        taskPr({ mergeStateStatus: 'DIRTY', ...(manifestState ? { manifestState } : {}) }),
      );
      expect(d.action).toBe('queue-reentry');
    }
    const draft = decide(
      taskPr({ mergeStateStatus: 'DIRTY', draft: true, manifestState: 'inflight' }),
    );
    expect(draft.action).toBe('queue-reentry');
  });

  it('keeps land-prep for BEHIND (a clean replay carries its verdict) and the docs lane for docs', () => {
    expect(decide(taskPr({ mergeStateStatus: 'BEHIND' })).action).toBe('land-prep');
    expect(decide(docsPr({ mergeStateStatus: 'DIRTY' })).action).toBe('rebase-in-place');
  });

  it('executes it on the first reconcile pass', () => {
    const execute = vi.fn((_c: ActionContext) => ({ ran: true }));
    reconcile([taskPr({ mergeStateStatus: 'DIRTY' })], { boardDir: board, execute, now: fixedNow });
    expect(execute.mock.calls.map(([c]) => c.action)).toEqual(['queue-reentry']);
  });

  it('measures base move to round start, replaying the #3532 timeline', () => {
    // #3530 merged at 16:25:59Z; the old path pushed the rebase at 16:47:59Z (22 min).
    const moved = '2026-12-13T16:25:59Z';
    expect(conflictRoundDelayMs(moved, '2026-12-13T16:47:59Z')).toBe(22 * 60_000);
    // New path: the next tick (at most 5 min after the merge) starts the round.
    expect(conflictRoundDelayMs(moved, '2026-12-13T16:30:59Z')).toBe(5 * 60_000);
    expect(conflictRoundDelayMs(undefined, moved)).toBeUndefined();
    expect(conflictRoundDelayMs(moved, '2026-12-13T16:00:00Z')).toBeUndefined();
  });

  it('logs the delay when the round starts', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    reconcile([taskPr({ mergeStateStatus: 'DIRTY', baseMovedAt: '2026-10-13T23:55:00.000Z' })], {
      boardDir: board,
      execute: () => ({ ran: true }),
      now: fixedNow,
    });
    expect(err.mock.calls.flat().join('\n')).toMatch(
      /conflict round started, \d+s after the base moved/,
    );
    err.mockRestore();
  });
});

describe('superseded check is not repeated for an unchanged PR (AISDLC-1833)', () => {
  const failing = (headSha = 'def456') =>
    docsPr({ headSha, checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure' }] });
  const pass = (
    closeSuperseded: (pr: number) => number | 'not-superseded' | undefined,
    mainSha: string | undefined,
    headSha?: string,
  ) =>
    reconcile([failing(headSha)], {
      boardDir: board,
      execute: () => ({ ran: false }),
      now: fixedNow,
      closeSuperseded,
      mainSha: () => mainSha,
    });

  it('calls once for the same head and main, and once for each new head or main', () => {
    const close = vi.fn(() => 'not-superseded' as const);
    pass(close, 'm1');
    const second = pass(close, 'm1');
    expect(close).toHaveBeenCalledTimes(1);
    expect(second.records[0]?.action).toBe('route-to-planner');
    pass(close, 'm1', 'new-head');
    expect(close).toHaveBeenCalledTimes(2);
    pass(close, 'm2', 'new-head');
    pass(close, 'm2', 'new-head');
    expect(close).toHaveBeenCalledTimes(3);
  });

  it('does not keep a failed read, comment or close', () => {
    const close = vi.fn(() => undefined);
    pass(close, 'm1');
    pass(close, 'm1');
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('calls on every pass while main cannot be read', () => {
    const close = vi.fn(() => 'not-superseded' as const);
    pass(close, 'm1');
    pass(close, undefined);
    pass(close, undefined);
    expect(close).toHaveBeenCalledTimes(3);
  });
});

describe('the ready flip preconditions (AISDLC-1937)', () => {
  const listed = [
    {
      number: 205,
      title: 'feat: legal pages (AISDLC-9)',
      headRefName: 'ai-sdlc/aisdlc-9-legal',
      headRefOid: 'head205a',
      isDraft: true,
      isCrossRepository: false,
      author: { login: 'me' },
      mergeStateStatus: 'CLEAN',
    },
  ];
  const ready = { name: 'ai-sdlc/pr-ready', status: 'COMPLETED', conclusion: 'SUCCESS' };
  const analyze = { name: 'Analyze (go)', status: 'COMPLETED', conclusion: 'SUCCESS' };
  const approved = JSON.stringify([{ user: { login: 'r' }, state: 'APPROVED' }]);
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(path.join(os.tmpdir(), 'flip-pre-'));
    mkdirSync(path.join(repo, '.github', 'workflows'), { recursive: true });
    writeFileSync(
      path.join(repo, '.github', 'workflows', 'codeql.yml'),
      'on: [pull_request]\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/analyze@v3\n',
    );
    writeVerdict(board, {
      schemaVersion: 'v1',
      taskId: 'AISDLC-9',
      outcome: 'success',
      prNumber: 205,
      completedAt: '2026-10-14T00:00:00.000Z',
    } as never);
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  const tick = (rollup: object[], reviews: { status: number; stdout: string }) => {
    const run: CommandRunner = (_f, args) => {
      const target = String(args[2] ?? '');
      if (args[0] === 'api' && target.endsWith('/reviews')) return { ...reviews, stderr: '' };
      if (args[0] === 'api' && target.endsWith('/timeline')) {
        return { status: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'api') return { status: 0, stdout: 'me', stderr: '' };
      if (args[1] === 'list') return { status: 0, stdout: JSON.stringify(listed), stderr: '' };
      if (args[1] === 'view') {
        return { status: 0, stdout: JSON.stringify({ statusCheckRollup: rollup }), stderr: '' };
      }
      return { status: 0, stdout: '{}', stderr: '' };
    };
    const facts = gatherFacts(run, repo, board)!;
    const executed: string[] = [];
    reconcile(facts, {
      boardDir: board,
      execute: (ctx) => {
        executed.push(ctx.action);
        return { ran: true };
      },
      now: fixedNow,
    });
    return { decision: decide(facts[0]!), executed };
  };

  it.each([
    ['no CodeQL run', [ready]],
    ['only a skipped CodeQL run', [ready, { ...analyze, conclusion: 'SKIPPED' }]],
  ])('AC1: no flip with %s', (_name, rollup) => {
    const { decision, executed } = tick(rollup, { status: 0, stdout: approved });
    expect(decision).toMatchObject({ action: 'none', note: CODEQL_NOT_GREEN_NOTE });
    expect(executed).toEqual([]);
  });

  it('AC2: no flip while changes are requested', () => {
    const stdout = JSON.stringify([
      { user: { login: 'r' }, state: 'CHANGES_REQUESTED' },
      { user: { login: 'r' }, state: 'COMMENTED' },
    ]);
    const { decision, executed } = tick([ready, analyze], { status: 0, stdout });
    expect(decision).toMatchObject({ action: 'route-to-planner', note: CHANGES_REQUESTED_NOTE });
    expect(executed).not.toContain('flip-ready-takeover');
  });

  it.each([
    ['the read fails', { status: 1, stdout: '' }],
    ['the answer is not a list', { status: 0, stdout: '{"message":"x"}' }],
  ])('AC2: no flip when %s', (_name, reviews) => {
    const { decision, executed } = tick([ready, analyze], reviews);
    expect(decision).toMatchObject({ action: 'none', note: REVIEWS_UNREAD_NOTE });
    expect(executed).toEqual([]);
  });

  it('AC3: flips with green CodeQL, a success verdict and no changes requested', () => {
    const { executed } = tick([ready, analyze], { status: 0, stdout: approved });
    expect(executed).toEqual(['flip-ready-takeover']);
  });

  it('flips with no CodeQL run where pull requests start none (DEC-0290)', () => {
    rmSync(path.join(repo, '.github'), { recursive: true });
    const { executed } = tick([ready], { status: 0, stdout: '[]' });
    expect(executed).toEqual(['flip-ready-takeover']);
  });
});
