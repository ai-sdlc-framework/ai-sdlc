/**
 * AISDLC-1533 — the CLI path that records the cause and mitigations of a KPI breach episode.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDecisionsCli } from './decisions.js';
import { validateDecisionEvent } from '../decisions/decision-record.js';
import { appendDecisionEvent, readDecisionEvents } from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { projectDecision } from '../decisions/projection.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { episodeView } from '../kpi/episode-view.js';
import { KPI_CAUSES, kpiCauseProblem } from '../kpi/causes.js';

const savedArgv = process.argv;
const savedFlag = process.env.AI_SDLC_DECISION_CATALOG;
const savedPersist = process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST;
let tmp: string;
let errs: string[];
let outs: string[];

const OPENED = new Date('2026-03-01T00:00:00.000Z');

function openEpisode(id: string, scope: string): void {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: id,
      source: 'ad-hoc',
      scope,
      summary: 'KPI past target',
      body: 'Target: 1; owner operator-dispatch; closes after 4h within target.',
      options: [
        { id: 'mitigate', description: 'record' },
        { id: 'recovered', description: 'back' },
      ],
      by: 'operator-dispatch',
      now: OPENED,
    }),
    { workDir: tmp },
  );
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cli-dec-kpi-ack-'));
  errs = [];
  outs = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => {
    outs.push(String(c));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((c) => {
    errs.push(String(c));
    return true;
  });
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`process.exit(${code})`);
  });
  process.env.AI_SDLC_DECISION_CATALOG = 'experimental';
  process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST = '1';
  openEpisode('DEC-0001', 'kpi:time-to-land');
  openEpisode('DEC-0002', 'workspace');
});

afterEach(() => {
  process.argv = savedArgv;
  if (savedFlag === undefined) delete process.env.AI_SDLC_DECISION_CATALOG;
  else process.env.AI_SDLC_DECISION_CATALOG = savedFlag;
  if (savedPersist === undefined) delete process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST;
  else process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST = savedPersist;
  vi.restoreAllMocks();
  removeFixtureDir(tmp);
});

async function ack(...args: string[]): Promise<void> {
  process.argv = ['node', 'cli-decisions', '--work-dir', tmp, 'kpi-ack', ...args];
  await buildDecisionsCli().parseAsync();
}

const events = () =>
  readDecisionEvents({ workDir: tmp }).events.filter((e) => e.type === 'kpi-acknowledged');

describe('kpi-ack', () => {
  it('records the cause and mitigations on the episode and stamps the acknowledgement time', async () => {
    await ack(
      'DEC-0001',
      '--cause',
      'review-backlog',
      '--mitigation',
      'ping reviewers',
      '--mitigation',
      'queue a review rota task',
    );
    const [evt] = events();
    expect(evt).toMatchObject({
      type: 'kpi-acknowledged',
      decisionId: 'DEC-0001',
      cause: 'review-backlog',
      mitigations: ['ping reviewers', 'queue a review rota task'],
      by: 'operator-dispatch',
    });
    expect(validateDecisionEvent(evt)).toBeNull();
    const view = episodeView(projectDecision('DEC-0001', { workDir: tmp })!);
    expect(view.cause).toBe('review-backlog');
    expect(view.mitigations).toEqual(['ping reviewers', 'queue a review rota task']);
    expect(view.acknowledgedAt).toBe(evt.ts);
    expect(view.timeToAcknowledgeMs).toBe(Date.parse(evt.ts) - OPENED.getTime());
    // It changes no lifecycle: the episode stays open until the KPI recovers.
    expect(projectDecision('DEC-0001', { workDir: tmp })!.status.lifecycle).toBe('open');
  });

  it('accepts every cause on the fixed list; other needs text', async () => {
    for (const cause of KPI_CAUSES.filter((c) => c !== 'other')) {
      expect(kpiCauseProblem(cause, undefined)).toBeUndefined();
    }
    await ack(
      'DEC-0001',
      '--cause',
      'other',
      '--cause-text',
      'GitHub outage',
      '--mitigation',
      'wait',
    );
    expect(events()[0]).toMatchObject({ cause: 'other', causeText: 'GitHub outage' });
    expect(episodeView(projectDecision('DEC-0001', { workDir: tmp })!).causeText).toBe(
      'GitHub outage',
    );
  });

  it('refuses an unknown cause and writes nothing', async () => {
    await expect(ack('DEC-0001', '--cause', 'gremlins', '--mitigation', 'x')).rejects.toThrow(
      'process.exit(1)',
    );
    expect(errs.join('')).toContain('cause must be one of');
    expect(events()).toEqual([]);
  });

  it('refuses other without text', async () => {
    await expect(ack('DEC-0001', '--cause', 'other', '--mitigation', 'x')).rejects.toThrow(
      'process.exit(1)',
    );
    expect(errs.join('')).toContain('cause other requires text');
    expect(events()).toEqual([]);
  });

  it('refuses a call with no mitigation, an unknown id and a decision that is not an episode', async () => {
    await expect(ack('DEC-0001', '--cause', 'ci', '--mitigation', ' ')).rejects.toThrow(
      'process.exit(1)',
    );
    expect(errs.join('')).toContain('at least one --mitigation');
    await expect(ack('DEC-0099', '--cause', 'ci', '--mitigation', 'x')).rejects.toThrow(
      'process.exit(1)',
    );
    expect(errs.join('')).toContain('decision not found: DEC-0099');
    await expect(ack('DEC-0002', '--cause', 'ci', '--mitigation', 'x')).rejects.toThrow(
      'process.exit(1)',
    );
    expect(errs.join('')).toContain('DEC-0002 is not a KPI episode');
    expect(events()).toEqual([]);
  });

  it('prints json on request', async () => {
    await ack('DEC-0001', '--cause', 'ci', '--mitigation', 'rerun', '--format', 'json');
    expect(JSON.parse(outs.join(''))).toMatchObject({
      ok: true,
      decisionId: 'DEC-0001',
      cause: 'ci',
      mitigations: ['rerun'],
    });
  });
});

describe('validateDecisionEvent for kpi-acknowledged', () => {
  const base = {
    eventVersion: 'v1',
    type: 'kpi-acknowledged',
    ts: '2026-03-01T01:00:00.000Z',
    decisionId: 'DEC-0001',
    cause: 'ci',
    mitigations: ['x'],
    by: 'operator-dispatch',
  };
  it('accepts a well formed event and refuses the malformed ones', () => {
    expect(validateDecisionEvent(base)).toBeNull();
    expect(validateDecisionEvent({ ...base, cause: 'nope' })).toContain('kpi-acknowledged');
    expect(validateDecisionEvent({ ...base, cause: 'other' })).toContain('requires text');
    expect(validateDecisionEvent({ ...base, mitigations: 'x' })).toContain('mitigations');
    expect(validateDecisionEvent({ ...base, by: '' })).toContain('by is required');
  });
});
