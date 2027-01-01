import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readControlLine, type WatchdogContext } from './handoff-readers.js';
import type { HandoffRow } from './handoff-table.js';
import { HANDOFF_ROWS } from './handoff-table.js';
import { settleMessageRequests } from './message-request.js';
import { formatWatchdogStatus, openGapLines, readWatchdogReport, runWatchdog } from './watchdog.js';
import {
  createPlannerSend,
  hasReceipt,
  isPushed,
  MAX_NAMED_ITEMS,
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
  it('sends one message for all open gaps and the next only after 60 minutes', () => {
    const rows = [fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }, { id: 'pr-2' }])];
    runWatchdog(board, { ...deps(), rows });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(
      /^\[watchdog-report 1000-abc\] 2 gap\(s\) in this report, 2 open; row pr-to-merge \(Row pr-to-merge\): 2, limit 90s/,
    );
    advance(REPORT_REPEAT_SECONDS - 1);
    runWatchdog(board, { ...deps(), rows });
    expect(sent).toHaveLength(1);
    advance(1);
    runWatchdog(board, { ...deps(), rows });
    expect(sent).toHaveLength(2);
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
    const cap = sent.find((s) => s.includes('component-liveness/executor-cap'))!;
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
    expect(sent.some((s) => s.includes('/pr-1 '))).toBe(false);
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

describe('one report per run (AISDLC-1711)', () => {
  const many = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }));
  const requests = (): { id: string; text: string }[] => {
    const dir = path.join(board, 'message-requests');
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')));
  };
  /** The real sender, so request files exist. */
  const real = (rows: HandoffRow[]) => ({
    ...deps(),
    rows,
    sendToPlanner: (text: string) => createPlannerSend(board, clock)(text),
  });
  const rows = (ids: string[]) => [
    fakeRow(
      'pr-to-merge',
      'report',
      ids.map((id) => ({ id })),
    ),
  ];

  beforeEach(() => {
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
  });

  it('queues one message for 600 gaps with counts per row, a few names and the list command', () => {
    const table = [
      fakeRow('pr-to-merge', 'report', many('pr', 500)),
      fakeRow('merge-to-landed', 'report', many('land', 100)),
    ];
    const report = runWatchdog(board, real(table));
    const queued = requests();
    expect(queued).toHaveLength(1);
    const { text } = queued[0]!;
    expect(text).toContain('600 open');
    expect(text).toContain('row pr-to-merge (Row pr-to-merge): 500');
    expect(text).toContain('row merge-to-landed (Row merge-to-landed): 100');
    expect(text.match(/ \d+s old/g)).toHaveLength(MAX_NAMED_ITEMS);
    expect(text).toContain(`and ${600 - MAX_NAMED_ITEMS} more`);
    expect(text).toContain(`cli-hierarchy status --board-dir ${board}`);
    expect(report.deliveries).toHaveLength(600);
    expect(openGapLines(report).filter((l) => l.startsWith('watchdog gap'))).toHaveLength(600);
  });

  it('confirms every covered gap with one receipt, reports a new gap next run and repeats once', () => {
    runWatchdog(board, { ...deps(), rows: rows(['a', 'b', 'c']) });
    receipt('1000-abc');
    advance(30);
    const confirmed = runWatchdog(board, { ...deps(), rows: rows(['a', 'b', 'c']) });
    expect(confirmed.deliveries!.map((d) => d.state)).toEqual(Array(3).fill('confirmed'));
    advance(30);
    const added = runWatchdog(board, { ...deps(), rows: rows(['a', 'b', 'c', 'd']) });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('1 gap(s) in this report, 4 open');
    expect(added.deliveries!.map((d) => d.state)).toEqual([
      'confirmed',
      'confirmed',
      'confirmed',
      'pending',
    ]);
    advance(REPORT_REPEAT_SECONDS);
    runWatchdog(board, { ...deps(), rows: rows(['a', 'b', 'c', 'd']) });
    expect(sent).toHaveLength(3);
    expect(sent[2]).toContain('4 gap(s) in this report, 4 open');
  });

  it('keeps an unreceipted gap unconfirmed when new gaps keep replacing its message', () => {
    runWatchdog(board, real(rows(['a'])));
    advance(60);
    runWatchdog(board, real(rows(['a', 'b'])));
    advance(30);
    const report = runWatchdog(board, real(rows(['a', 'b', 'c'])));
    expect(report.deliveries![0]!.state).toBe('unconfirmed');
    expect(report.deliveries![2]!.state).toBe('pending');
    expect(requests()).toHaveLength(1);
  });

  it('replaces an undelivered report a newer one covers, and drops it when all its gaps close', () => {
    runWatchdog(board, real(rows(['a', 'b'])));
    const other = createPlannerSend(board, clock)('digest veto');
    const first = requests().find((r) => r.id !== other)!.id;
    advance(30);
    runWatchdog(board, real(rows(['a', 'b', 'c'])));
    const second = requests().filter((r) => r.id !== other);
    expect(second).toHaveLength(1);
    expect(second[0]!.id).not.toBe(first);
    expect(second[0]!.text).toContain('3 gap(s) in this report');
    advance(30);
    runWatchdog(board, real(rows(['c'])));
    expect(requests()).toHaveLength(2);
    advance(30);
    runWatchdog(board, real(rows([])));
    expect(requests().map((r) => r.id)).toEqual([other]);
  });

  it('keeps a delivered report, and replaces the per-gap requests of an earlier build', () => {
    const old = (item: string) =>
      createPlannerSend(board, clock)(`[watchdog-report {id}] row pr-to-merge: item ${item}`);
    const ids = [old('a'), old('b')];
    writeFileSync(
      path.join(board, NOTICE_FILE),
      JSON.stringify({
        notices: Object.fromEntries(
          ['a', 'b'].map((item, i) => [
            `pr-to-merge/${item}`,
            { row: 'pr-to-merge', item, messageId: ids[i], sentAt: clock.toISOString() },
          ]),
        ),
      }),
    );
    advance(30);
    runWatchdog(board, real(rows(['a', 'b'])));
    const queued = requests();
    expect(queued).toHaveLength(1);
    expect(ids).not.toContain(queued[0]!.id);
    writeFileSync(path.join(board, 'message-requests', `${queued[0]!.id}.delivered`), '');
    advance(30);
    runWatchdog(board, real(rows([])));
    expect(requests()).toHaveLength(1);
  });

  it('keeps the notices of a row that could not be read', () => {
    runWatchdog(board, real(rows(['a'])));
    const broken: HandoffRow = {
      ...rows([])[0]!,
      read: () => {
        throw new Error('unreadable board');
      },
    };
    advance(30);
    runWatchdog(board, real([broken]));
    expect(requests()).toHaveLength(1);
    advance(30);
    runWatchdog(board, real(rows(['a'])));
    expect(requests()).toHaveLength(1);
  });
});

