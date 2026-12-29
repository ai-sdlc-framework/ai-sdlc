// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { RfcsView } from './RfcsView.js';
import { COALESCE_MS } from './use-view.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = 'alpha';
let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

async function mount(api: ReturnType<typeof createStubApi>['api']) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<RfcsView api={api} project={P} />));
  return host;
}

const plan = (id: string, stage: string, landed: number, total: number, kind = 'none') => ({
  id,
  title: `Title ${id}`,
  lifecycle: 'draft',
  openQuestions: 0,
  stage,
  landedCount: landed,
  taskTotal: total,
  next: { kind, text: `Step of ${id}` },
});

function service() {
  const state = { landed: 1, implemented: 2 };
  const s = createStubApi({
    'rfcs.list': () => ({
      items: [
        plan('RFC-4', 'building', state.landed, 4, 'failed-task'),
        plan('RFC-3', 'decide', 0, 0, 'answer-question'),
        plan('RFC-2', 'implemented', 2, 2),
        plan('RFC-1', 'retired', 1, 1),
      ],
      total: 4,
      offset: 0,
      limit: 200,
      nextOffset: null,
      // The service's figures, not a count of the items: the view must show these.
      stages: {
        implemented: state.implemented,
        close: 1,
        building: 3,
        decide: 1,
        'no-tasks': 3,
      },
      nextPlanId: 'RFC-4',
    }),
    'rfcs.detail': (p) => ({
      ok: true,
      ...plan(String(p.id), 'building', 1, 4, 'failed-task'),
      summary: 'The summary.',
      questions: [],
      questionTotal: 0,
      tasks: [],
    }),
  });
  return { ...s, state };
}

const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('[aria-label="RFCs"] button')].map(
    (b) => b.querySelector('span')!.textContent,
  );
const button = (el: HTMLElement, label: RegExp) =>
  [...el.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''))!;
const press = (b: HTMLButtonElement) => act(async () => b.click());
const overview = (el: HTMLElement) => el.querySelector('[aria-label="Progress of all plans"]')!;
const imageNames = (el: Element) =>
  [...el.querySelectorAll('[role="img"]')].map((i) => i.getAttribute('aria-label'));

describe('the progress of plans (AISDLC-1843)', () => {
  it('shows the stage counts of the service, without retired plans', async () => {
    const el = await mount(service().api);
    const box = overview(el);
    expect(box.textContent).toContain('2 of 10 plans implemented');
    expect(box.textContent).toContain('20%');
    expect([...box.querySelectorAll('button[aria-pressed]')].map((b) => b.textContent)).toEqual([
      '2 Implemented',
      '1 Built, not closed',
      '3 Building',
      '1 Needs a decision',
      '3 No tasks yet',
    ]);
    expect(imageNames(box)).toEqual([
      '2 Implemented, 1 Built, not closed, 3 Building, 1 Needs a decision, 3 No tasks yet',
    ]);
    expect(
      [...box.querySelectorAll('rect[data-stage]')].map((r) => r.getAttribute('width')),
    ).toEqual(['20%', '10%', '30%', '10%', '30%']);
    expect(box.textContent).not.toMatch(/retired|superseded/i);
  });

  it('gives the hatch of "Built, not closed" a tile size, so it paints', async () => {
    const box = overview(await mount(service().api));
    const pattern = box.querySelector('pattern')!;
    expect(pattern.getAttribute('width')).toBe('8');
    expect(pattern.getAttribute('height')).toBe('8');
    expect(box.querySelector('rect[data-stage="close"]')!.getAttribute('fill')).toBe(
      `url(#${pattern.id})`,
    );
  });

  it('filters the list from the legend and clears on the second click', async () => {
    const el = await mount(service().api);
    const entry = button(el, /Needs a decision/);
    await press(entry);
    expect(entry.getAttribute('aria-pressed')).toBe('true');
    expect(rows(el)).toHaveLength(1);
    expect(el.querySelector('[aria-label="RFCs"]')!.textContent).toContain('RFC-3');
    await press(entry);
    expect(entry.getAttribute('aria-pressed')).toBe('false');
    expect(rows(el)).toHaveLength(4);
    await press(button(el, /No tasks yet/));
    expect(el.textContent).toContain('No plan is in this stage.');
  });

  it('opens the plan of the next step', async () => {
    const el = await mount(service().api);
    const next = button(el, /^Next step/);
    expect(next.textContent).toBe('Next stepRFC-4Step of RFC-4');
    await press(next);
    const detail = el.querySelector('[aria-label="Plan RFC-4"]')!;
    expect(detail.textContent).toContain('1 of 4 tasks landed');
    expect(detail.textContent).toContain('Next stepStep of RFC-4');
    expect(imageNames(detail)).toEqual(['1 of 4 tasks landed']);
  });

  it('shows no bar and no percentage for a plan without tasks', async () => {
    const el = await mount(service().api);
    const row = button(el, /Title RFC-3/);
    expect(row.textContent).toContain('no tasks');
    expect(row.querySelector('svg')).toBeNull();
    expect(row.textContent).not.toMatch(/%|0\/0/);
  });

  it('uses focusable buttons and gives each bar a text value', async () => {
    const el = await mount(service().api);
    const all = [...el.querySelectorAll('button')];
    expect(all).toHaveLength(10);
    for (const b of all) {
      b.focus();
      expect(document.activeElement).toBe(b);
      expect(b.getAttribute('tabindex')).toBeNull();
    }
    expect(imageNames(el.querySelector('[aria-label="RFCs"]')!)).toEqual([
      '1 of 4 tasks landed',
      '2 of 2 tasks landed',
      '1 of 1 tasks landed',
    ]);
  });

  it('changes the figures after a task lands, without a restart', async () => {
    const s = service();
    const el = await mount(s.api);
    expect(button(el, /Title RFC-4/).textContent).toContain('1/4');
    s.state.landed = 4;
    s.state.implemented = 3;
    await act(async () => {
      s.emit(P, 'board');
      await new Promise((r) => setTimeout(r, COALESCE_MS + 50));
    });
    expect(button(el, /Title RFC-4/).textContent).toContain('4/4');
    expect(imageNames(button(el, /Title RFC-4/))).toEqual(['4 of 4 tasks landed']);
    expect(overview(el).textContent).toContain('3 of 11 plans implemented');
  });
});
