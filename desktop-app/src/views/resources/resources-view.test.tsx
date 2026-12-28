import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ControlTransportError } from '@ai-sdlc/control-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../../__test-helpers/stub-api.js';
import { LONG_SPAN_POLL_MS, RESOURCES_POLL_MS, ResourcesView } from './ResourcesView.js';
import { series } from './model.js';
import { ResourceChart, yRange } from './ResourceChart.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const START = new Date('2026-12-25T12:00:00Z');
let root: Root | null = null;

beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();

const limit = (name: string, value: number, current: number | null, more = {}) => ({
  name,
  value,
  unit: 'load',
  current,
  measured: current !== null,
  default: value,
  source: 'env',
  sourceName: `SOURCE_OF ${name}`,
  whenReached: 'held',
  ...more,
});

function service(state: { age?: number; down?: boolean; queued?: number; broken?: boolean } = {}) {
  const fail = () => {
    if (state.down) throw new ControlTransportError('connection closed');
    if (state.broken) throw new Error('unknown call');
  };
  const stub = createStubApi({
    'projects.list': () => {
      fail();
      return {
        projects: [
          { id: 'alpha', root: '/w/alpha', available: true },
          { id: 'beta', root: '/w/beta', available: true },
          { id: 'gone', root: '/w/gone', available: false },
        ],
      };
    },
    'resources.read': (params) => {
      fail();
      return {
        newest: {
          ts: ago(state.age ?? 2),
          sample: {
            host: {
              load: [45, 30, 20],
              cores: 12,
              cpu: 91.5,
              memMb: 65_536,
              availMb: 20_480,
              swapMb: 2048,
              procs: 20,
            },
            launch: { perSec: 260 },
            total: [30, 1000, 20],
            projects: [
              [
                'alpha',
                120,
                [
                  ['planner', 1, 100, 2],
                  ['executor:AISDLC-9', 9, 300, 5],
                ],
              ],
              ['beta', 80, [['watchdog', 1, 50, 1]]],
            ],
            shared: [['other', 19, 550, 12]],
          },
        },
        span: params.span,
        points: [
          { ts: ago(600), cpu: 10, load: 5, usedMb: 40_000, procs: 10 },
          { ts: ago(5), cpu: 91, load: 45, usedMb: 45_000, procs: 20 },
        ],
      };
    },
    'resources.limits': () => ({
      measuredAt: ago(0),
      rows: [
        limit('executor cap', 0, 0, { limitedBy: 'load headroom', unit: 'executors' }),
        limit('load against cores', 12, 45),
        limit('idle CPU', 15, 8),
        limit('test timeout', 30_000, null, { unit: 'ms', source: 'code' }),
        limit('executors.max', 1, 0, {
          unit: 'executors',
          source: 'file',
          sourceName: '/w/alpha/.ai-sdlc/dispatch/config.json',
        }),
      ],
    }),
    'hierarchy.boardCounts': () => ({ queued: state.queued ?? 1, inflight: 0, done: 0, failed: 0 }),
  });
  return { ...stub, state };
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function mount(stub: ReturnType<typeof service>) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<ResourcesView api={stub.api} project="alpha" />));
  await settle();
  return el;
}

const card = (el: HTMLElement, name: string) =>
  el.querySelector(`section[aria-label="${name}"]`) as HTMLElement;
const button = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.replace(/[▸▾↑↓]/g, '') === name)!;
const press = async (b: HTMLElement) => {
  await act(async () => b.click());
  await settle();
};
const bodyRows = (el: HTMLElement) =>
  [...el.querySelectorAll('[aria-label="Use by project"] tbody tr')].map((tr) =>
    tr.querySelector('th')!.textContent!.replace(/[▸▾]/g, ''),
  );

