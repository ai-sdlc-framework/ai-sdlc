// @vitest-environment jsdom
/** Where focus is after a task is opened from a plan, on return, and after a project choice. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createStubApi } from './__test-helpers/stub-api.js';
import { App } from './App.js';
import { landFocus, planTaskRow } from './keys/panes.js';
import type { ProjectRow, ServiceStore, Snapshot } from './service.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const project = (id: string): ProjectRow => ({
  id,
  root: `/w/${id}`,
  available: true,
  counts: { waiting: 0, running: 0, failed: 0 },
});

const plan = { id: 'RFC-1', title: 'The plan', lifecycle: 'draft', stage: 'building' };
const empty = { items: [], total: 0, cursor: null };

function service() {
  const state = { tasks: [{ id: 'AISDLC-1', title: 'First', landed: false }] };
  const { api } = createStubApi({
    'rfcs.list': () => ({ items: [plan], total: 1 }),
    'rfcs.detail': () => ({
      ok: true,
      ...plan,
      landedCount: 0,
      taskTotal: state.tasks.length,
      questions: [],
      tasks: state.tasks,
    }),
    'hierarchy.boardItems': () => empty,
    'hierarchy.heldPrs': () => empty,
  });
  return { api, state };
}

async function mount(projects: ProjectRow[], initial: string | null) {
  const snapshot: Snapshot = { status: { kind: 'connecting' }, projects };
  const { api, state } = service();
  const store = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    api,
  } as unknown as ServiceStore;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<App store={store} initialProject={initial} />));
  return { el, state };
}

/** A keyboard activation: the element has the focus, then it is clicked. */
const activate = async (el: HTMLElement | null | undefined) => {
  await act(async () => {
    el!.focus();
    el!.click();
  });
};
const escape = () =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
const content = () => document.getElementById('content')!;
const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const taskRow = () => document.querySelector<HTMLElement>('[data-row="AISDLC-1"]');

async function openTaskFromPlan() {
  const mounted = await mount([project('alpha')], 'alpha');
  const { el } = mounted;
  await activate(button(el.querySelector('[data-pane="menu"]')!, 'Plans'));
  await activate(button(el.querySelector('[aria-label="RFCs"]')!, 'RFC-1'));
  await activate(taskRow());
  return mounted;
}

describe('focus after opening a task from a plan', () => {
  it('is on the back link inside the task view', async () => {
    await openTaskFromPlan();
    expect(content().getAttribute('aria-label')).toBe('Tasks');
    expect(content().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(content().querySelector('aside [data-testid="back-link"]'));
  });

  it('returns to the row of the task', async () => {
    await openTaskFromPlan();
    await escape();
    expect(content().getAttribute('aria-label')).toBe('Plans');
    expect(document.activeElement).toBe(taskRow());
  });

  it('goes to the plan when the row no longer exists', async () => {
    const { state } = await openTaskFromPlan();
    state.tasks = [];
    await activate(content().querySelector<HTMLElement>('[data-testid="back-link"]'));
    expect(document.activeElement).toBe(content().querySelector('[aria-label="Plan RFC-1"]'));
  });
});

describe('focus after choosing in the sidebar', () => {
  it('is on the content after a project is chosen, and after the Waiting tile', async () => {
    const { el } = await mount([project('alpha'), project('beta')], null);
    const projects = () => el.querySelector<HTMLElement>('[data-pane="projects"]')!;
    await activate(button(projects(), 'beta'));
    expect(document.activeElement).toBe(content());
    await activate(projects().querySelector<HTMLElement>('[aria-label^="Waiting for you"]'));
    expect(content().getAttribute('aria-label')).toBe('Waiting for you');
    expect(document.activeElement).toBe(content());
  });
});

describe('landFocus', () => {
  const pane = () => {
    document.body.innerHTML =
      '<div data-pane="list" tabindex="-1"></div><button id="other">other</button>';
    return document.querySelector<HTMLElement>('[data-pane="list"]')!;
  };
  const planHtml = '<section aria-label="Plan P" tabindex="-1"><button data-row="T">t</button>';
  const settle = () => new Promise((r) => setTimeout(r));

  it('waits for the view to load', async () => {
    const list = pane();
    const stop = landFocus(planTaskRow('P', 'T'));
    expect(document.activeElement).toBe(list);
    list.innerHTML = planHtml;
    await settle();
    expect(document.activeElement).toBe(list.querySelector('[data-row]'));
    stop();
  });

  it.each(['focus', 'pointer'])('gives up when the person uses the %s', async (how) => {
    const list = pane();
    landFocus(planTaskRow('P', 'T'));
    if (how === 'focus') document.getElementById('other')!.focus();
    else document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const before = document.activeElement;
    list.innerHTML = planHtml;
    await settle();
    expect(document.activeElement).toBe(before);
  });

  it('does nothing without a list pane', () => {
    document.body.innerHTML = '';
    expect(() => landFocus(planTaskRow('P', 'T'))()).not.toThrow();
  });
});
