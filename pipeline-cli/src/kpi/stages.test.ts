import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  computeFlowKpis,
  listStart,
  readObservations,
  refreshFlowKpis,
  renderFlowText,
  type FlowPr,
} from './flow.js';
import {
  computeStageReport,
  describeLargestStage,
  foldStage,
  gateOf,
  isTaskWorking,
  splitStages,
  STAGES,
  type StageRecord,
} from './stages.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-20T00:00:00Z');
const iso = (minutes: number): string => new Date(T0 + minutes * MIN).toISOString();

const span = (from: number, minutes: number, over: Record<string, unknown> = {}) => ({
  v: 1 as const,
  kind: 'command' as const,
  name: 'cli-verify',
  startedAt: iso(from),
  durationMs: minutes * MIN,
  exitCode: 0,
  pid: 1,
  taskId: 'AISDLC-1',
  ...over,
});

const sum = (ms: Record<string, number>): number => Object.values(ms).reduce((a, b) => a + b, 0);

describe('splitStages', () => {
  // Snapshots every 10 minutes: draft until 100, ready from 110, merged at 140.
  let rec: StageRecord | undefined;
  for (let m = 10; m <= 140; m += 10) {
    rec = foldStage(rec, {
      at: T0 + m * MIN,
      isDraft: m <= 100,
      working: m < 40,
      spans:
        m === 80
          ? [
              span(50, 20, { kind: 'wait', name: 'verify-slot', waitedOn: 'a free slot' }),
              span(70, 10),
              span(90, 5, { kind: 'wait', name: 'verify-slot', waitedOn: 'none' }),
              span(20, 60, { name: 'cli-hierarchy', sub: 'attach' }),
            ]
          : [],
    });
  }

  it('gives stages that add up to the total, with unknown time shown', () => {
    const s = splitStages(T0, T0 + 140 * MIN, rec, 600);
    expect(s.ms).toEqual({
      // 10-40 on a session, 70-80 a timed command.
      work: 40 * MIN,
      'verify-wait': 20 * MIN,
      idle: 30 * MIN,
      'repair-wait': 0,
      repair: 0,
      ready: 30 * MIN,
      // 0-10 before the first snapshot, 100-110 between draft and ready.
      unknown: 20 * MIN,
    });
    expect(sum(s.ms)).toBe(s.totalMs);
  });

  it('counts everything unknown without a record, and a long gap as unknown', () => {
    expect(splitStages(T0, T0 + HOUR, undefined).ms.unknown).toBe(HOUR);
    const a = foldStage(undefined, { at: T0, isDraft: true, working: true, spans: [] });
    const b = foldStage(a, { at: T0 + 2 * HOUR, isDraft: true, working: true, spans: [] });
    const s = splitStages(T0, T0 + 2 * HOUR, b);
    expect(s.ms.unknown).toBe(2 * HOUR);
    expect(sum(s.ms)).toBe(s.totalMs);
  });

  it('restarts ready when a PR returns to draft', () => {
    let r = foldStage(undefined, { at: T0, isDraft: false, working: false, spans: [] });
    r = foldStage(r, { at: T0 + MIN, isDraft: true, working: false, spans: [] });
    expect(r.readyAt).toBeUndefined();
    r = foldStage(r, { at: T0 + 2 * MIN, isDraft: undefined, working: false, spans: [] });
    expect(r.readyAt).toBeUndefined();
  });

  it('reports totals that add up and names the largest measured stage', () => {
    const report = computeStageReport([
      splitStages(T0, T0 + 140 * MIN, rec, 600),
      splitStages(T0, T0 + HOUR, undefined),
    ]);
    const total = STAGES.reduce((n, s) => n + report.stages[s].totalHours, 0);
    expect(total).toBeCloseTo(report.totalHours, 1);
    expect(report.ci.totalHours).toBe(0.17);
    expect(describeLargestStage(report)).toBe(
      'Largest stage: work in progress, 20% of the time (0.67h in all, p90 0.67h); unknown time is larger, 40%.',
    );
    expect(describeLargestStage(computeStageReport([]))).toContain('Largest stage: unknown');
  });
});

