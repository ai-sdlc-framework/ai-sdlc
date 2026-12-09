import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { HandoffRow } from './handoff-table.js';
import { HANDOFF_ROWS } from './handoff-table.js';
import { formatWatchdogStatus, readWatchdogReport, runWatchdog } from './watchdog.js';
import {
  createPlannerSend,
  hasReceipt,
  isPushed,
  NOTICE_FILE,
  RECEIPT_DIR,
  REPORT_REPEAT_SECONDS,
} from './watchdog-notify.js';

const T0 = new Date('2026-12-06T12:00:00.000Z');
const OLD = '2026-12-06T10:00:00.000Z';
let root: string;
let board: string;
let clock: Date;
let sent: string[];
let nextId: number;

const deps = () => ({
  now: () => clock,
  resources: () => ({ availableBytes: null, loadAvg1: 0.5, cpus: 8 }),
  isAlive: () => true,
  env: {},
  sendToPlanner: (text: string) => {
    const id = `${1000 + nextId++}-abc`;
    sent.push(text.replace('{id}', id));
    return id;
  },
});

/** A table of one row whose reader returns the given items. */
const fakeRow = (
  id: string,
  outcome: HandoffRow['outcome'],
  items: { id: string; since?: string | null; detail?: string }[],
): HandoffRow => ({
  id,
  name: `Row ${id}`,
  marker: 'm',
  owner: 'o',
  limit: { kind: 'machine' },
  outcome,
  repairId: null,
  read: () => items.map((i) => ({ id: i.id, since: i.since ?? OLD, detail: i.detail })),
});

