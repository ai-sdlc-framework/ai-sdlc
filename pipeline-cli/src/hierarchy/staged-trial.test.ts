import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { HANDOFF_ROWS, resolveLimit } from './handoff-table.js';
import { PR_LIFECYCLE_DEFAULTS } from './pr-lifecycle-config.js';
import { readStagedTrial, type WatchdogContext } from './handoff-readers.js';

const NOW = new Date('2026-12-26T12:00:00.000Z');
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'staged-trial-'));
  mkdirSync(path.join(root, '.ai-sdlc', 'dispatch'), { recursive: true });
  trial('reviewerSet: staged\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const trial = (yaml: string) =>
  writeFileSync(path.join(root, '.ai-sdlc', 'review-config.yaml'), yaml);

/** A run record `minutesAgo` old. */
function run(n: number, status: string, minutesAgo: number, reason?: string): void {
  const dir = path.join(root, '.ai-sdlc', 'artifacts', '_staged-review', `T-${n}`);
  mkdirSync(dir, { recursive: true });
  const updatedAt = new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
  writeFileSync(path.join(dir, 'dispatch.json'), JSON.stringify({ status, reason, updatedAt }));
}

const ctx = (over: Partial<WatchdogContext> = {}): WatchdogContext => ({
  boardDir: path.join(root, '.ai-sdlc', 'dispatch'),
  repoRoot: root,
  now: NOW,
  config: PR_LIFECYCLE_DEFAULTS,
  resources: () => ({ availableBytes: null, loadAvg1: 0.5, cpus: 8 }),
  isAlive: () => true,
  env: {},
  ...over,
});

const stalled = (count: number) => {
  for (let i = 0; i < count; i++) {
    if (i < 6) run(i, 'fallback', 300 + i, 'no-safe-plan');
    else run(i, 'planned', 300 + i);
  }
};

describe('the staged-trial row (AISDLC-1787)', () => {
  it('opens after 10 runs in a row without a finalized verdict and names the reasons', () => {
    stalled(9);
    expect(readStagedTrial(ctx())).toEqual([]);
    stalled(10);
    const [item] = readStagedTrial(ctx());
    expect(item).toMatchObject({ id: 'staged-trial' });
    expect(item!.detail).toContain('the last 10 staged runs');
    expect(item!.detail).toContain('no-safe-plan 6');
    expect(item!.detail).toContain('stopped-at-planned 4');
    const row = HANDOFF_ROWS.find((r) => r.id === 'staged-trial')!;
    expect(row.outcome).toBe('report');
    expect(resolveLimit(row, ctx()).seconds).toBe(0);
  });

  it('closes after a finalized run', () => {
    stalled(10);
    run(99, 'finalized', 1);
    expect(readStagedTrial(ctx())).toEqual([]);
  });

  it('does not count a run that is still in progress', () => {
    stalled(9);
    run(50, 'planned', 5);
    expect(readStagedTrial(ctx())).toEqual([]);
  });

  it('stays silent when the trial is off', () => {
    stalled(10);
    trial('reviewerSet: auto\n');
    expect(readStagedTrial(ctx())).toEqual([]);
    rmSync(path.join(root, '.ai-sdlc', 'review-config.yaml'));
    expect(readStagedTrial(ctx())).toEqual([]);
    expect(readStagedTrial(ctx({ repoRoot: undefined }))).toEqual([]);
  });
});