describe('records of the board and the tick', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'kpi-stages-'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    removeFixtureDir(dir);
  });

  const write = (file: string, value: unknown): void => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), JSON.stringify(value));
  };

  it('sees a session in the roster or the claim', () => {
    const now = T0 + HOUR;
    expect(isTaskWorking(dir, 'AISDLC-1', now)).toBe(false);
    write('inflight/AISDLC-1.state.json', { lastHeartbeat: iso(0) });
    expect(isTaskWorking(dir, 'AISDLC-1', now)).toBe(false);
    write('inflight/AISDLC-1.state.json', { lastHeartbeat: iso(45) });
    expect(isTaskWorking(dir, 'AISDLC-1', now)).toBe(true);
    write('hierarchy.json', {
      sessions: [{ role: 'executor', status: 'running', name: 'x-executor-aisdlc-2' }],
    });
    expect(isTaskWorking(dir, 'AISDLC-2', now)).toBe(true);
    expect(isTaskWorking(dir, 'AISDLC-3', now)).toBe(false);
  });

  it('the tick records the stages from local files and calls no gh', () => {
    const bin = path.join(dir, 'bin');
    const calls = path.join(dir, 'gh-calls');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${calls}"\n`, { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
    const timings = path.join(dir, 'timings.jsonl');
    writeFileSync(
      timings,
      `${JSON.stringify(span(10, 5, { kind: 'wait', name: 'verify-slot', waitedOn: 'a free slot' }))}\n`,
    );
    vi.stubEnv('AI_SDLC_TIMINGS_FILE', timings);
    write('inflight/aisdlc-1.state.json', { lastHeartbeat: iso(0) });
    const pr = { number: 1, headRefName: 'ai-sdlc/aisdlc-1-x', createdAt: iso(0) };
    const other = { number: 2, headRefName: 'ai-sdlc/release', createdAt: iso(0) };
    const tick = (m: number, isDraft: boolean, listed: FlowPr[] = []) => {
      write('pr-snapshot.json', {
        fetchedAt: iso(m),
        prs: listed.length ? [] : [{ ...pr, isDraft }, other],
      });
      return refreshFlowKpis(dir, listed, new Date(T0 + m * MIN))!;
    };
    tick(10, true);
    tick(20, true);
    tick(30, false);
    const report = tick(40, false, [{ ...pr, state: 'MERGED', mergedAt: iso(40) }]);

    expect(readObservations(dir)?.prs['1']?.stages?.readyAt).toBe(T0 + 30 * MIN);
    const stages = report.timeToLand.stages!;
    expect(stages.stages['verify-wait'].totalHours).toBe(0.08);
    expect(stages.stages.ready.totalHours).toBe(0.17);
    expect(renderFlowText(report)).toContain('waiting for a verify slot: p50 0.08h');
    expect(() => readFileSync(calls)).toThrow();
  });
});

