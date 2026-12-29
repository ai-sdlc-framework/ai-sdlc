import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { readObservations, refreshFlowKpis, renderFlowText, type FlowPr } from './flow.js';
import {
  computeStageReport,
  describeLargestStage,
  foldStage,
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

  it('sees a session in the roster, the claim or the session record', () => {
    const now = T0 + HOUR;
    expect(isTaskWorking(dir, 'AISDLC-1', now)).toBe(false);
    write('sessions/aisdlc-1.session.json', { lastHeartbeat: iso(0) });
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
    write('sessions/aisdlc-1.session.json', { lastHeartbeat: iso(0) });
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
