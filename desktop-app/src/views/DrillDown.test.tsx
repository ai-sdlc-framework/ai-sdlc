import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { IssuesView } from './IssuesView.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

const page = <T,>(items: T[]) => ({ items, cursor: null, total: items.length });
const task = (id: string) => ({
  id,
  title: `Title ${id}`,
  status: 'To Do',
  priority: 'low',
  labels: [],
  dependencies: [],
  fileLocation: 'open',
  filePath: 'x.md',
  lastModified: '',
});

function api() {
  return createStubApi({
    'hierarchy.boardItems': (p) =>
      page(
        p.state === 'failed'
          ? [{ taskId: 'T-9', state: 'failed', title: 'broke', outcome: 'failed' }]
          : p.state === 'queued'
            ? [
                {
                  taskId: 'T-5',
                  state: 'queued',
                  title: 'waits',
                  held: true,
                  heldReason: 'cool-down until noon',
                  waitsOn: ['T-1'],
                },
              ]
            : [],
      ),
    'hierarchy.heldPrs': () => page([]),
    'backlog.show': (p) => ({ task: task(String(p.taskId)) }),
    'hierarchy.verdict': (p) =>
      p.taskId === 'T-9'
        ? {
            ok: true,
            taskId: 'T-9',
            state: 'failed',
            kind: 'verdict',
            outcome: 'failed',
            text: '{ "outcome": "failed" }',
            truncated: false,
          }
        : { ok: false, reason: 'no-record' },
    'hierarchy.escalation': () => ({
      ok: true,
      taskId: 'T-9',
      file: 'T-9-1.json',
      answered: false,
      text: 'escalation body',
      truncated: false,
    }),
    'hierarchy.logTail': () => ({
      ok: true,
      taskId: 'T-9',
      lines: ['first log line', 'last log line'],
      truncated: false,
    }),
    'hierarchy.roster': () =>
      page([
        {
          role: 'executor',
          name: 'exec-t9',
          taskId: 'T-9',
          status: 'running',
          model: 'sonnet',
          startedAt: '2026-12-10T00:00:00Z',
        },
      ]),
  });
}

const select = async (el: HTMLElement, id: string) => {
  const btn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(id));
  await act(async () => btn!.click());
  await settle();
};

