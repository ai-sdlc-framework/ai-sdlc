import { describe, expect, it } from 'vitest';
import {
  fmtAge,
  fmtCurrent,
  fmtValue,
  groupName,
  holdSentences,
  parseSample,
  series,
  sortRows,
  usageRows,
  type LimitRow,
} from './model.js';

const row = (name: string, value: number, current: number | null, more = {}): LimitRow => ({
  name,
  value,
  unit: '',
  current,
  measured: current !== null,
  default: null,
  source: 'code',
  sourceName: 'x',
  whenReached: 'x',
  ...more,
});
const cap = (value: number, current: number, limitedBy: string) =>
  row('executor cap', value, current, { limitedBy });

describe('holdSentences', () => {
  const one = (rows: LimitRow[], queued: number) =>
    holdSentences([{ project: 'alpha', root: '', rows, queued }]);

  it('names the idle CPU and what is needed', () => {
    const rows = [cap(0, 0, 'load headroom'), row('idle CPU', 15, 8)];
    expect(one(rows, 2)).toEqual(['New tasks are waiting: idle CPU is 8% and 15% is needed']);
    expect(one(rows, 0)).toEqual(['A new task would wait: idle CPU is 8% and 15% is needed']);
  });

  it('says when the idle CPU is not measured yet', () => {
    expect(one([cap(0, 0, 'load headroom'), row('idle CPU', 15, null)], 1)).toEqual([
      'New tasks are waiting: idle CPU is not measured over 5 minutes yet',
    ]);
  });

  it('names low memory before the CPU', () => {
    const rows = [
      cap(0, 0, 'load headroom'),
      row('available memory floor', 4 * 1024 ** 3, 2 * 1024 ** 3),
      row('idle CPU', 15, 3),
    ];
    expect(one(rows, 1)).toEqual([
      'New tasks are waiting: available memory is 2 GB and the floor is 4 GB',
    ]);
    expect(one([cap(0, 0, 'load headroom')], 1)).toEqual([
      'New tasks are waiting: the machine leaves no room',
    ]);
  });

  it.each([
    ['executors.max', 3, '3 executors run and the limit is 3'],
    ['board ceiling', 1, '1 executor runs and the board ceiling is 1'],
    ['pacer allowance', 1, '1 executor runs and the budget pacer allows 1'],
  ])('names %s when every executor it allows runs', (limitedBy, n, words) => {
    expect(one([cap(n, n, limitedBy)], 1)).toEqual([`New tasks are waiting: ${words}`]);
    // A free place is left: nothing holds.
    expect(one([cap(n + 1, n, limitedBy)], 1)).toEqual([]);
    // Every place is taken but nothing waits.
    expect(one([cap(n, n, limitedBy)], 0)).toEqual([]);
  });

  it('names each budget window over its line, and the GitHub floor', () => {
    const rows = [
      cap(0, 0, 'pacer allowance'),
      row('budget pacer 7d', 5, 8.14),
      row('budget pacer 5h', 10, 12),
      row('github quota floor', 500, 120),
    ];
    expect(one(rows, 1)).toEqual([
      'New tasks are waiting: the 7 day usage is 8.1 points above the budget line and the limit is 5',
      'New tasks are waiting: the 5 hour usage is 12 points above the budget line and the limit is 10',
      'GitHub reads are paused: 120 requests remain and the floor is 500',
    ]);
  });

  it('names no budget window that `resume --budget` exempts', () => {
    const over = (name: string, overridden: boolean) =>
      row(name, 5, 8, {
        detail: `used 58.0%, line 50.0%${overridden ? ', override active' : ''}`,
      });
    const both = [
      cap(3, 0, 'executors.max'),
      over('budget pacer 7d', true),
      over('budget pacer 5h', true),
    ];
    expect(one(both, 2)).toEqual([]);
    expect(one(both, 0)).toEqual([]);
    // A window that started after the override still holds.
    const one5h = [
      cap(3, 0, 'executors.max'),
      over('budget pacer 7d', true),
      over('budget pacer 5h', false),
    ];
    expect(one(one5h, 1)).toEqual([
      'New tasks are waiting: the 5 hour usage is 8 points above the budget line and the limit is 5',
    ]);
  });

  it('shares a sentence between projects, names the ones it applies to and says what it cannot know', () => {
    const rows = [cap(3, 3, 'executors.max')];
    expect(
      holdSentences([
        { project: 'alpha', root: '', rows, queued: 1 },
        { project: 'beta', root: '', rows, queued: 1 },
      ]),
    ).toEqual(['New tasks are waiting: 3 executors run and the limit is 3']);
    expect(
      holdSentences([
        { project: 'alpha', root: '', rows, queued: 1 },
        { project: 'beta', root: '', rows: null, queued: 1 },
      ]),
    ).toEqual([
      'New tasks are waiting: 3 executors run and the limit is 3 (alpha)',
      'It is not known whether work is held in beta: no limits were read.',
    ]);
  });
});

