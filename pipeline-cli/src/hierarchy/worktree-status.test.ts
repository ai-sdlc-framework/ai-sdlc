import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { SWEEP_STATUS_FILE } from '../steps/00-sweep.js';
import { formatStatus, formatWorktrees, worktreeStatus, type StatusResult } from './status.js';
import type { HierarchyDeps } from './types.js';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const mk = () => {
  dir = mkdtempSync(join(tmpdir(), 'wt-status-'));
  return { cwd: dir } as HierarchyDeps;
};

describe('worktree status (AISDLC-1108)', () => {
  it('counts directories and reads the last sweep removable count', () => {
    const deps = mk();
    for (const n of ['a', 'b', 'c']) mkdirSync(join(dir, '.worktrees', n), { recursive: true });
    writeFileSync(join(dir, '.worktrees', 'file'), 'x');
    mkdirSync(join(dir, '.git'), { recursive: true });
    writeFileSync(
      join(dir, SWEEP_STATUS_FILE),
      JSON.stringify({ at: 'now', count: 3, eligible: 2, failed: 1, keptUnsaved: ['a'] }),
    );
    expect(worktreeStatus(deps)).toEqual({
      count: 3,
      eligible: 2,
      failed: 1,
      keptUnsaved: ['a'],
      ceiling: 40,
    });
  });

  it('reports zero without a .worktrees directory or with a corrupt record', () => {
    const deps = mk();
    expect(worktreeStatus(deps)).toEqual({
      count: 0,
      eligible: 0,
      failed: 0,
      keptUnsaved: [],
      ceiling: 40,
    });
    mkdirSync(join(dir, '.git'), { recursive: true });
    writeFileSync(join(dir, SWEEP_STATUS_FILE), '{nope');
    expect(worktreeStatus(deps).eligible).toBe(0);
  });

  it('lists the worktrees routed to the planner (AISDLC-1645)', () => {
    const deps = mk();
    mkdirSync(join(dir, '.git'), { recursive: true });
    writeFileSync(
      join(dir, SWEEP_STATUS_FILE),
      JSON.stringify({ count: 1, keptUnsaved: ['w1'], oldestKeptAgeMs: 0 }),
    );
    mkdirSync(join(dir, 'board', 'worktree-triage', 'routed'), { recursive: true });
    writeFileSync(join(dir, 'board', 'worktree-triage', 'routed', 'w1.json'), '{}');
    const status = worktreeStatus({ ...deps, boardDir: join(dir, 'board') });
    expect(formatWorktrees(status)).toContain(
      'worktrees with real work, routed to the planner: w1',
    );
  });

  it('prints the kept count with the oldest age (AISDLC-1645)', () => {
    const w = { count: 3, eligible: 0, failed: 0, keptUnsaved: ['a'], ceiling: 40 };
    expect(formatWorktrees({ ...w, oldestKeptAgeMs: 12.5 * 86_400_000 })[1]).toBe(
      'worktrees kept (unsaved work, triage handles them): 1 kept, oldest 12d: a',
    );
  });

  it('prints the count line, and an alarm only above the ceiling', () => {
    expect(
      formatWorktrees({ count: 40, eligible: 1, failed: 1, keptUnsaved: [], ceiling: 40 }),
    ).toEqual([
      'worktrees: 40 (1 still eligible for removal, 1 last removal failed, 0 kept with unsaved work)',
    ]);
    const over = formatWorktrees({
      count: 41,
      eligible: 5,
      failed: 2,
      keptUnsaved: ['aisdlc-1', 'aisdlc-2'],
      ceiling: 40,
    });
    expect(over[0]).toContain('5 still eligible for removal, 2 last removal failed, 2 kept');
    expect(over[1]).toContain('aisdlc-1, aisdlc-2');
    expect(over[2]).toContain('ALARM');
    expect(formatWorktrees(undefined)).toEqual([]);
  });

  it('formatStatus includes the line', () => {
    const lines = formatStatus({
      rows: [],
      board: { queued: 0, inflight: 0, done: 0, failed: 0 },
      webhook: { state: 'off', reason: 'no secret' },
      scheduler: { state: 'off' },
      worktrees: { count: 264, eligible: 260, failed: 0, keptUnsaved: [], ceiling: 40 },
    } as StatusResult);
    expect(lines.some((l) => l.startsWith('worktrees: 264 (260 still eligible'))).toBe(true);
    expect(lines.some((l) => l.startsWith('ALARM'))).toBe(true);
  });

  it('prints the docs site pin line only for a skipped or failed state (AISDLC-1316)', () => {
    const base = {
      rows: [],
      board: { queued: 0, inflight: 0, done: 0, failed: 0 },
      webhook: { state: 'off', reason: 'no secret' },
      scheduler: { state: 'off' },
    } as unknown as StatusResult;
    const has = (r: StatusResult) => formatStatus(r).some((l) => l.startsWith('docs site pin:'));
    expect(has(base)).toBe(false);
    expect(has({ ...base, docsSitePin: { state: 'skipped', runUrl: 'https://x/runs/7' } })).toBe(
      true,
    );
    expect(has({ ...base, docsSitePin: { state: 'failed' } })).toBe(true);
  });
});
