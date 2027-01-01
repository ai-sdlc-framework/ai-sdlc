// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { agentName, entryAgentName, lastedOf, outcomeOf, timeOf } from './run-format.js';
import { LIVE_POLL_MS, RunsView } from './RunsView.js';
import { COALESCE_MS } from './use-view.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const row = (id: string, taskId: string, attempt: number, more: object = {}) => ({
  runId: id,
  taskId,
  attempt,
  start: `2026-12-30T0${attempt}:00:00.000Z`,
  end: `2026-12-30T0${attempt}:12:00.000Z`,
  outcome: 'success',
  sessions: ['s'],
  agents: 2,
  transcript: 'transcript on disk',
  ...more,
});

/** Oldest first, as `cli-runs list` answers. */
const RUNS = [
  row('r1', 'AISDLC-1830', 1),
  row('r2', 'AISDLC-7', 1, { outcome: 'failed' }),
  row('r3', 'AISDLC-1830', 2, { end: undefined, outcome: 'running' }),
];

const HOSTILE = '# Title\n<img src=x onerror=alert(1)> [a link](https://example.com) **bold**';

interface World {
  runs: ReturnType<typeof row>[];
  state: 'ok' | 'deleted' | 'no-session' | 'no-harness' | 'refused';
  refuse: boolean;
}

function service(world: Partial<World> = {}) {
  const w: World = { runs: RUNS, state: 'ok', refuse: false, ...world };
  const entry = (text: string, agent: string, more: object = {}) => ({
    time: '2026-12-30T09:02:00.000Z',
    speaker: 'agent' as const,
    agent,
    text,
    ...more,
  });
  const s = createStubApi({
    'runs.list': (p) => {
      if (w.refuse) return { ok: false, reason: 'bad-since' };
      const items = w.runs.filter((r) => !p.task || r.taskId === p.task);
      const from = Number(p.cursor ?? 0);
      return {
        ok: true,
        recordedSince: '2026-12-29T00:00:00.000Z',
        items: items.slice(from, from + 2),
        cursor: from + 2 < items.length ? String(from + 2) : null,
        total: items.length,
      };
    },
    'runs.show': (p) => {
      const record = (msg: string) => ({
        ts: '2026-12-30T09:00:00.000Z',
        level: 'info',
        source: 'log/pipeline-cli',
        component: 'pipeline-cli',
        msg,
      });
      return {
        ok: true,
        run: {
          ...w.runs.find((r) => r.runId === p.runId)!,
          agentList: [
            { agentId: 'dev1', agentType: 'ai-sdlc:developer' },
            { agentId: 'dev2', agentType: 'ai-sdlc:developer' },
            { agentId: 'rev1', agentType: 'ai-sdlc:correctness-reviewer' },
          ],
        },
        logs: {
          items: p.logCursor ? [record('third')] : [record('first'), record('second <b>x</b>')],
          cursor: p.logCursor ? null : '2',
          total: 3,
          noProject: 4,
          skipped: { missing: ['timings'], malformed: 1, partial: 0 },
        },
      };
    },
    'runs.transcript': (p) => {
      if (p.entry) {
        return {
          ok: true,
          note: 'best effort',
          call: {
            id: p.entry,
            time: '2026-12-30T09:02:00.000Z',
            agent: 'main',
            tool: 'Bash',
            input: { command: '<script>x</script>' },
            output: '# 2 failed\n<b>bold</b>',
            isError: true,
            notices: ['output cut: only its beginning is shown'],
          },
        };
      }
      const entries =
        w.state !== 'ok'
          ? []
          : p.page
            ? [entry('the next page', 'main')]
            : p.agentId
              ? [entry(`only ${String(p.agentId)}`, `ai-sdlc:developer:${String(p.agentId)}`)]
              : [
                  entry(HOSTILE, 'main', { speaker: 'person' }),
                  entry('Bash pnpm test', 'ai-sdlc:developer:dev1', {
                    speaker: 'tool',
                    id: 'tool1',
                  }),
                ];
      return {
        ok: true,
        note: 'Secret redaction is best effort.',
        state: w.state,
        entries,
        notices: [],
        ...(w.state === 'ok' && !p.page && !p.agentId ? { next: 's:10' } : {}),
      };
    },
  });
  return { ...s, world: w };
}

async function mount(s: ReturnType<typeof service>) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<RunsView api={s.api} project="alpha" />));
  return el;
}

const click = async (target: Element | null | undefined) =>
  act(async () => (target as HTMLElement).click());
const button = (el: ParentNode, name: string) =>
  [...el.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
  );
const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('tbody tr')].map((tr) =>
    [...tr.querySelectorAll('td')].map((td) => td.textContent),
  );
const entries = (el: HTMLElement) =>
  [...el.querySelectorAll('[data-testid="entry"]')].map((e) => e.textContent);
const listCalls = (s: ReturnType<typeof service>) =>
  s.calls.filter((c) => c.name === 'runs.list').map((c) => c.params);

