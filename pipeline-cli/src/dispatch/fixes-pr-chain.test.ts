/** AISDLC-1717 — tasks on one open PR follow each other before it merges. */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeGitEnv } from '../__test-helpers/git-env.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { satisfiedBlockers } from '../cli/deps.js';
import {
  checkEligibility,
  claimNext,
  ensureBoardDirs,
  loadEligibilityContext,
  writeManifest,
  writeVerdict,
} from './board.js';
import type { DispatchManifest } from './types.js';

let root: string;
let board: string;

const manifest = (taskId: string, extra: Partial<DispatchManifest> = {}): DispatchManifest => ({
  schemaVersion: 'v1',
  taskId,
  branch: 'feat/target',
  worktree: `.worktrees/${taskId.toLowerCase()}`,
  baseSha: 'a'.repeat(40),
  workerKind: 'any',
  dispatchedAt: '2026-10-09T00:00:00.000Z',
  dispatchedBy: 'test',
  spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: [] },
  ...extra,
});

/** Claim `taskId` and record a success verdict for it. */
function deliver(taskId: string, fixesPr?: number): void {
  writeManifest(board, manifest(taskId, fixesPr === undefined ? {} : { fixesPr }));
  claimNext(board, 'in-session-agent', undefined, { onlyTaskId: taskId });
  writeVerdict(board, {
    schemaVersion: 'v1',
    taskId,
    outcome: 'success',
    completedAt: '2026-10-09T01:00:00.000Z',
    workerId: 'w',
  });
}

const eligible = (fixesPr?: number): boolean =>
  checkEligibility(
    manifest('AISDLC-2', { after: ['AISDLC-1'], ...(fixesPr ? { fixesPr } : {}) }),
    loadEligibilityContext(board),
  ).eligible;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'fix-chain-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(path.join(root, 'backlog', 'tasks'), { recursive: true });
  writeFileSync(path.join(root, 'backlog', 'tasks', 'x.md'), '---\nid: X-1\ntitle: t\n---\n');
  ensureBoardDirs(board);
});
afterEach(() => removeFixtureDir(root));

describe('after on the same PR (AISDLC-1717)', () => {
  it('is eligible before the PR merges', () => {
    deliver('AISDLC-1', 42);
    expect(eligible(42)).toBe(true);
  });

  it.each([
    ['another fixesPr', 7, 42],
    ['no fixesPr on the earlier task', undefined, 42],
    ['no fixesPr on the queued task', 42, undefined],
  ])('holds with %s', (_name, before, queued) => {
    deliver('AISDLC-1', before);
    expect(eligible(queued)).toBe(false);
  });

  it('lets the executor preflight accept the same blockers', () => {
    execFileSync('git', ['init', '-q'], { cwd: root, env: makeGitEnv() });
    writeFileSync(path.join(root, 'x'), 'x');
    deliver('AISDLC-1', 42);
    writeManifest(board, manifest('AISDLC-2', { fixesPr: 42 }));
    claimNext(board, 'in-session-agent', undefined, { onlyTaskId: 'AISDLC-2' });
    expect([...(satisfiedBlockers(root, 'AISDLC-2')?.keys() ?? [])]).toContain('AISDLC-1');
    expect(satisfiedBlockers(root, 'AISDLC-3')?.has('AISDLC-1') ?? false).toBe(false);
  });
});