const sample = parseSample({
  total: [30.3, 1000, 20],
  projects: [
    [
      'alpha',
      12,
      [
        ['planner', 1.1, 100, 2],
        ['executor:AISDLC-9', 9.2, 300, 5],
      ],
    ],
    ['beta', null, [['executor:2', 0, 0, 0]]],
  ],
  shared: [
    ['service', 1, 50, 1],
    ['other', 19, 550, 12],
  ],
});

describe('usageRows', () => {
  const rows = usageRows(sample, 'Everything else on this computer');

  it('adds the rows up to every process listed', () => {
    expect(rows.map((r) => r.name)).toEqual([
      'alpha',
      'beta',
      'Control service',
      'Everything else on this computer',
    ]);
    expect(rows.reduce((n, r) => n + r.cpu, 0)).toBeCloseTo(30.3);
    expect(rows.reduce((n, r) => n + r.rssMb, 0)).toBe(1000);
    expect(rows.reduce((n, r) => n + r.procs, 0)).toBe(20);
  });

  it('always has the row for everything else', () => {
    expect(usageRows(parseSample({}), 'Rest').map((r) => [r.name, r.procs])).toEqual([['Rest', 0]]);
  });

  it('sorts rows and their children by any column', () => {
    const by = (column: 'name' | 'cpu', ascending: boolean) =>
      sortRows(rows, { column, ascending }).map((r) => r.name);
    expect(by('cpu', false)[0]).toBe('Everything else on this computer');
    expect(by('name', true)[0]).toBe('alpha');
    expect(
      sortRows(rows, { column: 'cpu', ascending: false })
        .find((r) => r.name === 'alpha')!
        .children.map((c) => c.name),
    ).toEqual(['Task AISDLC-9', 'Planner session']);
  });

  it('names a group', () => {
    expect(groupName('executor:2')).toBe('Executor session 2');
    expect(groupName('watchdog')).toBe('Watchdog (background job)');
    expect(groupName('new-kind')).toBe('new-kind');
  });
});

describe('series', () => {
  const to = Date.parse('2026-12-25T12:00:00Z');
  const at = (secondsAgo: number, load?: number) => ({
    ts: new Date(to - secondsAgo * 1000).toISOString(),
    ...(load === undefined ? {} : { load }),
  });

  it('breaks where samples are missing, at both ends and between', () => {
    const s = series([at(1000, 1), at(990, 2), at(500, 3), at(490), at(5, 4)], 'load', '1h', to);
    expect(s.segments.map((seg) => seg.map((p) => p[1]))).toEqual([[1, 2], [3], [4]]);
    // Between the three runs; the axis starts at the first sample.
    expect(s.from).toBe(to - 1_000_000);
    expect(s.gaps).toHaveLength(2);
    expect(series([at(3590, 1)], 'load', '1h', to).gaps).toHaveLength(1);
  });

  it('starts the axis at the first sample of any field, inside the span', () => {
    expect(series([at(1200), at(600, 1)], 'load', '1h', to).from).toBe(to - 1_200_000);
    // The field without a value at the start is shaded there.
    expect(series([at(1200), at(600, 1)], 'load', '1h', to).gaps[0]![0]).toBe(to - 1_200_000);
    expect(series([at(9000, 1)], 'load', '1h', to).from).toBe(to - 3_600_000);
    expect(series([at(5, 1)], 'load', '1h', to).from).toBe(to - 60_000);
    expect(series([], 'load', '1h', to).from).toBe(to - 3_600_000);
  });

  it('takes a longer step for a longer span, and drops points before it', () => {
    const s = series([at(90_000, 9), at(4000, 1), at(1000, 2), at(10, 3)], 'load', '14d', to);
    expect(s.values).toEqual([9, 1, 2, 3]);
    expect(series([at(90_000, 9)], 'load', '24h', to).values).toEqual([]);
  });
});

describe('formats', () => {
  it('writes values in their unit', () => {
    expect(fmtValue(null, 'executors')).toBe('none');
    expect(fmtValue(true, 'on/off')).toBe('on');
    expect(fmtValue(false, 'on/off')).toBe('off');
    expect(fmtValue(2 * 1024 ** 3, 'bytes')).toBe('2 GB');
    expect(fmtValue(3 * 1024 ** 2, 'bytes')).toBe('3 MB');
    expect(fmtValue(1_200_000, 'ms')).toBe('20 min');
    expect(fmtValue(30_000, 'ms')).toBe('30 s');
    expect(fmtValue(3, 'executors')).toBe('3 executors');
    expect(fmtValue(1, 'executors')).toBe('1 executor');
    expect(fmtValue(40, 'count')).toBe('40');
    expect(fmtCurrent(row('x', 1, null))).toBe('not measured');
  });

  it('writes an age', () => {
    expect([45_000, 600_000, 3 * 3_600_000, 72 * 3_600_000].map(fmtAge)).toEqual([
      '45 seconds',
      '10 minutes',
      '3 hours',
      '3 days',
    ]);
  });
});
