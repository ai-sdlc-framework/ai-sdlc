import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  claimNext,
  dropFinishedClaim,
  ensureBoardDirs,
  parkInflight,
  releaseInflight,
  requeueInflight,
  writeDiagnostic,
  writeManifest,
  writeVerdict,
} from '../dispatch/board.js';
import type { DispatchManifest, DispatchVerdict, VerdictOutcome } from '../dispatch/types.js';
import { gitEnv } from '@ai-sdlc/reference/log';
import { foldRuns, readRunEvents, type Run } from './record.js';

let root: string;
let board: string;
let runsDir: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'run-claim-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  runsDir = path.join(root, 'runs');
  ensureBoardDirs(board);
  vi.stubEnv('AI_SDLC_RUNS_DIR', runsDir);
  vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'sess-1');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function enqueue(taskId: string, extra: Partial<DispatchManifest> = {}): void {
  // The task file the manifest names; it lists no dependencies.
  writeFileSync(path.join(root, 'x.md'), '---\nid: X-1\ntitle: t\n---\n');
  writeManifest(board, {
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-05-20T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'x.md', verifyCommands: [] },
    ...extra,
  });
}

const claim = (taskId = 'AISDLC-1'): DispatchManifest =>
  claimNext(board, 'in-session-agent', undefined, { onlyTaskId: taskId }).manifest!;

const verdict = (
  outcome: VerdictOutcome,
  extra: Partial<DispatchVerdict> = {},
): DispatchVerdict => ({
  schemaVersion: 'v1',
  taskId: 'AISDLC-1',
  outcome,
  completedAt: new Date().toISOString(),
  workerId: 'ex1',
  ...extra,
});

const runs = (): Run[] => [...foldRuns(readRunEvents(runsDir)).values()];
const closedEvents = () => readRunEvents(runsDir).filter((e) => e.event === 'closed');