/** Opens a filter menu and picks a choice; Radix draws it in the body. */
async function choose(el: HTMLElement, filter: string, choice: string) {
  const trigger = [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith(`${filter}:`),
  )!;
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  const item = [...document.querySelectorAll('[role="menuitemradio"]')].find(
    (i) => i.textContent === choice,
  );
  await click(item);
}

const openRun = async (el: HTMLElement) => click(button(el, 'AISDLC-1830, attempt 2'));

describe('the list of runs (AC2)', () => {
  it('shows every run of the last 7 days, newest first, over all pages', async () => {
    const s = service();
    const el = await mount(s);
    expect(listCalls(s)[0]).toMatchObject({ since: '7d' });
    expect(listCalls(s)[0]).not.toHaveProperty('task');
    expect(rows(el).map((r) => [r[0], r[1], r[3], r[4], r[5]])).toEqual([
      ['AISDLC-1830', '2', 'running', '', '2'],
      ['AISDLC-7', '1', '12 min', 'failed', '2'],
      ['AISDLC-1830', '1', '12 min', 'sent back', '2'],
    ]);
    expect(el.textContent).toContain('Runs are recorded from 2026-12-29.');
  });

  it('filters by task and since as the command does, and by outcome', async () => {
    const s = service();
    const el = await mount(s);
    await choose(el, 'Task', 'AISDLC-7');
    expect(listCalls(s).at(-1)).toMatchObject({ since: '7d', task: 'AISDLC-7' });
    expect(rows(el).map((r) => r[0])).toEqual(['AISDLC-7']);
    await choose(el, 'Task', 'all');
    await choose(el, 'Outcome', 'sent back');
    expect(rows(el).map((r) => [r[0], r[1]])).toEqual([['AISDLC-1830', '1']]);
    await choose(el, 'Outcome', 'all');
    await choose(el, 'Since', 'all');
    expect(listCalls(s).at(-1)).not.toHaveProperty('since');
    expect(rows(el)).toHaveLength(3);
  });

  it('reloads on a board event and loads more rows on request', async () => {
    vi.useFakeTimers();
    try {
      const s = service({
        runs: Array.from({ length: 30 }, (_, i) => row(`x${i}`, `AISDLC-${i}`, 1)),
      });
      const el = await mount(s);
      expect(rows(el)).toHaveLength(25);
      await click(button(el, 'Load more'));
      expect(rows(el)).toHaveLength(30);
      s.world.runs = RUNS;
      await act(async () => {
        s.emit('alpha', 'board');
        await vi.advanceTimersByTimeAsync(COALESCE_MS);
      });
      expect(rows(el)).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says when nothing matches or the service refuses', async () => {
    const empty = await mount(service({ runs: [] }));
    expect(empty.textContent).toContain('No run matches the filters.');
    act(() => root?.unmount());
    const el = await mount(service({ refuse: true }));
    expect(el.textContent).toContain('Could not load the runs: the service refused: bad-since');
  });
});

describe('the Conversation tab (AC3)', () => {
  it("shows each agent's entries and loads the next page", async () => {
    const s = service();
    const el = await mount(s);
    await openRun(el);
    expect(entries(el)[1]).toContain('developer');
    expect(entries(el)[1]).toContain('Bash pnpm test');
    expect(el.textContent).toContain('Secret redaction is best effort.');
    await click(button(el, 'Load more'));
    expect(s.calls.at(-1)!.params).toMatchObject({ runId: 'r3', page: 's:10' });
    expect(entries(el)).toHaveLength(3);
    expect(entries(el)[2]).toContain('the next page');

    const group = el.querySelector('[aria-label="Agents"]')!;
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Executor',
      'Developer',
      'Developer 2',
      'Correctness reviewer',
    ]);
    await click(button(group, 'Developer 2'));
    expect(entries(el)).toHaveLength(1);
    expect(entries(el)[0]).toContain('only dev2');
    await click(button(el.querySelector('[aria-label="Agents"]')!, 'Developer 2'));
    expect(entries(el)).toHaveLength(2);
  });

  it('opens one tool call in full and closes it again', async () => {
    const s = service();
    const el = await mount(s);
    await openRun(el);
    const more = el.querySelector<HTMLButtonElement>('[aria-label^="More of the developer"]')!;
    await click(more);
    expect(s.calls.at(-1)!.params).toEqual({ runId: 'r3', entry: 'tool1' });
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[aria-label="Input"]')!.textContent).toContain('<script>x</script>');
    expect(el.querySelector('[aria-label="Output"]')!.textContent).toBe('# 2 failed\n<b>bold</b>');
    expect(el.textContent).toContain('Bash (failed)');
    expect(el.textContent).toContain('output cut');
    await click(more);
    expect(el.querySelector('[aria-label="Output"]')).toBeNull();
  });
});

describe('the Logs tab (AC4)', () => {
  it('shows the records in the order of the service, with what was left out', async () => {
    const s = service();
    const el = await mount(s);
    await openRun(el);
    await click(button(el, 'Logs'));
    const messages = () =>
      [...el.querySelectorAll('[data-testid="log-record"]')].map(
        (r) => r.lastElementChild!.textContent,
      );
    expect(messages()).toEqual(['first', 'second <b>x</b>']);
    await click(button(el, 'Load more'));
    expect(messages()).toEqual(['first', 'second <b>x</b>', 'third']);
    expect(el.textContent).toContain(
      '4 record(s) left out because they name no project; skipped: 1 source(s) with no file ' +
        '(timings), 1 malformed line(s), 0 half-written last line(s)',
    );
  });
});

