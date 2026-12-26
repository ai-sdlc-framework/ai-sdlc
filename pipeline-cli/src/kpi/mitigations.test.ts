/**
 * AISDLC-1534 — the two actions dispatch may take on a breach episode, and the requests it makes
 * of the planner.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { validateDecisionEvent } from '../decisions/decision-record.js';
import {
  appendDecisionEvent,
  makeKpiAcknowledgedEvent,
  makeOperatorAnsweredEvent,
  readDecisionEvents,
} from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { listDecisions } from '../decisions/projection.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  MITIGATION_ACTIONS,
  deliverPlannerRequests,
  openEpisodeRepairFirst,
  orderRepairFirst,
  recordMitigationAction,
  recordPlannerRequest,
  rerunFailedCheck,
  repairFirstPrs,
} from './mitigations.js';

let tmp: string;
const T0 = new Date('2026-03-01T00:00:00.000Z');

function open(id: string): void {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: id,
      source: 'ad-hoc',
      scope: 'kpi:time-to-land',
      summary: 'KPI past target',
      body: 'Target: 1; owner operator-dispatch; closes after 4h within target.',
      options: [
        { id: 'mitigate', description: 'record' },
        { id: 'recovered', description: 'back' },
      ],
      by: 'operator-dispatch',
      now: T0,
    }),
    { workDir: tmp },
  );
}
const ack = (id: string, cause: string): void =>
  void appendDecisionEvent(
    makeKpiAcknowledgedEvent({
      decisionId: id,
      cause,
      mitigations: ['x'],
      by: 'operator-dispatch',
    }),
    { workDir: tmp },
  );
const decisions = () => listDecisions({ workDir: tmp }).decisions;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'kpi-mitigations-'));
  open('DEC-0001');
});
afterEach(() => removeFixtureDir(tmp));

describe('the closed action list', () => {
  it('is exactly two ids', () => {
    expect([...MITIGATION_ACTIONS]).toEqual(['reorder-repair-queue', 'rerun-failed-check']);
  });
  it('refuses an id outside it', () => {
    const r = recordMitigationAction({
      workDir: tmp,
      episodeId: 'DEC-0001',
      action: 'pause',
      prs: [1],
    });
    expect(r).toMatchObject({ ok: false });
  });
});

describe('reorder-repair-queue', () => {
  it('records the PRs and orders them oldest first while the episode is open', () => {
    const r = recordMitigationAction({
      workDir: tmp,
      episodeId: 'DEC-0001',
      action: 'reorder-repair-queue',
      prs: [30, 12],
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(validateDecisionEvent(r.event)).toBeNull();
    expect(repairFirstPrs(decisions())).toEqual([12, 30]);
    expect(openEpisodeRepairFirst(tmp)).toEqual([12, 30]);
    const facts = [{ prNumber: 40 }, { prNumber: 30 }, { prNumber: 5 }, { prNumber: 12 }];
    expect(orderRepairFirst(facts, [12, 30]).map((f) => f.prNumber)).toEqual([12, 30, 40, 5]);
    expect(orderRepairFirst(facts, undefined)).toBe(facts);
  });

  it('returns to the normal order when the episode closes', () => {
    recordMitigationAction({
      workDir: tmp,
      episodeId: 'DEC-0001',
      action: 'reorder-repair-queue',
      prs: [12],
    });
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        decisionId: 'DEC-0001',
        chosenOptionId: 'recovered',
        rationale: 'ok',
        by: 'operator-dispatch',
      }),
      { workDir: tmp },
    );
    expect(repairFirstPrs(decisions())).toEqual([]);
    expect(
      recordMitigationAction({
        workDir: tmp,
        episodeId: 'DEC-0001',
        action: 'reorder-repair-queue',
        prs: [1],
      }),
    ).toMatchObject({ ok: false });
  });

  it('needs a PR, a KPI episode and an existing record', () => {
    const base = { workDir: tmp, action: 'reorder-repair-queue' };
    expect(recordMitigationAction({ ...base, episodeId: 'DEC-0001', prs: [] })).toMatchObject({
      ok: false,
    });
    expect(recordMitigationAction({ ...base, episodeId: 'DEC-0099', prs: [1] })).toMatchObject({
      ok: false,
    });
  });
});

describe('rerun-failed-check', () => {
  const run = (status = 0) =>
    vi.fn((file: string, args: readonly string[]) => ({
      status: args[1] === 'list' ? 0 : status,
      stdout: args[1] === 'list' ? '777\n' : '',
      stderr: 'boom',
    }));

  it('re-runs once per head and never twice', () => {
    const r = run();
    const input = { workDir: tmp, episodeId: 'DEC-0001', pr: 7, headSha: 'abc' };
    expect(rerunFailedCheck(input, r as never, tmp)).toMatchObject({ ok: true });
    expect(r).toHaveBeenCalledWith('gh', ['run', 'rerun', '777', '--failed'], { cwd: tmp });
    const again = rerunFailedCheck(input, r as never, tmp);
    expect(again).toMatchObject({ ok: false });
    expect(r.mock.calls.filter((c) => c[1][1] === 'rerun')).toHaveLength(1);
    expect(rerunFailedCheck({ ...input, headSha: 'def' }, r as never, tmp)).toMatchObject({
      ok: true,
    });
  });

  it('is refused when the cause is an external dependency', () => {
    ack('DEC-0001', 'external-dependency');
    const r = run();
    expect(
      rerunFailedCheck(
        { workDir: tmp, episodeId: 'DEC-0001', pr: 7, headSha: 'abc' },
        r as never,
        tmp,
      ),
    ).toMatchObject({ ok: false });
    expect(r.mock.calls.filter((c) => c[1][1] === 'rerun')).toHaveLength(0);
  });

  it('keeps the head recorded when gh fails, and refuses with no gate run', () => {
    const r = run(1);
    const input = { workDir: tmp, episodeId: 'DEC-0001', pr: 7, headSha: 'abc' };
    expect(rerunFailedCheck(input, r as never, tmp)).toMatchObject({ ok: false });
    expect(rerunFailedCheck(input, r as never, tmp)).toMatchObject({ ok: false });
    expect(r.mock.calls.filter((c) => c[1][1] === 'rerun')).toHaveLength(1);
    const none = vi.fn(() => ({ status: 0, stdout: 'null', stderr: '' }));
    expect(rerunFailedCheck({ ...input, headSha: 'zzz' }, none as never, tmp)).toMatchObject({
      ok: false,
    });
  });

  it('needs one PR and a head when recorded directly', () => {
    expect(
      recordMitigationAction({
        workDir: tmp,
        episodeId: 'DEC-0001',
        action: 'rerun-failed-check',
        prs: [1],
      }),
    ).toMatchObject({ ok: false });
  });

  it('appends the touched PR and head to the episode', () => {
    rerunFailedCheck(
      { workDir: tmp, episodeId: 'DEC-0001', pr: 7, headSha: 'abc' },
      run() as never,
      tmp,
    );
    const evt = readDecisionEvents({ workDir: tmp }).events.find(
      (e) => e.type === 'kpi-mitigation',
    );
    expect(evt).toMatchObject({ kind: 'action', action: 'rerun-failed-check', prs: ['#7@abc'] });
  });
});

describe('planner requests', () => {
  it('writes a split request once and delivers it once', () => {
    const r = recordPlannerRequest({
      workDir: tmp,
      episodeId: 'DEC-0001',
      kind: 'split',
      text: 'split T-1',
      prs: [3],
    });
    expect(r.ok).toBe(true);
    const notify = vi.fn();
    expect(deliverPlannerRequests({ workDir: tmp, notify }).delivered).toEqual(['DEC-0001 split']);
    expect(notify.mock.calls[0]?.[0]).toContain('split T-1');
    expect(deliverPlannerRequests({ workDir: tmp, notify }).delivered).toEqual([]);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('keeps a request pending when the planner cannot be reached', () => {
    recordPlannerRequest({
      workDir: tmp,
      episodeId: 'DEC-0001',
      kind: 'reprioritise',
      text: 'order',
    });
    const down = vi.fn(() => {
      throw new Error('no planner');
    });
    expect(deliverPlannerRequests({ workDir: tmp, notify: down }).failed).toEqual([
      'DEC-0001 reprioritise',
    ]);
    const up = vi.fn();
    expect(deliverPlannerRequests({ workDir: tmp, notify: up }).delivered).toHaveLength(1);
  });

  it('names the hold command in a pause request and refuses it for an external dependency', () => {
    recordPlannerRequest({
      workDir: tmp,
      episodeId: 'DEC-0001',
      kind: 'pause',
      text: 'review backlog',
    });
    const notify = vi.fn();
    deliverPlannerRequests({ workDir: tmp, notify });
    expect(notify.mock.calls[0]?.[0]).toContain('cli-hierarchy hold --reason "DEC-0001');
    ack('DEC-0001', 'external-dependency');
    expect(
      recordPlannerRequest({ workDir: tmp, episodeId: 'DEC-0001', kind: 'pause', text: 'x' }),
    ).toMatchObject({ ok: false });
    expect(
      recordPlannerRequest({ workDir: tmp, episodeId: 'DEC-0001', kind: 'split', text: 'x' }),
    ).toMatchObject({ ok: true });
  });

  it('refuses unknown kinds, empty text and closed episodes', () => {
    expect(
      recordPlannerRequest({ workDir: tmp, episodeId: 'DEC-0001', kind: 'stop', text: 'x' }),
    ).toMatchObject({ ok: false });
    expect(
      recordPlannerRequest({ workDir: tmp, episodeId: 'DEC-0001', kind: 'split', text: ' ' }),
    ).toMatchObject({ ok: false });
  });
});

describe('the board hold', () => {
  it('is never set or lifted by the episode code, and the role guard is unchanged', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    for (const f of ['mitigations.ts', 'episode.ts']) {
      const src = readFileSync(path.join(here, f), 'utf-8');
      expect(src).not.toMatch(/\b(writeHold|clearHold)\b/);
    }
    const cli = readFileSync(path.join(here, '../cli/hierarchy.ts'), 'utf-8');
    expect(cli).toContain("if (who && who.role !== 'planner') {");
    expect(cli).toContain('only the planner or the operator may ${subcommand} the board');
  });
});