describe('an unchanged repeat waits, a new gap wakes the planner (AISDLC-1969)', () => {
  const rows = (ids: string[]) => [
    fakeRow(
      'pr-to-merge',
      'report',
      ids.map((id) => ({ id })),
    ),
  ];
  let classes: Array<boolean | undefined>;
  const run = (ids: string[]) =>
    runWatchdog(board, {
      ...deps(),
      rows: rows(ids),
      sendToPlanner: (text: string, needsAction?: boolean) => {
        classes.push(needsAction);
        return deps().sendToPlanner(text);
      },
    });
  beforeEach(() => {
    classes = [];
  });

  it('marks a repeat of received gaps as information, still confirmed', () => {
    run(['a']);
    receipt('1000-abc');
    advance(REPORT_REPEAT_SECONDS);
    run(['a']);
    advance(REPORT_REPEAT_SECONDS);
    const report = run(['a']);
    expect(classes).toEqual([true, false, false]);
    expect(report.deliveries!.map((d) => d.state)).toEqual(['confirmed']);
  });

  it('marks a report with a new gap, or a gap never received, as needing action', () => {
    run(['a']);
    advance(REPORT_REPEAT_SECONDS);
    run(['a']);
    receipt('1001-abc');
    advance(REPORT_REPEAT_SECONDS);
    run(['a', 'b']);
    expect(classes).toEqual([true, true, true]);
    expect(sent[2]).toContain('2 gap(s)');
  });

  it('queues the class with the request, and does not count a waiting one as a lost line', () => {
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
          },
        ],
      }),
    );
    createPlannerSend(board, clock)('repeat', false);
    createPlannerSend(board, clock)('new gap');
    const queued = settleMessageRequests(board);
    expect(queued.map((r) => [r.text, r.needsAction]).sort()).toEqual([
      ['new gap', undefined],
      ['repeat', false],
    ]);
    const lines = readControlLine({ boardDir: board } as WatchdogContext);
    expect(lines).toHaveLength(1);
  });
});

describe('information items wake no idle planner (AISDLC-1891)', () => {
  const info = { id: 'oldProcess:/p', since: OLD, needsAction: false as const };
  const size = { id: 'logBytes:/b', since: OLD };
  const row = (id: string, items: { id: string; since: string; needsAction?: false }[]) => ({
    ...fakeRow(id, 'report', []),
    read: () => items,
  });
  const run = (rows: HandoffRow[]) => {
    const classes: (boolean | undefined)[] = [];
    const report = runWatchdog(board, {
      ...deps(),
      rows,
      sendToPlanner: (text: string, needsAction?: boolean) => {
        classes.push(needsAction);
        return deps().sendToPlanner(text);
      },
    });
    return { classes, report };
  };

  it('queues only information, keeps the item on the board and reports no lost delivery', () => {
    const rows = [row('disk-growth', [info])];
    const first = run(rows);
    expect(first.classes).toEqual([false]);
    expect(readWatchdogReport(board)!.rows[0]!.pending.map((i) => i.id)).toEqual([info.id]);
    advance(REPORT_REPEAT_SECONDS);
    const later = run(rows);
    expect(later.classes).toEqual([false]);
    expect(later.report.deliveries!.map((d) => d.state)).toEqual(['pending']);
  });

  it('sends one message with a crossed size or a gap of another row', () => {
    expect(run([row('disk-growth', [info, size])]).classes).toEqual([true]);
    rmSync(path.join(board, NOTICE_FILE));
    const other = fakeRow('pr-to-merge', 'report', [{ id: 'pr-1' }]);
    expect(run([row('disk-growth', [info]), other]).classes).toEqual([true]);
  });
});
