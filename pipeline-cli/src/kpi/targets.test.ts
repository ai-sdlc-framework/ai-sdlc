import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { appendOpenSample } from './flow.js';
import type { PrRecord } from './pr-throughput.js';
import {
  durationMs,
  KPI_CONFIG_REL,
  loadKpiTargets,
  renderTargets,
  seedKpiTargets,
} from './targets.js';

const NOW = new Date('2026-03-01T12:00:00Z');
const ago = (hours: number): string => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

/** `n` task PRs landed in the window; PR i took i+1 hours. */
const landed = (n: number): PrRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    headRefName: `ai-sdlc/aisdlc-${i + 1}-x`,
    createdAt: ago(100 + i + 1),
    mergedAt: ago(100),
  }));

let dir: string;
let board: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'kpi-targets-'));
  board = path.join(dir, 'board');
});
afterEach(() => removeFixtureDir(dir));

const seed = (prs: PrRecord[]) =>
  seedKpiTargets({ workDir: dir, boardDir: board, listPrs: () => prs, now: NOW });
const write = (text: string): void => {
  mkdirSync(path.join(dir, '.ai-sdlc'), { recursive: true });
  writeFileSync(path.join(dir, KPI_CONFIG_REL), text);
};
const doc = (spec: string): string =>
  `apiVersion: ai-sdlc.io/v1alpha1\nkind: KpiConfig\nspec:\n${spec}`;

describe('loadKpiTargets', () => {
  it('reports an absent file', () => {
    const load = loadKpiTargets(dir);
    expect(load).toEqual({ status: 'absent' });
    expect(renderTargets(load)).toContain('targets: not set');
  });

  it.each([
    ['a: [', 'not valid YAML'],
    ['', 'required property'],
    [doc('  landed-per-day: {}\n'), 'spec.landed-per-day'],
    [doc('  time-to-land: { targt: 1 }\n'), 'spec.time-to-land.targt'],
    [
      doc('  time-to-land: { target: soon, window: 7d, owner: planner, breachAfter: 1h }\n'),
      'spec.time-to-land.target',
    ],
    [doc('  landing-ratio: { target: 1, window: 3d, owner: planner }\n'), 'breachAfter'],
    [doc('  time-to-land: 5\n'), 'spec.time-to-land'],
  ])('names the failing key of an invalid file (%#)', (text, expected) => {
    write(text);
    const load = loadKpiTargets(dir);
    expect(load.status).toBe('invalid');
    expect(renderTargets(load)).toContain(expected);
  });

  it('parses durations', () => {
    expect(durationMs('30m')).toBe(1_800_000);
    expect(durationMs('2h')).toBe(7_200_000);
    expect(durationMs('1d')).toBe(86_400_000);
  });
});

describe('seedKpiTargets', () => {
  it('writes twice the 30-day p90 and peaks, and the fixed ratio and closed-unmerged', () => {
    const sample = (hours: number, count: number, oldest: number): void =>
      appendOpenSample(
        board,
        { at: ago(hours), count, oldestAgeMs: oldest * 3_600_000 },
        new Date(ago(hours)),
      );
    sample(800, 99, 999); // older than 30 days: ignored
    sample(48, 7, 10);
    sample(2, 3, 30);
    const old: PrRecord = {
      headRefName: 'ai-sdlc/aisdlc-900-x',
      createdAt: ago(2000),
      mergedAt: ago(900),
    };
    const result = seed([...landed(20), old]);
    expect(result.landed).toBe(20);
    const load = loadKpiTargets(dir);
    expect(load.status).toBe('ok');
    if (load.status !== 'ok') return;
    expect(load.targets['time-to-land']?.target).toBe(36); // p90 of 1..20h is 18h
    expect(load.targets['open-task-prs']?.target).toEqual({ count: 14, oldestAgeHours: 60 });
    expect(load.targets['landing-ratio']?.target).toBe(1);
    expect(load.targets['closed-unmerged']).toMatchObject({ target: 0, owner: 'planner' });
    expect(renderTargets(load)).toContain('target time-to-land: 36');
  });

  it('writes the fixed defaults under 20 landed task PRs', () => {
    const result = seed(landed(19));
    const load = loadKpiTargets(dir);
    if (load.status !== 'ok') throw new Error('not ok');
    expect(load.targets['time-to-land']?.target).toBe(24);
    expect(load.targets['landing-ratio']?.target).toBe(1);
    expect(load.targets['closed-unmerged']?.target).toBe(0);
    expect(load.targets['open-task-prs']).toBeUndefined();
    expect(result.notes[0]).toContain('only 19 landed');
  });

  it('omits open-task-prs when the history holds no peak', () => {
    const result = seed(landed(20));
    expect(result.targets['open-task-prs']).toBeUndefined();
    expect(result.notes[0]).toContain('no open-task-PR peak');
  });

  it('refuses to overwrite an existing file without reading GitHub', () => {
    write('# mine\n');
    let read = false;
    expect(() =>
      seedKpiTargets({
        workDir: dir,
        boardDir: board,
        listPrs: () => {
          read = true;
          return [];
        },
        now: NOW,
      }),
    ).toThrow(/refusing to overwrite/);
    expect(read).toBe(false);
    expect(readFileSync(path.join(dir, KPI_CONFIG_REL), 'utf-8')).toBe('# mine\n');
  });
});

describe('no code path rewrites a target (RFC-0063 OQ-2)', () => {
  it('only the seed writes the targets file, and only by exclusive create', () => {
    const src = fileURLToPath(new URL('..', import.meta.url));
    const sources = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => ({
        f: f.split(path.sep).join('/'),
        text: readFileSync(path.join(src, f), 'utf-8'),
      }));
    const naming = sources.filter(
      (s) => /KPI_CONFIG_REL|kpi\.yaml/.test(s.text) && /writeFile|appendFile|rename/.test(s.text),
    );
    // The others write only their own files (the KPI page and cache, the breach timers).
    expect(naming.map((s) => s.f).sort()).toEqual([
      'cli/kpi.ts',
      'kpi/episode.ts',
      'kpi/pr-alarms.ts',
      'kpi/targets.ts',
    ]);
    for (const { f, text } of naming) {
      const writes = text.match(/writeFileSync\([^;]*;/g) ?? [];
      if (f === 'kpi/targets.ts') {
        expect(writes).toHaveLength(1);
        expect(writes[0]).toContain("flag: 'wx'");
      } else {
        for (const w of writes) expect(w).not.toMatch(/KPI_CONFIG_REL|kpi\.yaml/);
      }
    }
  });
});
