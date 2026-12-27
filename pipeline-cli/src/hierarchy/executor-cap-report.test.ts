/**
 * AISDLC-1622: executor-cap 0 is reported only when the board is not held and a queued task is
 * claimable. AISDLC-1675: and only while an executor slot is free.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { writeManifest } from '../dispatch/board.js';
import type { DispatchManifest } from '../dispatch/types.js';
import { readComponentLiveness } from './handoff-readers.js';
import { clearHold, writeHold } from './hold.js';
import { writeScaleCeiling } from './scale.js';

const NOW = new Date('2026-12-14T12:00:00.000Z');
let tmp: string;
let board: string;

const manifest = (taskId: string, extra: Partial<DispatchManifest> = {}): DispatchManifest =>
  ({
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-12-14T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: ['pnpm build'] },
    ...extra,
  }) as DispatchManifest;

const capItems = () =>
  readComponentLiveness({
    boardDir: board,
    now: NOW,
    config: {} as never,
    // load average above the cpu count: load headroom 0, so the cap is 0
    resources: () => ({ availableBytes: null, loadAvg1: 4, cpus: 1 }),
    isAlive: () => true,
    env: {},
  }).filter((i) => i.id === 'executor-cap');

const claimInflight = (taskId: string): void => {
  mkdirSync(path.join(board, 'inflight'), { recursive: true });
  writeFileSync(
    path.join(board, 'inflight', `${taskId}.dispatch.json`),
    JSON.stringify(manifest(taskId)),
  );
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'cap-report-'));
  board = path.join(tmp, 'dispatch');
  mkdirSync(board, { recursive: true });
});
afterEach(() => removeFixtureDir(tmp));

describe('executor-cap report', () => {
  it('raises nothing while a planner hold blocks every claim', () => {
    writeManifest(board, manifest('AISDLC-1'));
    writeHold(board, { reason: 'planner hold', since: NOW.toISOString(), by: 'planner' });
    expect(capItems()).toEqual([]);
  });

  it('raises nothing when every queued task waits on an after', () => {
    writeManifest(board, manifest('AISDLC-2', { after: ['AISDLC-999'] } as never));
    expect(capItems()).toEqual([]);
  });

  it('does not count a task whose noClaimBefore is in the future', () => {
    writeManifest(
      board,
      manifest('AISDLC-3', { noClaimBefore: '2026-12-14T18:00:00.000Z' } as never),
    );
    expect(capItems()).toEqual([]);
  });

  it('raises it with the claimable count when one task is eligible, and again once a hold clears', () => {
    writeManifest(board, manifest('AISDLC-4'));
    writeManifest(board, manifest('AISDLC-5', { after: ['AISDLC-999'] } as never));
    const detail =
      'cap 0 with 1 claimable of 2 queued (limited by load headroom: idle CPU not measured over 5 min yet, 15% needed)';
    expect(capItems().map((i) => i.detail)).toEqual([detail]);
    writeHold(board, { reason: 'planner hold', since: NOW.toISOString(), by: 'planner' });
    expect(capItems()).toEqual([]);
    clearHold(board, 'planner', NOW.toISOString());
    expect(capItems().map((i) => i.detail)).toEqual([detail]);
  });

  it('raises nothing when an inflight task already fills the board ceiling', () => {
    writeScaleCeiling(board, { max: 1, reason: 'r', since: NOW.toISOString(), by: 'planner' });
    claimInflight('AISDLC-6');
    writeManifest(board, manifest('AISDLC-7'));
    expect(capItems()).toEqual([]);
  });

  it('raises it under a board ceiling when nothing is inflight', () => {
    writeScaleCeiling(board, { max: 1, reason: 'r', since: NOW.toISOString(), by: 'planner' });
    writeManifest(board, manifest('AISDLC-7'));
    expect(capItems()).toHaveLength(1);
  });

  it('raises it when one inflight task leaves executors.max slots free', () => {
    claimInflight('AISDLC-6');
    writeManifest(board, manifest('AISDLC-7'));
    expect(capItems()).toHaveLength(1);
  });
});