describe('Resources view: now', () => {
  it('shows every value with its limit and says which limit holds the queue', async () => {
    const el = await mount(service());
    const now = card(el, 'Now').textContent!;
    for (const words of [
      '91.5% of all cores',
      '45, 30, 20',
      'limit 12 (cores)',
      'limit reached',
      '44 GB used of 64 GB, 20 GB available',
      'Swap2 GB',
      '80 GB (beta)',
      'Processes20',
      'Launches per second260',
    ]) {
      expect(now).toContain(words);
    }
    expect(card(el, 'Now').querySelector('[aria-label="Held work"]')!.textContent).toBe(
      '! New tasks are waiting: idle CPU is 8% and 15% is needed',
    );
  });

  it('reads every 10 seconds while visible, not while hidden, and at once when shown again', async () => {
    const stub = service();
    await mount(stub);
    const reads = () => stub.calls.filter((c) => c.name === 'resources.read').length;
    let before = reads();
    await wait(RESOURCES_POLL_MS);
    expect(reads()).toBe(before + 1);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    before = reads();
    await wait(3 * RESOURCES_POLL_MS);
    expect(reads()).toBe(before);
    visibility.mockReturnValue('visible');
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(reads()).toBe(before + 1);
  });
});

describe('Resources view: stale and stopped', () => {
  it('marks a sample over 30 seconds old with its age and shows no hold sentence', async () => {
    const el = await mount(service({ age: 90 }));
    expect(card(el, 'Now').textContent).toContain('Not live. These values are 90 seconds old.');
    expect(card(el, 'Who is using it').textContent).toContain('Not live: 90 seconds old.');
    expect(el.querySelector('[aria-label="Held work"]')).toBeNull();
    expect(el.querySelector('[aria-label="Values 90 seconds old"]')).not.toBeNull();
  });

  it('says the service is not running, gives the command and ages the last values', async () => {
    const stub = service();
    const el = await mount(stub);
    expect(card(el, 'Now').textContent).not.toContain('Not live');
    stub.state.down = true;
    await wait(RESOURCES_POLL_MS);
    const now = card(el, 'Now').textContent!;
    expect(now).toContain('The control service is not running. Download ai-sdlc-service');
    expect(now).toContain('cli-hierarchy service install');
    expect(now).toContain('Not live. These values are 12 seconds old.');
    expect(card(el, 'Limits').textContent).toContain('Not live');
    await wait(3 * RESOURCES_POLL_MS);
    expect(card(el, 'Now').textContent).toContain('42 seconds old');
  });

  it('says so when the service was never reached, or refuses the call', async () => {
    const el = await mount(service({ down: true }));
    expect(card(el, 'Now').textContent).toContain('cli-hierarchy service install');
    expect(card(el, 'Who is using it').textContent).toContain('No sample to show.');
    act(() => root!.unmount());
    root = null;
    const older = await mount(service({ broken: true }));
    expect(card(older, 'Now').textContent).toContain('Could not read the resources: unknown call');
  });
});

describe('Resources view: who is using it', () => {
  it('opens a project to its sessions and tasks, sorts, and totals every process', async () => {
    const el = await mount(service());
    const use = card(el, 'Who is using it');
    expect(bodyRows(el)).toEqual(['Everything else on this computer', 'alpha', 'beta']);
    await press(button(use, 'alpha'));
    expect(button(use, 'alpha').getAttribute('aria-expanded')).toBe('true');
    expect(bodyRows(el)).toEqual([
      'Everything else on this computer',
      'alpha',
      'Task AISDLC-9',
      'Planner session',
      'beta',
    ]);
    await press(button(use, 'Who'));
    expect(bodyRows(el)[0]).toBe('alpha');
    expect(use.querySelector('[aria-sort="ascending"]')!.textContent).toContain('Who');
    await press(button(use, 'Who'));
    expect(use.querySelector('[aria-sort="descending"]')).not.toBeNull();
    for (const column of ['CPU %', 'Memory', 'Processes']) {
      await press(button(use, column));
      expect(use.querySelector('[aria-sort]')!.textContent).toContain(column);
    }
    expect(use.querySelector('tfoot')!.textContent).toBe('All processes301000 MB20');
    await press(button(use, 'alpha'));
    expect(bodyRows(el)).toHaveLength(3);
  });
});

