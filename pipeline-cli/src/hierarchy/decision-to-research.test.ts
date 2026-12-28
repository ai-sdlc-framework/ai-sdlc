import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appendDecisionEvent,
  makeOperatorAnsweredEvent,
  makeRoutingChangedEvent,
} from '../decisions/event-log.js';
import { decisionLedgerRel } from '../decisions/evidence-ledger.js';
import {
  markResearchFailed,
  markResearchRunning,
  requestResearch,
} from '../decisions/research-request.js';
import { legacyOpenedEvent } from '../__test-helpers/opened-event.js';
import { readDecisionToResearch, type WatchdogContext } from './handoff-readers.js';
import { HANDOFF_ROWS, resolveLimit } from './handoff-table.js';
import { parsePrLifecycleConfig, PR_LIFECYCLE_DEFAULTS } from './pr-lifecycle-config.js';
import { runWatchdog } from './watchdog.js';

const T0 = new Date('2026-12-06T08:00:00.000Z');
const NOW = new Date('2026-12-06T12:00:00.000Z');
const ROW = HANDOFF_ROWS.find((r) => r.id === 'decision-to-research')!;
let root: string;
let board: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'dec-research-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
  mkdirSync(path.join(root, 'backlog'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = (): WatchdogContext => ({
  boardDir: board,
  now: NOW,
  repoRoot: root,
  config: PR_LIFECYCLE_DEFAULTS,
  resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
  isAlive: () => true,
  env: {},
});

function open(
  id: string,
  route: 'operational' | 'design' | 'operator' | undefined,
  scope = 'task:AISDLC-1',
  now = T0,
): void {
  appendDecisionEvent(
    legacyOpenedEvent({
      by: 't',
      decisionId: id,
      source: 'subagent-escalation',
      scope,
      summary: 'pick one',
      options: [{ id: 'a', description: 'a' }],
      ...(route ? { escalation: { route, taskId: 'AISDLC-9', parked: false } } : {}),
      now,
    }),
    { workDir: root },
  );
}

const ids = (): string[] => readDecisionToResearch(ctx()).map((i) => i.id);

const report = () =>
  runWatchdog(board, {
    now: () => NOW,
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    isAlive: () => true,
    env: {},
    rows: [ROW],
    sendToPlanner: () => '1-a',
  });

describe('decision-to-research row', () => {
  it('counts an old planner-tier decision with no research as one gap', () => {
    open('DEC-0001', 'design');
    const r = report();
    expect(r.rows[0]!.pending).toEqual([
      {
        id: 'DEC-0001',
        since: T0.toISOString(),
        ageSeconds: 4 * 3600,
        detail: 'scope task:AISDLC-1; blocks task AISDLC-1',
        gap: true,
      },
    ]);
    expect(r.deliveries).toMatchObject([{ row: 'decision-to-research', item: 'DEC-0001' }]);
  });

  it('is not a gap within the 30 minute limit', () => {
    open('DEC-0001', 'design', 'task:AISDLC-1', new Date(NOW.getTime() - 29 * 60_000));
    expect(report().openGaps).toBe(0);
  });

  it('counts a decision with no tier only when the scope is a task', () => {
    open('DEC-0001', undefined);
    open('DEC-0002', undefined, 'rfc:RFC-0001');
    expect(ids()).toEqual(['DEC-0001']);
  });

  it('names the escalating task when the scope is not a task', () => {
    open('DEC-0001', 'design', 'rfc:RFC-0001');
    expect(readDecisionToResearch(ctx())[0]!.detail).toBe(
      'scope rfc:RFC-0001; blocks task AISDLC-9',
    );
  });

  it('counts from the time the decision reached the planner tier', () => {
    open('DEC-0001', 'operational');
    expect(ids()).toEqual([]);
    appendDecisionEvent(
      makeRoutingChangedEvent({
        decisionId: 'DEC-0001',
        fromTier: 'operational',
        toTier: 'design',
        by: 'framework',
        now: new Date('2026-12-06T09:00:00.000Z'),
      }),
      { workDir: root },
    );
    expect(readDecisionToResearch(ctx())[0]!.since).toBe('2026-12-06T09:00:00.000Z');
  });

  it('leaves out a decision with research running', () => {
    open('DEC-0001', 'design');
    const target = { projectRoot: root, boardDir: board, decisionId: 'DEC-0001' };
    requestResearch({ ...target, by: 'operator' });
    expect(ids()).toEqual(['DEC-0001']);
    markResearchRunning({ ...target, session: 'planner' });
    expect(ids()).toEqual([]);
    markResearchFailed({ ...target, reason: 'stopped' });
    expect(ids()).toEqual(['DEC-0001']);
  });

  it('leaves out a decision with a ledger attached', () => {
    open('DEC-0001', 'design');
    const ledger = path.join(root, decisionLedgerRel('DEC-0001'));
    mkdirSync(path.dirname(ledger), { recursive: true });
    writeFileSync(ledger, '{}');
    expect(ids()).toEqual([]);
  });

  it('leaves out operator-tier, class-(c) and answered decisions', () => {
    open('DEC-0001', 'operator');
    open('DEC-0002', 'design', 'dependency-limit:github');
    open('DEC-0003', 'design');
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        by: 't',
        decisionId: 'DEC-0003',
        chosenOptionId: 'a',
        now: new Date('2026-12-06T10:00:00.000Z'),
      }),
      { workDir: root },
    );
    expect(ids()).toEqual([]);
  });

  it('leaves out a KPI episode and still reports another scope in the same state', () => {
    open('DEC-0001', 'design', 'kpi:time-to-land');
    open('DEC-0002', 'design', 'rfc:RFC-0001');
    expect(ids()).toEqual(['DEC-0002']);
  });

  it('returns nothing without a repository root', () => {
    expect(readDecisionToResearch({ ...ctx(), repoRoot: undefined })).toEqual([]);
  });

  it('has a 30 minute limit that pr-lifecycle.yaml overrides', () => {
    expect(resolveLimit(ROW, ctx()).seconds).toBe(1800);
    const config = parsePrLifecycleConfig(
      'spec:\n  watchdog:\n    limitSeconds:\n      decision-to-research: 7200\n',
    );
    expect(resolveLimit(ROW, { ...ctx(), config })).toEqual({
      seconds: 7200,
      source: '.ai-sdlc/pr-lifecycle.yaml watchdog.limitSeconds.decision-to-research',
    });
  });
});
