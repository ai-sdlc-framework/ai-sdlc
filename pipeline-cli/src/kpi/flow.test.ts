import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  appendOpenSample,
  classifyBlockedState,
  computeFlowKpis,
  foldObservations,
  type Observations,
  HISTORY_FILENAME,
  readHistory,
  refreshFlowKpis,
  renderFlowText,
  type FlowPr,
} from './flow.js';
import { KPI_REGISTRY } from './registry.js';

const NOW = new Date('2026-12-06T12:00:00Z');
const h = (hoursAgo: number): string =>
  new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString();

const prs: FlowPr[] = [
  {
    number: 1,
    headRefName: 'ai-sdlc/aisdlc-1-a',
    state: 'MERGED',
    createdAt: h(30),
    mergedAt: h(28),
  },
  {
    number: 2,
    headRefName: 'ai-sdlc/aisdlc-2-a',
    state: 'MERGED',
    createdAt: h(10),
    mergedAt: h(6),
  },
  { number: 3, headRefName: 'ai-sdlc/aisdlc-3-a', state: 'OPEN', createdAt: h(50) },
  {
    number: 4,
    headRefName: 'ai-sdlc/aisdlc-4-a',
    state: 'CLOSED',
    createdAt: h(20),
    closedAt: h(2),
  },
  { number: 5, headRefName: 'dependabot/x', state: 'OPEN', createdAt: h(500) },
  {
    number: 6,
    headRefName: 'ai-sdlc/aisdlc-6-a',
    state: 'MERGED',
    createdAt: h(900),
    mergedAt: h(800),
  },
];

describe('registry', () => {
  it('pins the six KPIs', () => {
    expect(KPI_REGISTRY.map((k) => [k.id, k.defaultOwner])).toEqual([
      ['time-to-land', 'operator-dispatch'],
      ['open-task-prs', 'operator-dispatch'],
      ['landing-ratio', 'operator-dispatch'],
      ['rework-rounds', 'operator-dispatch'],
      ['time-blocked', 'operator-dispatch'],
      ['closed-unmerged', 'planner'],
    ]);
    for (const k of KPI_REGISTRY) expect(k.definition && k.direction && k.window).toBeTruthy();
  });
});

describe('computeFlowKpis', () => {
  it('computes GitHub-only values and ignores local state', () => {
    const a = computeFlowKpis(prs, undefined, NOW);
    const obs = foldObservations(undefined, [], h(1), NOW);
    const b = computeFlowKpis(prs, obs, NOW);
    expect(a.timeToLand).toEqual(b.timeToLand);
    expect(a.timeToLand.count).toBe(2);
    expect(a.timeToLand.p50Hours).toBe(3);
    expect(a.timeToLand.p90Hours).toBe(4);
    expect(a.openTaskPrs.count).toBe(1);
    expect(Math.round(a.openTaskPrs.oldestAgeHours ?? 0)).toBe(50);
    expect(a.closedUnmerged.count).toBe(1);
    expect(a.landingRatio.landed).toBe(2);
    expect(a.landingRatio.opened).toBe(4);
    expect(a.openTaskPrs).toEqual(b.openTaskPrs);
    expect(a.landingRatio).toEqual(b.landingRatio);
    expect(a.closedUnmerged).toEqual(b.closedUnmerged);
  });

  it('marks rework-rounds and time-blocked per checkout in text and JSON', () => {
    const r = computeFlowKpis(prs, undefined, NOW);
    expect(r.reworkRounds.perCheckout).toBe(true);
    expect(r.timeBlocked.perCheckout).toBe(true);
    const text = renderFlowText(r);
    expect(text.match(/\[per checkout\]/g)).toHaveLength(2);
    expect(text).toContain('time-to-land');
    expect(text).toContain('closed-unmerged');
  });

  it('computes rework rounds and time per state from observations', () => {
    const open = (head: string, mss: string): FlowPr => ({
      number: 2,
      headRefName: 'ai-sdlc/aisdlc-2-a',
      state: 'OPEN',
      createdAt: h(10),
      headRefOid: head,
      mergeStateStatus: mss,
    });
    let o = foldObservations(undefined, [open('a', 'DIRTY')], h(8), NOW);
    o = foldObservations(o, [open('b', 'BEHIND')], h(6), NOW);
    expect(foldObservations(o, [open('c', 'CLEAN')], h(6), NOW)).toBe(o);
    const r = computeFlowKpis(prs, o, NOW);
    expect(r.reworkRounds.p90).toBe(1);
    // AISDLC-1594: the interval is credited to the state at its end (BEHIND).
    expect(r.timeBlocked.hours.BEHIND).toBe(2);
  });

  it('classifies blocked states', () => {
    const base = { headRefName: 'x', createdAt: h(1) };
    expect(classifyBlockedState({ ...base, isDraft: true })).toBeNull();
    expect(classifyBlockedState({ ...base, mergeStateStatus: 'DIRTY' })).toBe('DIRTY');
    expect(classifyBlockedState({ ...base, mergeStateStatus: 'BEHIND' })).toBe('BEHIND');
    expect(classifyBlockedState({ ...base, statusCheckRollup: [{ status: 'IN_PROGRESS' }] })).toBe(
      'CI',
    );
    expect(classifyBlockedState({ ...base, statusCheckRollup: [{ state: 'PENDING' }] })).toBe('CI');
    expect(classifyBlockedState({ ...base, statusCheckRollup: [{ status: 'COMPLETED' }] })).toBe(
      'REVIEW',
    );
  });
});

