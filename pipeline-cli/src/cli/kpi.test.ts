import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync }));

import { setClock } from '../clock.js';
import { KPI_PAGE, runKpiCli } from './kpi.js';

const PRS = [
  {
    headRefName: 'ai-sdlc/aisdlc-1-x',
    createdAt: '2026-10-14T01:00:00Z',
    mergedAt: '2026-10-14T03:00:00Z',
    closedAt: '2026-10-14T03:00:00Z',
  },
  {
    headRefName: 'dependabot/npm/foo',
    createdAt: '2026-10-13T01:00:00Z',
    mergedAt: null,
    closedAt: null,
  },
];

let dir: string;
let restore: () => void;
let out: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kpi-cli-'));
  restore = setClock(() => new Date('2026-10-14T12:00:00Z'));
  out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  execFileSync.mockReset();
});

afterEach(() => {
  restore();
  out.mockRestore();
  removeFixtureDir(dir);
});

const cache = () => join(dir, '.ai-sdlc', 'kpi', 'pr-list-2026-10-14.json');

describe('runKpiCli pr-throughput', () => {
  it('fetches via gh, caches, writes the page and prints the summary line', async () => {
    execFileSync.mockReturnValue(JSON.stringify(PRS));
    await runKpiCli(['pr-throughput', '--dir', dir]);
    expect(execFileSync).toHaveBeenCalledTimes(1);
    expect(existsSync(cache())).toBe(true);
    expect(readFileSync(join(dir, KPI_PAGE), 'utf8')).toContain('pr-throughput:begin');
    expect(String(out.mock.calls[0][0])).toMatch(/\n$/);
  });

  it('uses the cache, honours --since/--json and --no-write', async () => {
    mkdirSync(join(dir, '.ai-sdlc', 'kpi'), { recursive: true });
    writeFileSync(cache(), JSON.stringify(PRS));
    await runKpiCli([
      'pr-throughput',
      '--dir',
      dir,
      '--since',
      '2026-10-13',
      '--json',
      '--no-write',
    ]);
    expect(execFileSync).not.toHaveBeenCalled();
    expect(existsSync(join(dir, KPI_PAGE))).toBe(false);
    expect(() => JSON.parse(String(out.mock.calls[0][0]))).not.toThrow();
  });

  it('refreshes an existing page and respects --days', async () => {
    mkdirSync(join(dir, '.ai-sdlc', 'kpi'), { recursive: true });
    writeFileSync(cache(), JSON.stringify(PRS));
    mkdirSync(join(dir, 'docs', 'operations'), { recursive: true });
    writeFileSync(join(dir, KPI_PAGE), '# Existing\n');
    await runKpiCli(['pr-throughput', '--dir', dir, '--days', '2']);
    const page = readFileSync(join(dir, KPI_PAGE), 'utf8');
    expect(page).toContain('# Existing');
    expect(page).toContain('pr-throughput:begin');
  });
});

describe('runKpiCli status', () => {
  const LIST = [
    {
      number: 1,
      headRefName: 'ai-sdlc/aisdlc-1-x',
      state: 'MERGED',
      createdAt: '2026-10-14T01:00:00Z',
      mergedAt: '2026-10-14T03:00:00Z',
    },
    {
      number: 2,
      headRefName: 'ai-sdlc/aisdlc-2-x',
      state: 'OPEN',
      createdAt: '2026-10-14T05:00:00Z',
    },
  ];

  it('prints every KPI as text', async () => {
    execFileSync.mockReturnValue(JSON.stringify(LIST));
    await runKpiCli(['status', '--dir', dir]);
    const text = out.mock.calls.map((c: unknown[]) => String(c[0])).join('');
    for (const id of [
      'time-to-land',
      'open-task-prs',
      'landing-ratio',
      'rework-rounds',
      'time-blocked',
      'closed-unmerged',
    ]) {
      expect(text).toContain(id);
    }
    expect(text).toContain('[per checkout]');
  });

  it('prints the time-to-land stages in text and JSON', async () => {
    execFileSync.mockReturnValue(JSON.stringify(LIST));
    // A record that saw nothing: the whole life of the PR stays unknown.
    const record = {
      last: { at: 0, draft: true, working: false },
      worked: [],
      idle: [],
      waits: [],
    };
    const board = join(dir, '.ai-sdlc', 'dispatch');
    mkdirSync(board, { recursive: true });
    writeFileSync(
      join(board, 'kpi-observations.json'),
      JSON.stringify({
        snapshotAt: '2026-10-14T03:00:00Z',
        prs: {
          '1': {
            seconds: { DIRTY: 0, BEHIND: 0, CI: 0, REVIEW: 0 },
            rounds: 0,
            stages: record,
          },
        },
      }),
    );
    await runKpiCli(['status', '--dir', dir]);
    const text = out.mock.calls.map((c: unknown[]) => String(c[0])).join('');
    expect(text).toContain(
      'time-to-land stages (7d, n=1, total 2h; 0 landed PRs with no stage record left out)',
    );
    for (const label of ['work in progress', 'waiting for a verify slot', 'nobody working']) {
      expect(text).toContain(`${label}: p50 0h, p90 0h`);
    }
    expect(text).toContain('ready until merged: p50 0h');
    expect(text).toContain('unknown: p50 2h, p90 2h, total 2h (100%)');
    out.mockClear();
    await runKpiCli(['status', '--dir', dir, '--format', 'json']);
    const json = JSON.parse(out.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
    expect(json.timeToLand.stages.stages.unknown.totalHours).toBe(2);
    expect(Object.keys(json.timeToLand.stages.stages)).toEqual([
      'work',
      'verify-wait',
      'idle',
      'repair-wait',
      'repair',
      'ready',
      'unknown',
    ]);
  });

  it('prints JSON with the registry', async () => {
    execFileSync.mockReturnValue(JSON.stringify(LIST));
    await runKpiCli(['status', '--dir', dir, '--format', 'json']);
    const json = JSON.parse(out.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
    expect(json.kpis).toHaveLength(6);
    expect(json.openTaskPrs.count).toBe(1);
    expect(json.reworkRounds.perCheckout).toBe(true);
    expect(json.timeBlocked.perCheckout).toBe(true);
  });
});

describe('runKpiCli targets (AISDLC-1532)', () => {
  const text = (): string => out.mock.calls.map((c: unknown[]) => String(c[0])).join('');

  it('status says targets are not set, then lists the seeded ones', async () => {
    execFileSync.mockReturnValue('[]');
    await runKpiCli(['status', '--dir', dir]);
    expect(text()).toContain('targets: not set');
    out.mockClear();
    await runKpiCli(['seed-targets', '--dir', dir]);
    expect(text()).toContain('wrote .ai-sdlc/kpi.yaml from 0 landed task PRs');
    out.mockClear();
    await runKpiCli(['status', '--dir', dir]);
    expect(text()).toContain('target time-to-land: 24');
    expect(text()).toContain('target landing-ratio: 1');
  });
});
