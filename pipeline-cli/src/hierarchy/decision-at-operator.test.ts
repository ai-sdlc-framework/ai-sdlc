import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appendDecisionEvent,
  makeOperatorAnsweredEvent,
  makeRoutingChangedEvent,
} from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { readDecisionAtOperator, type WatchdogContext } from './handoff-readers.js';
import { HANDOFF_ROWS, resolveLimit } from './handoff-table.js';
import { PR_LIFECYCLE_DEFAULTS } from './pr-lifecycle-config.js';
import { sendChannel } from './watchdog-channel.js';
import { runWatchdog } from './watchdog.js';

const T0 = new Date('2026-12-06T08:00:00.000Z');
const NOW = new Date('2026-12-06T12:00:00.000Z');
let root: string;
let board: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'dec-operator-'));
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
  route: 'operational' | 'design' | 'operator',
  summary = 'pick one',
): void {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      by: 't',
      decisionId: id,
      source: 'subagent-escalation',
      scope: 'task:T-1',
      summary,
      options: [{ id: 'a', description: 'a' }],
      escalation: { route, taskId: 'T-1', parked: false },
      now: T0,
    }),
    { workDir: root },
  );
}
const move = (
  id: string,
  toTier: 'design' | 'operator',
  fromTier: 'operational' | 'design',
  at = '2026-12-06T09:00:00.000Z',
) =>
  appendDecisionEvent(
    makeRoutingChangedEvent({
      decisionId: id,
      fromTier,
      toTier,
      by: 'framework',
      now: new Date(at),
    }),
    { workDir: root },
  );

describe('decision-at-operator reader', () => {
  it('has a row that escalates and waits on a person', () => {
    const row = HANDOFF_ROWS.find((r) => r.id === 'decision-at-operator')!;
    expect(row.outcome).toBe('escalation');
    expect(resolveLimit(row, ctx()).seconds).toBe(3600);
  });

  it('returns an item for a decision promoted by timebox and one routed by hand or at filing', () => {
    open('DEC-0001', 'operational');
    move('DEC-0001', 'design', 'operational');
    move('DEC-0001', 'operator', 'design', '2026-12-06T09:30:00.000Z');
    open('DEC-0002', 'design');
    move('DEC-0002', 'operator', 'design');
    open('DEC-0003', 'operator', 'filed at the operator');
    const items = readDecisionAtOperator(ctx());
    expect(items.map((i) => i.id)).toEqual(['DEC-0001', 'DEC-0002', 'DEC-0003']);
    expect(items[0]).toMatchObject({ since: '2026-12-06T09:30:00.000Z', detail: 'pick one' });
    expect(items[2]).toMatchObject({ since: T0.toISOString(), detail: 'filed at the operator' });
  });

  it('returns nothing for an answered decision or one at another tier', () => {
    open('DEC-0001', 'operator');
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        by: 't',
        decisionId: 'DEC-0001',
        chosenOptionId: 'a',
        now: new Date('2026-12-06T10:00:00.000Z'),
      }),
      { workDir: root },
    );
    open('DEC-0002', 'design');
    open('DEC-0003', 'operational');
    expect(readDecisionAtOperator(ctx())).toEqual([]);
  });

  it('returns nothing without a repository root', () => {
    expect(readDecisionAtOperator({ ...ctx(), repoRoot: undefined })).toEqual([]);
  });
});

describe('the notice', () => {
  it('goes to the existing sender with the decision id and summary, no planner, no service', async () => {
    open('DEC-0007', 'operator', 'Which provider do we ship?');
    const rows = HANDOFF_ROWS.filter((r) => r.id === 'decision-at-operator');
    const report = runWatchdog(board, {
      now: () => NOW,
      resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
      isAlive: () => true,
      env: {},
      rows,
    });
    expect(report.rows[0]!.pending.map((p) => p.id)).toEqual(['DEC-0007']);
    expect(report.rows[0]!.pending[0]!.gap).toBe(true);
    const calls: string[][] = [];
    const run = (f: string, a: readonly string[]) => {
      calls.push([f, ...a]);
      return { status: 0, stdout: '', stderr: '' };
    };
    const go = (min: number) =>
      sendChannel(board, report, {
        run,
        now: new Date(NOW.getTime() + min * 60000),
        env: {},
        plannerRunning: () => false,
      });
    expect((await go(0)).length).toBe(1);
    const text = calls[0]!.join(' ');
    expect(text).toContain('DEC-0007');
    expect(text).toContain('Which provider do we ship?');
    // Repeats follow the 60 minute rule.
    expect((await go(30)).length).toBe(0);
    expect((await go(61)).length).toBe(1);
  });
});
