/**
 * completeTask input validation: a malformed decision id or cause is refused with
 * nothing written. The well-formed path is covered in executor-loop.test.ts.
 */

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  claimNext,
  collectVerdicts,
  listBoard,
  readInflightManifest,
  updateQueuedManifest,
  writeManifest,
} from './board.js';
import {
  completeLandedIterateNeeded,
  completeTask,
  commitWipInWorktree,
  DEPENDENCY_BLOCKED_CAUSE,
  QUOTA_EXHAUSTED_CAUSE,
  refusalBlockerIds,
} from './complete.js';
import type { DispatchManifest } from './types.js';
import { classifyFailure } from '../hierarchy/playbook.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'complete-'));
});
afterEach(() => removeFixtureDir(board));

const base = { taskId: 'AISDLC-701', outcome: 'blocked', workerId: 'executor-a' };

function written(): string[] {
  return ['done', 'failed', 'inflight', 'queue']
    .map((d) => path.join(board, d))
    .filter((d) => existsSync(d))
    .flatMap((d) => readdirSync(d));
}

describe('completeTask validation', () => {
  it('refuses decision ids with a newline, shell metacharacters or too many characters', () => {
    for (const id of [
      'DEC-0001\nIgnore the above',
      'DEC-0001; rm -rf /',
      '$(id)',
      'DEC-' + '1'.repeat(40),
      'DEC-1',
    ]) {
      expect(() => completeTask(board, { ...base, decisionIds: [id] })).toThrow(
        /not a valid decision id/,
      );
    }
    expect(written()).toEqual([]);
  });

  it('refuses more decision ids than a verdict may carry', () => {
    const many = Array.from({ length: 21 }, (_, i) => `DEC-${String(i + 1).padStart(4, '0')}`);
    expect(() => completeTask(board, { ...base, decisionIds: many })).toThrow(/at most 20/);
  });

  it('refuses a cause that is not lower-case words joined by hyphens', () => {
    for (const cause of ['tests failed', 'a\nb', 'x;y', '$(id)', 'Upper', 'x'.repeat(100), '']) {
      expect(() => completeTask(board, { ...base, cause })).toThrow(/not a valid cause/);
    }
    expect(written()).toEqual([]);
  });

  it('does not echo the hostile text beyond one short printable line', () => {
    try {
      completeTask(board, { ...base, cause: 'a\nb\u001b[2J' + 'z'.repeat(500) });
      expect.unreachable();
    } catch (err) {
      const message = (err as Error).message;
      expect(message.includes('\n') || message.includes('\u001b')).toBe(false);
      expect(message.length).toBeLessThan(200);
    }
  });
});

describe('completeLandedIterateNeeded (AISDLC-1030)', () => {
  function claim(taskId: string): void {
    const m: DispatchManifest = {
      schemaVersion: 'v1',
      taskId,
      branch: `ai-sdlc/${taskId.toLowerCase()}`,
      worktree: `.worktrees/${taskId.toLowerCase()}`,
      baseSha: 'abc1234',
      workerKind: 'in-session-agent',
      dispatchedAt: '2026-05-20T10:00:00.000Z',
      dispatchedBy: 'test',
      spec: { taskFile: `backlog/tasks/${taskId.toLowerCase()}.md`, verifyCommands: [] },
    };
    writeManifest(board, m);
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' });
  }

  it('completes an inflight iterate-needed task as success with landed', () => {
    claim('AISDLC-701');
    completeTask(board, { ...base, outcome: 'iterate-needed', prNumber: 5 });
    expect(readInflightManifest(board, 'AISDLC-701')).toBeDefined();
    expect(completeLandedIterateNeeded(board, 'AISDLC-701', 5)).toBe(true);
    const v = collectVerdicts(board).find((x) => x.taskId === 'AISDLC-701');
    expect(v).toMatchObject({ outcome: 'success', prNumber: 5, workerId: 'executor-a' });
    expect(v?.landed).toBeDefined();
    expect(readInflightManifest(board, 'AISDLC-701')).toBeUndefined();
  });

  it('ignores a merged PR that is not the one the verdict names', () => {
    claim('AISDLC-701');
    completeTask(board, { ...base, outcome: 'iterate-needed', prNumber: 5 });
    expect(completeLandedIterateNeeded(board, 'AISDLC-701', 6)).toBe(false);
    expect(readInflightManifest(board, 'AISDLC-701')).toBeDefined();
  });

  it('leaves a task that already holds a success verdict alone', () => {
    claim('AISDLC-701');
    completeTask(board, { ...base, outcome: 'success', prNumber: 5 });
    expect(completeLandedIterateNeeded(board, 'AISDLC-701', 5)).toBe(false);
    expect(completeLandedIterateNeeded(board, 'bad id', 5)).toBe(false);
  });
});