describe('history and tick refresh', () => {
  it('appends a sample per snapshot refresh and prunes old ones', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kpi-'));
    appendOpenSample(dir, { at: h(24 * 40), count: 9, oldestAgeMs: 1 }, NOW);
    appendOpenSample(dir, { at: h(1), count: 2, oldestAgeMs: 5 }, NOW);
    expect(readHistory(dir).map((s) => s.count)).toEqual([2]);

    const snap = (at: string): string =>
      JSON.stringify({
        fetchedAt: at,
        prs: [{ number: 3, headRefName: 'ai-sdlc/aisdlc-3-a', createdAt: h(50), headRefOid: 'a' }],
      });
    writeFileSync(path.join(dir, 'pr-snapshot.json'), snap(h(0.5)));
    const r = refreshFlowKpis(
      dir,
      prs.filter((p) => p.state !== 'OPEN'),
      NOW,
    );
    expect(r?.openTaskPrs.count).toBe(1);
    refreshFlowKpis(dir, undefined, NOW);
    const hist = readHistory(dir);
    expect(hist).toHaveLength(2);
    expect(hist[1]).toMatchObject({ at: h(0.5), count: 1 });
    expect(readFileSync(path.join(dir, HISTORY_FILENAME), 'utf-8').trim().split('\n')).toHaveLength(
      2,
    );
    expect(
      JSON.parse(readFileSync(path.join(dir, 'kpi-flow.json'), 'utf-8')).openTaskPrs.count,
    ).toBe(1);
  });

  it('returns undefined without a snapshot and tolerates torn history', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kpi-'));
    expect(refreshFlowKpis(dir, undefined, NOW)).toBeUndefined();
    writeFileSync(path.join(dir, HISTORY_FILENAME), '{bad\n');
    expect(readHistory(dir)).toEqual([]);
  });

  it('makes no gh call: the module does not import a runner', () => {
    const src = readFileSync(path.join(__dirname, 'flow.ts'), 'utf-8');
    expect(src).not.toMatch(/child_process|CommandRunner|sleep|setTimeout/);
  });
});

describe('time blocked crediting (AISDLC-1594)', () => {
  const pr3532 = (at: string, mergeStateStatus: string): FlowPr => ({
    number: 3532,
    headRefName: 'ai-sdlc/aisdlc-1564-x',
    state: 'OPEN',
    createdAt: '2026-12-13T16:00:00Z',
    mergeStateStatus,
    headRefOid: at.startsWith('16:4') ? 'b' : 'a',
    statusCheckRollup: [{ status: 'COMPLETED' }],
  });
  const fold = (steps: [string, string][]): Observations | undefined => {
    let o: Observations | undefined;
    for (const [t, st] of steps) {
      const iso = `2026-12-13T${t}Z`;
      o = foldObservations(o, [pr3532(t, st)], iso, new Date(iso));
    }
    return o;
  };

  it('replays PR 3532: an UNKNOWN first sample then DIRTY until the rebase push', () => {
    const o = fold([
      ['16:20:00', 'CLEAN'],
      ['16:26:30', 'UNKNOWN'],
      ['16:31:30', 'DIRTY'],
      ['16:40:00', 'DIRTY'],
      ['16:48:30', 'CLEAN'],
    ]);
    const s = o!.prs['3532'].seconds;
    expect(s.DIRTY / 60).toBeGreaterThanOrEqual(20);
    // The interval that starts at UNKNOWN is never credited to REVIEW or CI.
    expect(s.REVIEW / 60).toBeCloseTo(6.5, 1);
  });

  it('credits an interval to DIRTY when the PR went DIRTY between snapshots', () => {
    const o = fold([
      ['10:00:00', 'CLEAN'],
      ['10:10:00', 'DIRTY'],
    ]);
    expect(o!.prs['3532'].seconds.DIRTY).toBe(600);
    expect(o!.prs['3532'].seconds.REVIEW).toBe(0);
  });

  it('credits no state to UNKNOWN', () => {
    expect(classifyBlockedState({ ...pr3532('10:00:00', 'UNKNOWN') })).toBeNull();
  });

  it('credits the last interval once when the PR leaves the open list', () => {
    let o = fold([
      ['10:00:00', 'CLEAN'],
      ['10:10:00', 'CLEAN'],
    ]);
    o = foldObservations(o, [], '2026-12-13T10:30:00Z', new Date('2026-12-13T10:30:00Z'));
    expect(o.prs['3532'].seconds.REVIEW).toBe(1800);
    expect(o.prs['3532'].left).toBe(true);
    o = foldObservations(o, [], '2026-12-13T11:00:00Z', new Date('2026-12-13T11:00:00Z'));
    expect(o.prs['3532'].seconds.REVIEW).toBe(1800);
  });
});
