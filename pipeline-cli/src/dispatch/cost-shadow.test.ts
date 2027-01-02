import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { appendModelCalls } from '@ai-sdlc/reference';
import { afterEach, describe, expect, it } from 'vitest';

import { claimNext, ensureBoardDirs, peekQueueOrder, writeManifest } from './board.js';
import { costShadowLine, loadTaskCosts } from './cost-shadow.js';
import type { DispatchManifest } from './types.js';

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

interface Task {
  id: string;
  dir?: 'tasks' | 'completed';
  dep?: string;
  size?: string;
  used?: number;
}

function mkRepo(tasks: Task[], mode?: string) {
  const root = mkdtempSync(path.join(tmpdir(), 'cost-shadow-'));
  roots.push(root);
  const artifactsDir = path.join(root, 'artifacts');
  const usageDir = path.join(root, 'usage');
  mkdirSync(path.join(artifactsDir, '_estimates'), { recursive: true });
  mkdirSync(path.join(root, '.ai-sdlc'), { recursive: true });
  if (mode) writeFileSync(path.join(root, '.ai-sdlc', 'dispatch.yaml'), `ranking: ${mode}\n`);
  for (const sub of ['tasks', 'completed']) {
    mkdirSync(path.join(root, 'backlog', sub), { recursive: true });
  }
  for (const t of tasks) {
    const dir = t.dir ?? 'tasks';
    const deps = t.dep ? `dependencies:\n  - ${t.dep}\n` : '';
    writeFileSync(
      path.join(root, 'backlog', dir, `${t.id.toLowerCase()} - t.md`),
      `---\nid: ${t.id}\ntitle: t\nstatus: ${dir === 'tasks' ? 'To Do' : 'Done'}\npriority: medium\n${deps}---\n`,
    );
  }
  writeFileSync(
    path.join(artifactsDir, '_estimates', 'log.jsonl'),
    tasks
      .filter((t) => t.size)
      .map((t) => JSON.stringify({ taskId: t.id, finalBucket: t.size }))
      .join('\n'),
  );
  appendModelCalls(
    tasks
      .filter((t) => t.used)
      .map((t) => ({
        schemaVersion: 'v1' as const,
        callId: t.id,
        ts: '2026-11-01T10:00:00.000Z',
        harness: 'claude-code' as const,
        provider: 'anthropic',
        model: 'test-model',
        tokens: { input: t.used!, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 },
        billingPool: 'unknown' as const,
        sessionId: 's',
        agentRole: 'ai-sdlc:developer',
        scope: 'framework' as const,
        repo: path.basename(root),
        taskId: t.id,
      })),
    { dir: usageDir },
  );
  const board = path.join(root, '.ai-sdlc', 'dispatch');
  ensureBoardDirs(board);
  return { root, board, opts: { artifactsDir, usageDir } };
}

function queue(board: string, ...ids: string[]) {
  for (const taskId of ids) {
    writeManifest(board, {
      schemaVersion: 'v1',
      taskId,
      branch: `ai-sdlc/${taskId.toLowerCase()}`,
      worktree: `.worktrees/${taskId.toLowerCase()}`,
      baseSha: 'abc1234',
      workerKind: 'any',
      dispatchedAt: '2026-11-01T10:00:00.000Z',
      dispatchedBy: 'test',
    } as DispatchManifest);
  }
}

/** X-1 and X-2 each unblock one task; the one behind X-2 is the large one. */
const CHAINS: Task[] = [
  { id: 'X-1', size: 'S' },
  { id: 'X-2', size: 'S' },
  { id: 'X-3', dep: 'X-1', size: 'XS' },
  { id: 'X-4', dep: 'X-2', size: 'XL' },
  { id: 'X-5', dir: 'completed', size: 'M', used: 425 },
  { id: 'X-6', dir: 'completed', size: 'M', used: 850 },
  { id: 'X-7', dir: 'completed', size: 'M', used: 1700 },
];

describe('cost shadow ranking', () => {
  it('fits costs from the ledger of completed, sized tasks', async () => {
    const { root, opts } = mkRepo(CHAINS);
    const costOf = await loadTaskCosts(root, opts);
    expect(costOf('X-1')).toBeCloseTo((850 / 42.5) * 17.5, 6);
    expect(costOf('unsized')).toBe(1);
  });

  it('names the first divergence and leaves the claim order alone', async () => {
    const { board, opts } = mkRepo(CHAINS);
    queue(board, 'X-1', 'X-2');
    expect(await costShadowLine(board, opts)).toBe(
      'cost-ranking: diverges at position 1: count X-1, cost X-2',
    );
    expect(peekQueueOrder(board).map((e) => e.taskId)).toEqual(['X-1', 'X-2']);
    expect(claimNext(board, 'in-session-agent').manifest?.taskId).toBe('X-1');
  });

  it('says identical when no task has an estimate', async () => {
    const { board, opts } = mkRepo([{ id: 'X-1' }, { id: 'X-2' }]);
    queue(board, 'X-1', 'X-2');
    expect(await costShadowLine(board, opts)).toBe('cost-ranking: identical');
  });

  it('says identical without reading costs when nothing ties', async () => {
    const { board, opts } = mkRepo(CHAINS);
    queue(board, 'X-1');
    expect(await costShadowLine(board, opts)).toBe('cost-ranking: identical');
  });

  it('is absent in legacy mode and for a board outside a repository', async () => {
    const { board, opts } = mkRepo(CHAINS, 'legacy');
    expect(await costShadowLine(board, opts)).toBeUndefined();
    expect(await costShadowLine(tmpdir(), opts)).toBeUndefined();
  });

  it('reports a failure instead of throwing', async () => {
    const { board, opts } = mkRepo(CHAINS);
    queue(board, 'X-1', 'X-2');
    const now = () => new Date(Number.NaN);
    expect(await costShadowLine(board, { ...opts, now })).toMatch(/^cost-ranking: unavailable/);
  });
});