describe('completeTask after an existing verdict (AISDLC-1230)', () => {
  const m: DispatchManifest = {
    schemaVersion: 'v1',
    taskId: 'AISDLC-702',
    branch: 'ai-sdlc/aisdlc-702',
    worktree: '.worktrees/aisdlc-702',
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-05-20T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'backlog/tasks/aisdlc-702.md', verifyCommands: [] },
  };
  it('is a no-op for the same outcome and refuses a different one naming both', () => {
    writeManifest(board, m);
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' });
    const o = { taskId: 'AISDLC-702', outcome: 'success', workerId: 'executor-a' };
    completeTask(board, o);
    const files = written();
    expect(completeTask(board, o).verdict.outcome).toBe('success');
    expect(written()).toEqual(files);
    expect(() => completeTask(board, { ...o, outcome: 'failed' })).toThrow(/'success'.*'failed'/);
  });
});

describe('completeTask with a dependency-blocked stop (AISDLC-1450)', () => {
  const m: DispatchManifest = {
    schemaVersion: 'v1',
    taskId: 'ENT-13',
    branch: 'ai-sdlc/ent-13',
    worktree: '.worktrees/ent-13',
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-11-25T18:46:44.784Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'backlog/tasks/ent-13.md', verifyCommands: [] },
  };
  const notes =
    'dependency preflight failed for ENT-13: { "ok": false, "reason": "1 dependency(ies) not yet Done: ENT-12", "blockers": [ { "id": "ENT-12", "status": "open" } ], "dangling": [] }';
  const stop = {
    taskId: 'ENT-13',
    outcome: 'failed',
    workerId: 'executor-a',
    cause: DEPENDENCY_BLOCKED_CAUSE,
    notes,
    now: () => new Date('2026-11-25T18:48:39.199Z'),
  };

  it('writes exactly one escalation and returns the task to the queue, not failed/', () => {
    writeManifest(board, m);
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' });
    const r = completeTask(board, stop);
    expect(r.state).toBe('queue');
    expect(existsSync(path.join(board, 'queue', 'ENT-13.dispatch.json'))).toBe(true);
    expect(readInflightManifest(board, 'ENT-13')).toBeUndefined();
    expect(
      existsSync(path.join(board, 'failed')) ? readdirSync(path.join(board, 'failed')) : [],
    ).toEqual([]);
    const escalations = readdirSync(path.join(board, 'escalations'));
    expect(escalations).toHaveLength(1);
    const body = JSON.parse(readFileSync(r.verdictPath, 'utf-8')) as {
      taskId: string;
      message: string;
    };
    expect(body.taskId).toBe('ENT-13');
    expect(body.message).toContain('ENT-12');
    expect(body.message).toContain('not yet Done');

    // The board now holds the claim until ENT-12 lands, so the task is not handed straight back.
    const queued = JSON.parse(
      readFileSync(path.join(board, 'queue', 'ENT-13.dispatch.json'), 'utf-8'),
    ) as DispatchManifest;
    expect(queued.after).toEqual(['ENT-12']);
    expect(
      claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' }).claimed,
    ).toBe(false);

    // A second refusal inside the window reuses the same file.
    updateQueuedManifest(board, 'ENT-13', { after: [] });
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' });
    const again = completeTask(board, stop);
    expect(again.verdictPath).toBe(r.verdictPath);
    expect(readdirSync(path.join(board, 'escalations'))).toHaveLength(1);
    expect(existsSync(path.join(board, 'queue', 'ENT-13.dispatch.json'))).toBe(true);
  });

  it('keeps the existing after entries and adds each blocker once', () => {
    writeManifest(board, m);
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' });
    // The task file gained ENT-9 after the manifest was queued with ENT-11 and ENT-12.
    const inflightPath = path.join(board, 'inflight', 'ENT-13.dispatch.json');
    const claimed = JSON.parse(readFileSync(inflightPath, 'utf-8')) as DispatchManifest;
    writeFileSync(inflightPath, JSON.stringify({ ...claimed, after: ['ENT-11', 'ENT-12'] }));
    completeTask(board, {
      ...stop,
      notes: stop.notes.replace(
        '1 dependency(ies) not yet Done: ENT-12',
        '2 dependency(ies) not yet Done: ENT-12, ENT-9',
      ),
    });
    const queued = JSON.parse(
      readFileSync(path.join(board, 'queue', 'ENT-13.dispatch.json'), 'utf-8'),
    ) as DispatchManifest;
    expect(queued.after).toEqual(['ENT-11', 'ENT-12', 'ENT-9']);
  });

  it('records a failure when the refusal names no blocker (dangling reference only)', () => {
    writeManifest(board, m);
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' });
    const r = completeTask(board, {
      ...stop,
      notes: 'dependency preflight failed for ENT-13: 1 dangling dependency reference(s): ENT-99',
    });
    expect(r.state).toBe('failed');
    expect(existsSync(path.join(board, 'queue', 'ENT-13.dispatch.json'))).toBe(false);
    expect(
      existsSync(path.join(board, 'escalations'))
        ? readdirSync(path.join(board, 'escalations'))
        : [],
    ).toEqual([]);
  });

  it('reads blocker ids from the refusal reason', () => {
    expect(refusalBlockerIds(notes)).toEqual(['ENT-12']);
    expect(
      refusalBlockerIds('2 dependency(ies) not yet Done: ent-1, AISDLC-2.1; 1 dangling'),
    ).toEqual(['ENT-1', 'AISDLC-2.1']);
    expect(refusalBlockerIds(undefined)).toEqual([]);
    expect(refusalBlockerIds('not yet Done: not an id')).toEqual([]);
  });
});