describe('Resources view: history and limits', () => {
  it('draws the limit line and the gap, and reads a longer span from the service', async () => {
    const stub = service();
    const el = await mount(stub);
    const history = card(el, 'History');
    const load = () => history.querySelector('[aria-label^="Load,"]')!;
    expect(load().querySelector('[data-testid="limit-line"]')).not.toBeNull();
    expect(load().querySelectorAll('[data-testid="gap"]').length).toBeGreaterThan(0);
    expect(load().getAttribute('aria-label')).toContain('Dashed line: limit 12.');
    expect(load().getAttribute('aria-label')).toContain('1 gap with no samples');
    expect(history.querySelector('[aria-label^="CPU,"]')!.getAttribute('aria-label')).toContain(
      'No limit.',
    );
    // A value no point carries says so.
    expect(history.querySelector('[aria-label^="Swap used,"]')!.getAttribute('aria-label')).toBe(
      'Swap used, last 1 hour. No samples in the last 1 hour. Axis from 10 minutes ago, 0 to 1.1 GB.',
    );

    const spans = () =>
      stub.calls.filter((c) => c.name === 'resources.read').map((c) => c.params.span);
    for (const [name, span] of [
      ['24 hours', '24h'],
      ['14 days', '14d'],
    ] as const) {
      await press(button(history, name));
      expect(spans()).toContain(span);
      expect(button(history, name).getAttribute('aria-pressed')).toBe('true');
      expect(load().getAttribute('aria-label')).toContain(`last ${name}`);
    }
    const long = () => spans().filter((s) => s === '14d').length;
    const before = long();
    await wait(LONG_SPAN_POLL_MS);
    expect(long()).toBe(before + 1);
    stub.state.down = true;
    await wait(LONG_SPAN_POLL_MS);
    expect(history.textContent).toContain('The control service is not running.');
  });

  it('fills the width with 20 minutes of data, labels the axis and shades a gap', async () => {
    const to = Date.now();
    // One sample every 10 seconds for 20 minutes, with 2 minutes missing.
    const points = Array.from({ length: 121 }, (_, i) => ({
      ts: new Date(to - (120 - i) * 10_000).toISOString(),
      load: 4,
    })).filter((_, i) => i < 40 || i > 52);
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () =>
      root!.render(
        <ResourceChart
          title="Load"
          unit=""
          span="1h"
          to={to}
          data={series(points, 'load', '1h', to)}
          limit={{ value: 12, words: 'limit 12' }}
        />,
      ),
    );
    const lines = [...el.querySelectorAll('polyline')].map((p) => p.getAttribute('points')!);
    expect(lines[0]!.startsWith('0,')).toBe(true);
    expect(lines.at(-1)!.split(' ').at(-1)!.startsWith('600,')).toBe(true);
    expect(el.querySelectorAll('[data-testid="gap"]')).toHaveLength(1);
    expect(el.textContent).toContain('20 minutes ago');
    expect(el.textContent).toContain('y: 0 to 12.6');
    const limitY = Number(el.querySelector('[data-testid="limit-line"]')!.getAttribute('y1'));
    expect(limitY).toBeGreaterThan(0);
    expect(limitY).toBeLessThan(120);
  });

  it('fits the y range where a base of zero would flatten the line, and keeps the limit', () => {
    expect(yRange([90, 90], null)).toEqual([89.5, 90.5]);
    expect(yRange([80, 90], null)).toEqual([79, 91]);
    expect(yRange([80, 90], 100)).toEqual([78, 102]);
    expect(yRange([90], 12)).toEqual([0, 94.5]);
    expect(yRange([], null)).toEqual([0, 1.05]);
  });

  it('lists every limit with value, use, default and source, for each project', async () => {
    const stub = service();
    const el = await mount(stub);
    const limits = card(el, 'Limits');
    const cells = [...limits.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.children].slice(0, 5).map((c) => c.textContent),
    );
    expect(cells).toEqual([
      ['executor cap', '0 executors', '0 executors', '0 executors', 'env: SOURCE_OF executor cap'],
      ['load against cores', '12', '45', '12', 'env: SOURCE_OF load against cores'],
      ['idle CPU', '15', '8', '15', 'env: SOURCE_OF idle CPU'],
      ['test timeout', '30 s', 'not measured', '30 s', 'code: SOURCE_OF test timeout'],
      [
        'executors.max',
        '1 executor',
        '0 executors',
        '1 executor',
        'file: .ai-sdlc/dispatch/config.json',
      ],
    ]);
    await press(button(limits, 'beta'));
    expect(limits.querySelector('[aria-label="Limits of beta"]')).not.toBeNull();
    expect(button(limits, 'beta').getAttribute('aria-pressed')).toBe('true');
    expect(stub.calls.some((c) => c.name === 'resources.limits' && c.project === 'gone')).toBe(
      false,
    );
  });
});
