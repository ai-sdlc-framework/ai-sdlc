/**
 * AISDLC-1533 — the read model behind the `KPI` status lines and the digest "KPI episodes" section.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  appendDecisionEvent,
  makeKpiAcknowledgedEvent,
  makeOperatorAnsweredEvent,
  readDecisionEvents,
} from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import {
  buildOperatorDigest,
  renderKpiEpisodesSection,
  renderOperatorDigestMarkdown,
} from '../decisions/operator-digest.js';
import {
  BREACH_STATE_FILENAME,
  episodeViews,
  formatSpan,
  median,
  ownerTotals,
} from './episode-view.js';
import { foldDecisionEvents } from '../decisions/projection.js';
import { KPI_CONFIG_REL } from './targets.js';
import { kpiStatusLines } from './status-lines.js';

const H = 3_600_000;
const T0 = Date.parse('2026-03-01T00:00:00.000Z');
const at = (h: number): Date => new Date(T0 + h * H);

let work: string;
let board: string;
beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), 'kpi-view-'));
  board = path.join(work, 'board');
  mkdirSync(board, { recursive: true });
});
afterEach(() => removeFixtureDir(work));

function open(id: string, kpi: string, hours: number, owner = 'operator-dispatch', ref?: string) {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: id,
      source: 'ad-hoc',
      scope: `kpi:${kpi}`,
      summary: `KPI ${kpi} past target`,
      body: `Target: 1; owner ${owner}; closes after 4h within target.`,
      options: [
        { id: 'mitigate', description: 'm' },
        { id: 'recovered', description: 'r' },
      ],
      ...(ref ? { contextRef: ref } : {}),
      by: 'operator-dispatch',
      now: at(hours),
    }),
    { workDir: work },
  );
}
const ack = (id: string, hours: number, cause = 'ci', causeText?: string) =>
  appendDecisionEvent(
    makeKpiAcknowledgedEvent({
      decisionId: id,
      cause,
      ...(causeText ? { causeText } : {}),
      mitigations: ['rerun CI', 'split the task'],
      by: 'operator-dispatch',
      now: at(hours),
    }),
    { workDir: work },
  );
const recover = (id: string, hours: number) =>
  appendDecisionEvent(
    makeOperatorAnsweredEvent({
      decisionId: id,
      chosenOptionId: 'recovered',
      rationale: 'back',
      by: 'operator-dispatch',
      now: at(hours),
    }),
    { workDir: work },
  );

describe('helpers', () => {
  it('formats spans and medians', () => {
    expect(formatSpan(undefined)).toBe('none');
    expect(formatSpan(30 * 60_000)).toBe('30m');
    expect(formatSpan(H)).toBe('1h');
    expect(formatSpan(1.5 * H)).toBe('1h 30m');
    expect(formatSpan(48 * H)).toBe('2d');
    expect(formatSpan(51 * H)).toBe('2d 3h');
    expect(median([])).toBeUndefined();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('kpiStatusLines', () => {
  it('prints no line when nothing is breached', () => {
    expect(kpiStatusLines(work, board, at(5))).toEqual([]);
    open('DEC-0001', 'time-to-land', 0);
    recover('DEC-0001', 3);
    expect(kpiStatusLines(work, board, at(5))).toEqual([]);
  });

  it('prints one line per breached KPI, with ack state', () => {
    mkdirSync(path.join(work, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      path.join(work, KPI_CONFIG_REL),
      [
        'apiVersion: ai-sdlc.io/v1alpha1',
        'kind: KpiConfig',
        'spec:',
        '  time-to-land: { target: 24, window: 24h, owner: operator-dispatch, breachAfter: 1h, acknowledgeWithin: 2h }',
      ].join('\n'),
    );
    writeFileSync(
      path.join(board, BREACH_STATE_FILENAME),
      JSON.stringify({
        kpis: { 'time-to-land': { series: [{ at: 'x', value: 'p90 30h' }] } },
      }),
    );
    open('DEC-0001', 'time-to-land', 0);
    open('DEC-0002', 'open-task-prs', 1);
    ack('DEC-0002', 2, 'other', 'vendor outage');
    const lines = kpiStatusLines(work, board, at(5));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('KPI time-to-land: breached, episode DEC-0001 open 5h, now p90 30h');
    expect(lines[0]).toContain('target 24');
    expect(lines[0]).toContain(`not acknowledged, window ends ${at(2).toISOString()}`);
    expect(lines[1]).toContain('KPI open-task-prs: breached, episode DEC-0002 open 4h');
    expect(lines[1]).toContain('cause: other: vendor outage');
  });
});

describe('episode views and the digest section', () => {
  it('totals per owner and renders open and closed episodes', () => {
    open('DEC-0001', 'time-to-land', 0);
    ack('DEC-0001', 1, 'ci');
    recover('DEC-0001', 5);
    open('DEC-0002', 'time-to-land', 10, 'operator-dispatch', 'DEC-0001');
    open('DEC-0003', 'landing-ratio', 2, 'planner');
    const events = readDecisionEvents({ workDir: work }).events;
    const views = episodeViews([...foldDecisionEvents(events).values()]);
    expect(views.map((v) => [v.id, v.state, v.recovered])).toEqual([
      ['DEC-0001', 'closed', true],
      ['DEC-0003', 'open', false],
      ['DEC-0002', 'open', false],
    ]);
    expect(views[0]).toMatchObject({ timeToAcknowledgeMs: H, timeToRecoverMs: 5 * H });
    expect(ownerTotals(views)).toEqual([
      {
        owner: 'operator-dispatch',
        opened: 2,
        medianTimeToAcknowledgeMs: H,
        medianTimeToRecoverMs: 5 * H,
        reopens: 1,
      },
      { owner: 'planner', opened: 1, reopens: 0 },
    ]);

    const digest = buildOperatorDigest(events, at(-1).toISOString(), at(12));
    const text = renderOperatorDigestMarkdown(digest);
    expect(text).toContain('## KPI episodes (3)');
    expect(text).toContain('**DEC-0001** time-to-land (owner operator-dispatch): closed');
    expect(text).toContain('cause: CI red or slow');
    expect(text).toContain('mitigations: rerun CI; split the task');
    expect(text).toContain('time to acknowledge: 1h; time to recover: 5h');
    expect(text).toContain('cause: not acknowledged');
    expect(text).toContain('time to recover: still open');
    expect(text).toContain(
      '- operator-dispatch: 2 opened, median time to acknowledge 1h, median time to recover 5h, 1 reopened',
    );
    expect(text).toContain('- planner: 1 opened, median time to acknowledge none');
  });

  it('omits the section when there are no episodes, and drops old closed ones', () => {
    open('DEC-0009', 'time-to-land', 0);
    recover('DEC-0009', 1);
    const events = readDecisionEvents({ workDir: work }).events;
    const later = buildOperatorDigest(events, at(5).toISOString(), at(12));
    expect(later.kpiEpisodes).toBeUndefined();
    expect(renderKpiEpisodesSection(later)).toEqual([]);
    expect(renderOperatorDigestMarkdown(later)).not.toContain('KPI episodes');
    const none = buildOperatorDigest([], at(5).toISOString(), at(12));
    expect(renderOperatorDigestMarkdown(none)).not.toContain('KPI episodes');
  });
});