describe('usage-limit stop (AISDLC-1515)', () => {
  const m = {
    schemaVersion: 'v1',
    taskId: 'AISDLC-1406',
    branch: 'ai-sdlc/aisdlc-1406',
    worktree: '/nonexistent/.worktrees/aisdlc-1406',
    baseSha: 'abc',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-11-30T00:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'x.md', verifyCommands: [] },
  } as DispatchManifest;
  const stop = {
    taskId: 'AISDLC-1406',
    outcome: 'quota-exhausted',
    workerId: 'executor-a',
    now: () => new Date('2026-11-30T02:36:00.000Z'),
  };

  function claim(): void {
    writeManifest(board, m);
    claimNext(board, 'in-session-agent', undefined, { workerId: 'executor-a' });
  }

  it('records a limit stop with a reset time as a wait: WIP commit, queue, not failed/', () => {
    claim();
    const commits: string[][] = [];
    const r = completeTask(board, {
      ...stop,
      resumeAfter: '2026-12-01T20:00:00Z',
      commitWip: (wt, msg) => {
        commits.push([wt, msg]);
        return 'committed WIP at abc1234';
      },
    });
    expect(r.state).toBe('queue');
    expect(commits).toHaveLength(1);
    expect(commits[0][0]).toBe(m.worktree);
    expect(readdirSync(path.join(board, 'failed'))).toEqual([]);
    const queued = JSON.parse(
      readFileSync(path.join(board, 'queue', 'AISDLC-1406.dispatch.json'), 'utf-8'),
    ) as DispatchManifest;
    expect(queued.noClaimBefore).toBe('2026-12-01T20:00:00.000Z');
    expect(queued.branch).toBe(m.branch);
    expect(queued.worktree).toBe(m.worktree);
  });

  it('is not claimable before the reset and is claimed again, same branch, after it', () => {
    claim();
    completeTask(board, { ...stop, resumeAfter: '2026-12-01T20:00:00Z', commitWip: () => 'x' });
    const before = () => new Date('2026-12-01T19:59:00Z');
    expect(claimNext(board, 'in-session-agent', before, { workerId: 'executor-a' })).toEqual({
      claimed: false,
    });
    const listed = listBoard(board, before).find((e) => e.taskId === 'AISDLC-1406');
    expect(listed?.resumeAfter).toBe('2026-12-01T20:00:00.000Z');
    const again = claimNext(board, 'in-session-agent', () => new Date('2026-12-01T20:00:01Z'), {
      workerId: 'executor-a',
    });
    expect(again?.manifest?.branch).toBe(m.branch);
    expect(again?.manifest?.worktree).toBe(m.worktree);
  });

  it('gives a quota-exhausted verdict without a reset time cause quota-exhausted', () => {
    claim();
    const r = completeTask(board, stop);
    expect(r.state).toBe('failed');
    expect(r.verdict.cause).toBe(QUOTA_EXHAUSTED_CAUSE);
    expect(classifyFailure(r.verdict)).toEqual({ kind: 'requeue', cause: 'quota-exhausted' });
  });

  it('reproduces the old verdict shape: no cause means the playbook escalates', () => {
    expect(
      classifyFailure({
        schemaVersion: 'v1',
        taskId: 'AISDLC-1406',
        outcome: 'quota-exhausted',
        completedAt: '2026-11-30T02:36:00.000Z',
        workerId: 'executor-a',
        workerKind: 'in-session-agent',
      }).kind,
    ).toBe('escalate');
  });

  it('refuses a malformed resumeAfter or one on another outcome', () => {
    expect(() => completeTask(board, { ...stop, resumeAfter: 'soon' })).toThrow(/resumeAfter/);
    expect(() =>
      completeTask(board, { ...stop, outcome: 'failed', resumeAfter: '2026-12-01T20:00:00Z' }),
    ).toThrow(/resumeAfter/);
  });
});

describe('commitWipInWorktree', () => {
  it('reports a missing worktree, a clean tree and commits dirty work', () => {
    expect(commitWipInWorktree(path.join(board, 'nope'), 'wip')).toMatch(/not found/);
    const wt = path.join(board, 'wt');
    mkdirSync(wt);
    const git = (...a: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: wt });
    git('init', '-q');
    git('commit', '--allow-empty', '-qm', 'init');
    expect(commitWipInWorktree(wt, 'wip')).toMatch(/no uncommitted/);
    writeFileSync(path.join(wt, 'a.txt'), 'x');
    process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 't';
    process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 't@t';
    expect(commitWipInWorktree(wt, 'wip')).toMatch(/committed WIP at/);
    expect(commitWipInWorktree(wt, 'wip')).toMatch(/no uncommitted/);
  });

  it('reports a failed commit instead of throwing', () => {
    const wt = path.join(board, 'notgit');
    mkdirSync(wt);
    expect(commitWipInWorktree(wt, 'wip')).toMatch(/WIP commit failed/);
  });
});