describe('untrusted text (AC5)', () => {
  it('is shown as text: no markup, no link, no heading from Markdown', async () => {
    const el = await mount(service());
    await openRun(el);
    expect(entries(el)[0]).toContain(HOSTILE);
    await click(el.querySelector('[aria-label^="More of"]'));
    await click(button(el, 'Logs'));
    await click(button(el, 'Conversation'));
    expect(el.querySelectorAll('img, a, script, iframe, b, h1')).toHaveLength(0);
  });
});

describe('missing transcripts (AC6)', () => {
  it.each([
    ['deleted', 'The transcript of this run has been deleted.'],
    ['no-session', 'No session was recorded for this run'],
    ['no-harness', 'This run has no transcript for its harness.'],
    ['refused', 'The recorded transcript path was refused'],
  ] as const)('%s: says so, and the run stays in the list', async (state, message) => {
    const el = await mount(service({ state }));
    await openRun(el);
    expect(el.textContent).toContain(message);
    expect(rows(el)).toHaveLength(3);
  });
});

describe('how values are written', () => {
  it('writes durations, times, outcomes and agent names', () => {
    const run = row('a', 'T', 1);
    const end = (s: number) => new Date(Date.parse(run.start) + s * 1000).toISOString();
    expect(lastedOf({ ...run, end: end(40) })).toBe('40 s');
    expect(lastedOf({ ...run, end: end(4320) })).toBe('1 h 12');
    expect(lastedOf({ ...run, end: 'never' })).toBe('');
    expect(lastedOf({ ...run, end: undefined, outcome: 'ended, reason not recorded' })).toBe('');
    const now = new Date(2026, 11, 31, 12, 0);
    expect(timeOf(new Date(2026, 11, 31, 9, 2).toISOString(), now)).toBe('09:02');
    expect(timeOf(new Date(2026, 11, 30, 9, 2).toISOString(), now)).toBe('Dec 30 09:02');
    expect(timeOf('?', now)).toBe('?');
    expect(outcomeOf(run, [run])).toBe('success');
    expect(agentName('main')).toBe('Executor');
    expect(entryAgentName('main')).toBe('executor');
    expect(entryAgentName('ai-sdlc:correctness-reviewer:abc')).toBe('correctness reviewer');
  });
});

describe('the live state of a running attempt', () => {
  const live = {
    last: {
      time: '2026-12-30T09:02:00.000Z',
      speaker: 'tool' as const,
      agent: 'ai-sdlc:developer:dev1',
      text: 'Bash pnpm test',
    },
    waiting: [
      { reason: 'test-slot' as const, since: '2026-12-30T09:00:00.000Z' },
      { reason: 'decision' as const, detail: 'DEC-7' },
      { reason: 'permission-prompt' as const, detail: 'executor-2' },
      { reason: 'idle' as const, since: '2026-12-30T09:00:00.000Z' },
    ],
  };
  const withLive = () => {
    const s = service();
    const state = { outcome: 'running', asked: 0 };
    const call = s.api.call.bind(s.api);
    s.api.call = (async (name: never, params: { logLimit?: number }, project: never) => {
      const r = (await call(name, params as never, project)) as { run?: object };
      if (name !== ('runs.show' as never)) return r;
      if (params.logLimit === 1) state.asked += 1;
      return { ...r, run: { ...r.run, outcome: state.outcome, live } };
    }) as typeof s.api.call;
    return { s, state };
  };
  const shown = (el: HTMLElement) => el.querySelector('[aria-label="Live state"]')?.textContent;
  const wait = (rounds = 1) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_POLL_MS * rounds);
    });

  it('is shown, asked for again, and no longer once the run is finished (AC4)', async () => {
    vi.useFakeTimers();
    try {
      const { s, state } = withLive();
      const el = await mount(s);
      await openRun(el);
      expect(shown(el)).toContain('developer: Bash pnpm test');
      expect(shown(el)).toContain('Waiting for a test slot for ');
      expect(shown(el)).toContain('Waiting for decision DEC-7.');
      expect(shown(el)).toContain('Permission prompt at executor-2.');
      expect(shown(el)).toContain('No activity for ');
      await wait();
      await wait();
      expect(state.asked).toBe(2);
      state.outcome = 'success';
      await wait();
      expect(shown(el)).toBeUndefined();
      await wait(3);
      expect(state.asked).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not asked for once the attempt is left, nor for a finished one', async () => {
    vi.useFakeTimers();
    try {
      const { s, state } = withLive();
      const el = await mount(s);
      await openRun(el);
      await wait();
      await click(button(el, 'AISDLC-7, attempt 1'));
      expect(shown(el)).toBeUndefined();
      await wait(3);
      expect(state.asked).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