describe('a claim and its end are recorded', () => {
  it('gives one run with opened, session and closed, and a second claim names the first', () => {
    enqueue('AISDLC-1');
    const first = claim().traceId!;
    writeVerdict(board, verdict('success', { prUrl: 'https://github.com/o/r/pull/42' }));
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({
      runId: first,
      taskId: 'AISDLC-1',
      branch: 'ai-sdlc/aisdlc-1',
      sessions: [{ sessionId: 'sess-1', harness: 'claude-code', reason: 'claim' }],
      closed: { outcome: 'success', reason: 'verdict', prNumber: 42 },
    });
    const stored = JSON.parse(
      readFileSync(path.join(board, 'done', 'AISDLC-1.verdict.json'), 'utf8'),
    ) as DispatchVerdict;
    expect(stored.runId).toBe(first);

    rmSync(path.join(board, 'done', 'AISDLC-1.verdict.json'));
    enqueue('AISDLC-1');
    const second = claim().traceId!;
    expect(runs().map((r) => r.runId)).toEqual([first, second]);
    expect(runs()[1]!.previousRunId).toBe(first);
  });

  it('records the repository id and the worker, and no session for a supervisor claim', () => {
    mkdirSync(path.join(root, 'backlog'));
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, ...args], { env: gitEnv(process.env), stdio: 'ignore' });
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
    enqueue('AISDLC-1', { workerKind: 'claude-p-shell' });
    claimNext(board, 'claude-p-shell', undefined, { workerId: 'sup' });
    expect(runs()[0]).toMatchObject({ worker: 'sup', sessions: [] });
    expect(runs()[0]!.project).toMatch(/^local#[0-9a-f]{40}$/);
  });

  it.each([
    ['writeVerdict', () => writeVerdict(board, verdict('failed')), 'failed', 'verdict'],
    [
      'writeDiagnostic',
      () => writeDiagnostic(board, verdict('failed', { cause: 'stale-heartbeat' })),
      'failed',
      'stale-heartbeat',
    ],
    ['releaseInflight', () => releaseInflight(board, 'AISDLC-1'), 'released', 'released'],
    ['requeueInflight', () => requeueInflight(board, 'AISDLC-1', 1), 'requeued', 'requeued'],
    ['parkInflight', () => parkInflight(board, 'AISDLC-1', 'DEC-1'), 'parked', 'parked'],
    ['dropFinishedClaim', () => dropFinishedClaim(board, 'AISDLC-1'), 'finished', 'finished'],
  ])('%s writes one closed event', (_name, end, outcome, reason) => {
    enqueue('AISDLC-1');
    const runId = claim().traceId;
    end();
    expect(closedEvents()).toMatchObject([{ runId, outcome, reason }]);
  });

  it('keeps free text out of the closed reason', () => {
    enqueue('AISDLC-1');
    claim();
    writeVerdict(board, verdict('failed', { cause: 'the model said: secret', notes: 'secret' }));
    expect(closedEvents()).toMatchObject([{ reason: 'verdict' }]);
  });

  it('closes with the verdict of this run when the finished claim is dropped', () => {
    enqueue('AISDLC-1');
    const runId = claim().traceId!;
    writeFileSync(
      path.join(board, 'done', 'AISDLC-1.verdict.json'),
      JSON.stringify(verdict('success', { runId, prNumber: 7 })),
    );
    dropFinishedClaim(board, 'AISDLC-1');
    expect(closedEvents()).toMatchObject([{ outcome: 'success', prNumber: 7 }]);
  });

  it('ignores the verdict of another run when the finished claim is dropped', () => {
    enqueue('AISDLC-1');
    const runId = claim().traceId;
    writeFileSync(
      path.join(board, 'done', 'AISDLC-1.verdict.json'),
      JSON.stringify(verdict('success', { runId: 'c'.repeat(32), prNumber: 7 })),
    );
    dropFinishedClaim(board, 'AISDLC-1');
    const [closed] = closedEvents();
    expect(closed).toMatchObject({ runId, outcome: 'finished', reason: 'finished' });
    expect(closed).not.toHaveProperty('prNumber');
  });

  it('writes no closed event on iterate-needed until the release, which keeps that outcome', () => {
    enqueue('AISDLC-1');
    claim();
    writeVerdict(board, verdict('iterate-needed'));
    expect(closedEvents()).toEqual([]);
    releaseInflight(board, 'AISDLC-1');
    expect(closedEvents()).toMatchObject([{ outcome: 'iterate-needed', reason: 'released' }]);
    // The next claim of the same manifest is a new run without that outcome.
    claim();
    releaseInflight(board, 'AISDLC-1');
    expect(closedEvents()[1]).toMatchObject({ outcome: 'released' });
  });

  it('leaves no run for a claim handed back after a group race', () => {
    enqueue('AISDLC-2', { sequenceGroup: 'g' });
    const result = claimNext(board, 'in-session-agent', undefined, {
      beforeClaimRename: () =>
        writeFileSync(
          path.join(board, 'inflight', 'AISDLC-1.dispatch.json'),
          JSON.stringify({ taskId: 'AISDLC-1', sequenceGroup: 'g' }),
        ),
    });
    expect(result.claimed).toBe(false);
    expect(readRunEvents(runsDir)).toEqual([]);
  });

  it('claims and writes verdicts when the folder cannot be written', () => {
    writeFileSync(runsDir, 'not a folder');
    enqueue('AISDLC-1');
    expect(claim().traceId).toBeDefined();
    expect(() => writeVerdict(board, verdict('success'))).not.toThrow();
  });

  it('holds ids, times, paths and outcomes only', () => {
    enqueue('AISDLC-1');
    claim();
    writeVerdict(board, verdict('success', { notes: 'a reply' }));
    const keys = new Set(readRunEvents(runsDir).flatMap((e) => Object.keys(e)));
    const allowed = new Set([
      ...['v', 'ts', 'event', 'runId', 'taskId', 'project', 'previousRunId', 'worker', 'branch'],
      ...['sessionId', 'harness', 'transcript', 'reason', 'outcome', 'prNumber'],
    ]);
    expect([...keys].filter((k) => !allowed.has(k))).toEqual([]);
  });
});