describe('window and repair (AISDLC-1989)', () => {
  const NOW = new Date(T0 + 200 * MIN);
  const landed = (number: number): FlowPr => ({
    number,
    headRefName: `ai-sdlc/aisdlc-${number}-x`,
    state: 'MERGED',
    createdAt: iso(0),
    mergedAt: iso(100),
  });

  it('leaves a PR without a stage record out of the shares and counts it', () => {
    const stages = foldStage(undefined, {
      at: T0 + 10 * MIN,
      isDraft: false,
      working: false,
      spans: [],
    });
    const obs = {
      snapshotAt: iso(10),
      prs: {
        '1': {
          head: 'a',
          rounds: 0,
          state: null,
          at: iso(10),
          seconds: { DIRTY: 0, BEHIND: 0, CI: 0, REVIEW: 0 },
          lastSeen: iso(10),
          stages,
        },
      },
    };
    const alone = computeFlowKpis([landed(1)], obs, NOW).timeToLand.stages!;
    const report = computeFlowKpis([landed(1), landed(2), landed(3)], obs, NOW);
    const both = report.timeToLand.stages!;
    expect(both.stages).toEqual(alone.stages);
    expect(describeLargestStage(both)).toBe(describeLargestStage(alone));
    expect(report.timeToLand.count).toBe(3);
    expect(both.noRecord).toBe(2);
    expect(renderFlowText(report)).toContain('2 landed PRs with no stage record left out');
  });

  it('names the window and the real start when the list was cut', () => {
    const day = 24 * 60 * MIN;
    const render = (createdAt: string, limit: number) => {
      const list = [landed(1), { ...landed(2), createdAt }];
      const since = listStart(list, limit);
      return renderFlowText(computeFlowKpis(list, undefined, NOW, since));
    };
    const old = new Date(NOW.getTime() - 10 * day).toISOString();
    for (const [createdAt, start] of [
      [old, old],
      [iso(20), iso(0)],
    ]) {
      const text = render(createdAt!, 2);
      expect(text).toContain(`time-to-land (7d, of PRs opened since ${start}, n=`);
      expect(text).toContain(`time-to-land stages (7d, of PRs opened since ${start}, n=0`);
    }
    const whole = render(old, 3);
    expect(whole).toContain('time-to-land (7d, n=');
    expect(whole).toContain('time-to-land stages (7d, n=0');
    expect(whole).not.toContain('opened since');
  });

  it('reads only the newest pr-ready row of a head', () => {
    const row = (conclusion: string, m: number) => ({
      name: 'ai-sdlc/pr-ready',
      status: 'COMPLETED',
      conclusion,
      startedAt: iso(m),
      completedAt: iso(m + 30),
    });
    // The replaced run can complete after its successor, so the start decides.
    expect(gateOf([row('FAILURE', 0), row('SUCCESS', 10)])).toBe('passed');
    expect(gateOf([row('SUCCESS', 10), row('FAILURE', 0)])).toBe('passed');
    expect(gateOf([row('SUCCESS', 0), row('FAILURE', 10)])).toBe('failed');
    const running = {
      name: 'ai-sdlc/pr-ready',
      status: 'IN_PROGRESS',
      conclusion: '',
      startedAt: iso(10),
      completedAt: '0001-01-01T00:00:00Z',
    };
    expect(gateOf([row('FAILURE', 0), running])).toBeUndefined();
    const untimed = { name: 'ai-sdlc/pr-ready', status: 'COMPLETED', conclusion: 'FAILURE' };
    expect(gateOf([untimed, row('SUCCESS', 10)])).toBe('failed');
  });

  it('reads the gate from the rollup check, else from every check', () => {
    const check = (name: string, conclusion: string) => ({
      name,
      conclusion,
      status: 'COMPLETED',
    });
    expect(gateOf(undefined)).toBeUndefined();
    expect(gateOf([check('lint', 'FAILURE'), check('ai-sdlc/pr-ready', 'SUCCESS')])).toBe('passed');
    expect(gateOf([check('lint', 'FAILURE')])).toBe('failed');
    expect(gateOf([{ context: 'ci', state: 'ERROR' }])).toBe('failed');
    expect(gateOf([check('lint', 'FAILURE'), { name: 'test', status: 'IN_PROGRESS' }])).toBe(
      undefined,
    );
  });

  it('shows 80 minutes of waiting for a repair, then the repair, and adds up', () => {
    let rec: StageRecord | undefined;
    // Ready at 10, failed at 20, a session from 100, checks running at 110, green at 120.
    for (let m = 10; m <= 130; m += 10) {
      rec = foldStage(rec, {
        at: T0 + m * MIN,
        isDraft: false,
        working: m === 100 || m === 110,
        gate: m >= 20 && m <= 100 ? 'failed' : m === 110 ? undefined : 'passed',
        spans: [],
      });
    }
    const s = splitStages(T0, T0 + 130 * MIN, rec);
    expect(s.ms['repair-wait']).toBe(80 * MIN);
    expect(s.ms.repair).toBe(20 * MIN);
    expect(s.ms.ready).toBe(20 * MIN);
    expect(sum(s.ms)).toBe(s.totalMs);

    // A return to draft afterwards keeps the repair time as its own stage.
    const back = foldStage(rec, { at: T0 + 140 * MIN, isDraft: true, working: true, spans: [] });
    const t = splitStages(T0, T0 + 150 * MIN, back);
    expect(t.ms['repair-wait']).toBe(80 * MIN);
    expect(sum(t.ms)).toBe(t.totalMs);
  });

  it('the tick records the wait from the snapshot and still calls no gh', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kpi-repair-'));
    try {
      const bin = path.join(dir, 'bin');
      const calls = path.join(dir, 'gh-calls');
      mkdirSync(bin);
      writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${calls}"\n`, { mode: 0o755 });
      vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
      vi.stubEnv('AI_SDLC_TIMINGS_FILE', 'off');
      const pr = {
        number: 1,
        headRefName: 'ai-sdlc/aisdlc-1-x',
        createdAt: iso(0),
        isDraft: false,
        statusCheckRollup: [
          { name: 'ai-sdlc/pr-ready', status: 'COMPLETED', conclusion: 'FAILURE' },
        ],
      };
      const tick = (m: number, listed: FlowPr[]) => {
        writeFileSync(
          path.join(dir, 'pr-snapshot.json'),
          JSON.stringify({ fetchedAt: iso(m), prs: m > 90 ? [] : [pr] }),
        );
        return refreshFlowKpis(dir, listed, new Date(T0 + m * MIN))!;
      };
      for (let m = 10; m <= 90; m += 10) tick(m, []);
      const other = { ...landed(2), headRefName: 'ai-sdlc/release' };
      const full = [landed(1), ...Array.from({ length: 299 }, () => other)];
      const report = tick(100, full);
      expect(report.timeToLand.stages!.stages['repair-wait'].totalHours).toBe(1.33);
      expect(report.timeToLand.since).toBe(iso(0));
      expect(() => readFileSync(calls)).toThrow();
    } finally {
      vi.unstubAllEnvs();
      removeFixtureDir(dir);
    }
  });
});