const receipt = (id: string): void => {
  const file = path.join(board, RECEIPT_DIR, `${id}.json`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ id, session: 'planner', at: clock.toISOString() }));
};
const advance = (seconds: number): void => {
  clock = new Date(clock.getTime() + seconds * 1000);
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'watchdog-notify-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
  clock = T0;
  sent = [];
  nextId = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the planner report (AISDLC-1525)', () => {
  it('sends one message per open gap and the next only after 60 minutes', () => {
    const rows = [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }, { id: 'pr-2' }])];
    runWatchdog(board, { ...deps(), rows });
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatch(
      /^\[watchdog-report 1000-abc\] row pr-to-merge \(Row pr-to-merge\): item pr-1, 7200s old, limit 90s/,
    );
    advance(REPORT_REPEAT_SECONDS - 1);
    runWatchdog(board, { ...deps(), rows });
    expect(sent).toHaveLength(2);
    advance(1);
    runWatchdog(board, { ...deps(), rows });
    expect(sent).toHaveLength(4);
  });

  it('sends again at once when a closed gap reopens', () => {
    runWatchdog(board, { ...deps(), rows: [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }])] });
    advance(30);
    runWatchdog(board, { ...deps(), rows: [fakeRow('pr-to-merge', 'report', [])] });
    advance(30);
    runWatchdog(board, { ...deps(), rows: [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }])] });
    expect(sent).toHaveLength(2);
  });

  it('pushes judgment down, cap 0 with queued work, a held PR past its limit and a stalled scheduler', () => {
    const live = fakeRow('component-liveness', 'repair', [
      { id: 'judgment', detail: 'judgment down: no judgment records' },
      { id: 'executor-cap', since: OLD, detail: 'cap 0 with 2 queued (limited by load headroom)' },
      { id: 'scheduler', detail: 'scheduler pid 9 is dead' },
      { id: 'webhook', detail: 'webhook down' },
    ]);
    const held = fakeRow('pr-held-for-planner', 'escalation', [{ id: 'pr-7' }]);
    const other = fakeRow('claim-to-verdict', 'repair', [{ id: 'AISDLC-1' }]);
    const report = runWatchdog(board, {
      ...deps(),
      rows: [live, held, other],
      resources: () => ({ availableBytes: null, loadAvg1: 7.5, cpus: 8 }),
    });
    expect(report.deliveries!.map((d) => `${d.row}/${d.item}`)).toEqual([
      'component-liveness/judgment',
      'component-liveness/executor-cap',
      'component-liveness/scheduler',
      'pr-held-for-planner/pr-7',
    ]);
    const cap = sent.find((s) => s.includes('item executor-cap'))!;
    expect(cap).toContain('limited by');
    expect(cap).toContain('load 7.50 on 8 cpus');
    expect(cap).toContain('usage unknown');
    expect(sent.some((s) => s.includes('webhook'))).toBe(false);
    expect(isPushed({ id: 'component-liveness', outcome: 'repair' }, 'webhook')).toBe(false);
  });

  it('reports a real stalled scheduler, cap 0 with queued work and a held PR from the board files', () => {
    const w = (rel: string, body: unknown) => {
      const f = path.join(board, rel);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, JSON.stringify(body));
    };
    w('reconcile-scheduler.json', { pid: 4243 });
    const old = new Date(OLD);
    utimesSync(path.join(board, 'reconcile-scheduler.json'), old, old);
    w('queue/AISDLC-9010.dispatch.json', { taskId: 'AISDLC-9010', dispatchedAt: OLD });
    w('landing/41.json', {
      pr: 41,
      kind: 'task',
      taskId: 'AISDLC-9004',
      owner: 'planner',
      state: 'pending',
      action: 'route-to-planner',
      lastActionAt: OLD,
      history: [],
    });
    const real = {
      ...deps(),
      rows: HANDOFF_ROWS,
      isAlive: () => false,
      resources: () => ({ availableBytes: null, loadAvg1: 7.5, cpus: 8 }),
    };
    runWatchdog(board, real);
    advance(120);
    const report = runWatchdog(board, real);
    const names = report.deliveries!.map((d) => `${d.row}/${d.item}`);
    expect(names).toContain('component-liveness/scheduler');
    expect(names).toContain('pr-held-for-planner/pr-41');
    expect(names).toContain('component-liveness/executor-cap');
  });

  it('reports a held PR with no date or a past date, never one with a future date', () => {
    const w = (pr: number, extra: Record<string, unknown>) => {
      const f = path.join(board, 'landing', `${pr}.json`);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(
        f,
        JSON.stringify({
          pr,
          kind: 'task',
          owner: 'planner',
          state: 'pending',
          action: 'held',
          lastActionAt: OLD,
          history: [],
          ...extra,
        }),
      );
    };
    w(1, { holdUntil: '2026-12-09T00:00:00.000Z' });
    w(2, {});
    w(3, { holdUntil: '2026-12-06T09:00:00.000Z' });
    const report = runWatchdog(board, {
      ...deps(),
      rows: HANDOFF_ROWS.filter((r) => r.id === 'pr-held-for-planner'),
    });
    expect(report.deliveries!.map((d) => d.item)).toEqual(['pr-2', 'pr-3']);
    expect(sent.some((s) => s.includes('pr-1,'))).toBe(false);
  });

  it('sends nothing when the report has no item for the planner', () => {
    const report = runWatchdog(board, {
      ...deps(),
      rows: [
        fakeRow('claim-to-verdict', 'repair', [{ id: 'AISDLC-1' }]),
        fakeRow('pr-to-merge', 'report', []),
      ],
    });
    expect(sent).toEqual([]);
    expect(report.deliveries).toEqual([]);
    expect(() => readFileSync(path.join(board, NOTICE_FILE))).toThrow();
    expect(() => readFileSync(path.join(board, 'message-requests'))).toThrow();
  });

  it('marks a delivery confirmed on the next run once the planner recorded a receipt', () => {
    const rows = [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }])];
    const first = runWatchdog(board, { ...deps(), rows });
    expect(first.deliveries![0]).toMatchObject({ messageId: '1000-abc', state: 'pending' });
    expect(hasReceipt(board, '1000-abc')).toBe(false);
    receipt('1000-abc');
    advance(30);
    const second = runWatchdog(board, { ...deps(), rows });
    expect(second.deliveries![0]).toMatchObject({ messageId: '1000-abc', state: 'confirmed' });
    expect(readWatchdogReport(board)!.deliveries![0]!.state).toBe('confirmed');
    expect(sent).toHaveLength(1);
  });

  it('marks a delivery with no receipt past its limit unconfirmed, and status shows it', () => {
    const rows = [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }])];
    runWatchdog(board, { ...deps(), rows });
    advance(60);
    expect(runWatchdog(board, { ...deps(), rows }).deliveries![0]!.state).toBe('pending');
    advance(30);
    const report = runWatchdog(board, { ...deps(), rows });
    expect(report.deliveries![0]).toMatchObject({ state: 'unconfirmed', limitSeconds: 90 });
    expect(formatWatchdogStatus(board, clock).join('\n')).toMatch(
      /watchdog delivery unconfirmed: pr-to-merge\/pr-1: message 1000-abc sent .* no receipt past the limit of 90s/,
    );
    // the state survives the 60-minute repeat until a receipt arrives
    advance(REPORT_REPEAT_SECONDS);
    const repeat = runWatchdog(board, { ...deps(), rows });
    expect(sent).toHaveLength(2);
    expect(repeat.deliveries![0]).toMatchObject({ messageId: '1001-abc', state: 'unconfirmed' });
    receipt('1001-abc');
    advance(30);
    expect(runWatchdog(board, { ...deps(), rows }).deliveries![0]!.state).toBe('confirmed');
  });

  it('records an unsent delivery when the message cannot be queued, and retries next run', () => {
    const rows = [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }])];
    const failing = {
      ...deps(),
      rows,
      sendToPlanner: () => {
        throw new Error('no running planner session in the roster');
      },
    };
    const report = runWatchdog(board, failing);
    expect(report.deliveries![0]).toMatchObject({ state: 'unsent', messageId: null });
    expect(formatWatchdogStatus(board, clock).join('\n')).toContain(
      'watchdog delivery unsent: pr-to-merge/pr-1: no running planner session',
    );
    advance(30);
    expect(runWatchdog(board, { ...deps(), rows }).deliveries![0]!.state).toBe('pending');
  });

  it('keeps an unconfirmed notice when a repeat cannot be queued', () => {
    const rows = [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }])];
    runWatchdog(board, { ...deps(), rows });
    advance(REPORT_REPEAT_SECONDS);
    const report = runWatchdog(board, {
      ...deps(),
      rows,
      sendToPlanner: () => {
        throw new Error('boom');
      },
    });
    expect(report.deliveries![0]).toMatchObject({
      messageId: '1000-abc',
      state: 'unconfirmed',
      error: 'boom',
    });
  });

  it('queues a message request for the running planner by default and refuses with none', () => {
    expect(() => createPlannerSend(board, T0)('x')).toThrow(/no running planner/);
    writeFileSync(
      path.join(board, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [
          {
            role: 'planner',
            name: 'planner',
            tmuxSession: 'planner',
            tmuxWindow: 'planner',
            model: 'opus',
            permissionMode: 'default',
            startedAt: '2026-11-01T00:00:00Z',
            status: 'running',
            paneId: '',
            pid: 1,
            project: 'p',
          },
        ],
      }),
    );
    const id = createPlannerSend(board, T0)('[watchdog-report {id}] hello');
    const req = JSON.parse(
      readFileSync(path.join(board, 'message-requests', `${id}.json`), 'utf8'),
    );
    expect(req).toMatchObject({ to: 'planner', text: `[watchdog-report ${id}] hello` });
  });
});