describe('drill-down from a failed or held item (AISDLC-1568)', () => {
  it('reaches verdict, escalation file, log tail and session in at most one step each (AC6)', async () => {
    const s = api();
    const el = await mount(<IssuesView api={s.api} project="p" focusId={null} />);
    await settle();
    await select(el, 'T-9');
    const detail = el.querySelector('[aria-label="Drill-down"]')!;
    expect(detail).not.toBeNull();
    // The bar of anchors, then the sections in order.
    const bar = [...detail.querySelectorAll('[aria-label="Drill-down sections"] button')].map(
      (b) => b.textContent,
    );
    expect(bar).toEqual(['Verdict', 'Escalation', 'Log tail', 'Session']);
    const order = [...detail.querySelectorAll('section')].map((x) => x.getAttribute('aria-label'));
    expect(order).toEqual(['Verdict', 'Escalation', 'Log tail', 'Session']);
    // Zero steps: verdict, escalation, session are loaded.
    expect(detail.textContent).toContain('"outcome": "failed"');
    expect(detail.textContent).toContain('escalation body');
    expect(detail.textContent).toContain('exec-t9');
    // The log can hold a secret: it is asked for with one step.
    expect(detail.textContent).not.toContain('last log line');
    expect(s.calls.some((c) => c.name === 'hierarchy.logTail')).toBe(false);
    const show = [...detail.querySelectorAll('button')].find(
      (b) => b.textContent === 'Show log tail',
    );
    await act(async () => show!.click());
    await settle();
    expect(detail.textContent).toContain('last log line');
    const ask = s.calls.find((c) => c.name === 'hierarchy.logTail')!;
    expect(ask.params).toMatchObject({ taskId: 'T-9' });
    // An anchor moves to its section.
    const scrolled: string[] = [];
    for (const sec of detail.querySelectorAll('section')) {
      (sec as HTMLElement).scrollIntoView = () =>
        void scrolled.push(sec.getAttribute('aria-label')!);
    }
    await act(async () =>
      (
        detail.querySelectorAll('[aria-label="Drill-down sections"] button')[3] as HTMLElement
      ).click(),
    );
    expect(scrolled).toEqual(['Session']);
  });

  it('shows why a held item is held, and states a refusal without a verdict', async () => {
    const s = api();
    const el = await mount(<IssuesView api={s.api} project="p" focusId={null} />);
    await settle();
    await select(el, 'T-5');
    const detail = el.querySelector('[aria-label="Drill-down"]')!;
    expect(detail.textContent).toContain('Held: cool-down until noon');
    expect(detail.textContent).toContain('Waits on T-1');
    expect(detail.textContent).toContain('The service has no record for this item yet.');
  });

  it('shows no drill-down for an item that is neither failed nor held', async () => {
    const s = createStubApi({
      'hierarchy.boardItems': (p) =>
        page(p.state === 'queued' ? [{ taskId: 'T-2', state: 'queued', title: 'ok' }] : []),
      'hierarchy.heldPrs': () => page([]),
      'backlog.show': (p) => ({ task: task(String(p.taskId)) }),
    });
    const el = await mount(<IssuesView api={s.api} project="p" focusId={null} />);
    await settle();
    await select(el, 'T-2');
    expect(el.querySelector('[aria-label="Drill-down"]')).toBeNull();
  });

  it('does not carry a shown log tail over to the next selected item', async () => {
    const s = createStubApi({
      'hierarchy.boardItems': (p) =>
        page(
          p.state === 'failed'
            ? [
                { taskId: 'T-8', state: 'failed' },
                { taskId: 'T-9', state: 'failed' },
              ]
            : [],
        ),
      'hierarchy.heldPrs': () => page([]),
      'backlog.show': (p) => ({ task: task(String(p.taskId)) }),
      'hierarchy.logTail': (p) => ({
        ok: true,
        taskId: p.taskId,
        lines: [`log of ${String(p.taskId)}`],
        truncated: false,
      }),
      'hierarchy.roster': () => page([]),
    });
    const el = await mount(<IssuesView api={s.api} project="p" focusId={null} />);
    await settle();
    await select(el, 'T-8');
    const show = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Show log tail');
    await act(async () => show!.click());
    await settle();
    expect(el.textContent).toContain('log of T-8');
    await select(el, 'T-9');
    expect(el.textContent).not.toContain('log of T-8');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Show log tail')).toBe(
      true,
    );
  });

  it('shows a failed load and a refused log tail in words', async () => {
    const s = createStubApi({
      'hierarchy.boardItems': (p) =>
        page(p.state === 'failed' ? [{ taskId: 'T-9', state: 'failed' }] : []),
      'hierarchy.heldPrs': () => page([]),
      'backlog.show': (p) => ({ task: task(String(p.taskId)) }),
      'hierarchy.logTail': () => ({ ok: false, reason: 'not-in-list' }),
      'hierarchy.roster': () => page([]),
    });
    const el = await mount(<IssuesView api={s.api} project="p" focusId={null} />);
    await settle();
    await select(el, 'T-9');
    const detail = el.querySelector('[aria-label="Drill-down"]')!;
    expect(detail.textContent).toContain('Could not load the verdict');
    expect(detail.textContent).toContain('Could not load the escalation');
    expect(detail.textContent).toContain('No session is recorded for this item.');
    const show = [...detail.querySelectorAll('button')].find(
      (b) => b.textContent === 'Show log tail',
    );
    await act(async () => show!.click());
    await settle();
    expect(detail.textContent).toContain('The service does not list this item.');
  });
});
