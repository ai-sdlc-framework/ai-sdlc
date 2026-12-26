import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ControlEvent } from '@ai-sdlc/control-contract';
import type { ViewApi } from '../service.js';
import { LoadoutSection } from './LoadoutSection.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const cells = (executor: boolean, blocked?: string) => ({
  planner: { on: true },
  'operator-dispatch': { on: true },
  executor: { on: executor, ...(blocked ? { blocked } : {}) },
});

const world = () => ({
  view: {
    ok: true as const,
    rows: [
      {
        kind: 'plugin',
        name: 'ai-sdlc@local',
        origin: 'user',
        locked: 'Always on: it holds the safety checks.',
        roles: cells(true),
      },
      { kind: 'server', name: 'browser', origin: 'project', roles: cells(true) },
      {
        kind: 'server',
        name: 'plugin:slack:slack',
        origin: 'plugin',
        plugin: 'slack@slack',
        roles: cells(false, 'Its plugin is off for this role.'),
      },
      { kind: 'connectors', name: 'Account connectors', origin: 'user', roles: cells(false) },
    ],
    old: [] as { name: string; role: string; busy: boolean; pending: boolean }[],
    problems: [] as string[],
  },
  calls: [] as [string, unknown][],
  refuse: null as string | null,
  listener: null as ((e: ControlEvent) => void) | null,
});

async function open(w: ReturnType<typeof world>) {
  const api = {
    call: (name: string, params: unknown) => {
      w.calls.push([name, params]);
      if (name === 'hierarchy.loadout') return Promise.resolve(structuredClone(w.view));
      return Promise.resolve(w.refuse ? { ok: false, reason: w.refuse } : { ok: true });
    },
    subscribeEvents: (l: (e: ControlEvent) => void) => {
      w.listener = l;
      return () => undefined;
    },
    subscribeTerminal: () => () => undefined,
  } as unknown as ViewApi;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<LoadoutSection api={api} project="alpha" />));
  return el;
}

const byName = (el: HTMLElement, label: string) =>
  el.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)!;
const click = async (b: HTMLElement) => act(async () => b.click());
const restartButton = (el: HTMLElement) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === 'Restart now');

describe('Plugins and tool servers (AISDLC-1742)', () => {
  it('shows a labelled switch per role, locks the safety plugin and writes a change', async () => {
    const w = world();
    const el = await open(w);
    expect(el.querySelectorAll('[role="switch"]')).toHaveLength(12);
    expect(el.textContent).toContain('Always on: it holds the safety checks.');
    expect(el.textContent).toContain('plugin slack@slack');
    expect(el.textContent).toContain('project configuration');
    const locked = byName(el, 'ai-sdlc@local for Executors');
    expect(locked.disabled).toBe(true);
    expect(locked.getAttribute('aria-checked')).toBe('true');
    expect(byName(el, 'plugin:slack:slack for Executors').disabled).toBe(true);

    const browser = byName(el, 'browser for Executors');
    expect(browser.tagName).toBe('BUTTON');
    expect(browser.textContent).toBe('On');
    await click(browser);
    expect(w.calls).toContainEqual([
      'hierarchy.setLoadout',
      { role: 'executor', kind: 'server', name: 'browser', on: false },
    ]);
    await click(byName(el, 'Account connectors for Executors'));
    expect(w.calls).toContainEqual([
      'hierarchy.setLoadout',
      { role: 'executor', kind: 'connectors', on: true },
    ]);
    expect(restartButton(el)).toBeUndefined();
  });

  it('shows why a change is refused and leaves the switch as it was', async () => {
    const w = world();
    w.refuse = 'connectors cannot load';
    const el = await open(w);
    await click(byName(el, 'Account connectors for Executors'));
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('connectors cannot load');
    expect(byName(el, 'Account connectors for Executors').getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('shows a change made elsewhere, names old sessions and restarts only on the click', async () => {
    const w = world();
    const el = await open(w);
    w.view.rows[1]!.roles = cells(false);
    w.view.old = [
      { name: 'x-executor-a', role: 'executor', busy: false, pending: false },
      { name: 'x-executor-b', role: 'executor', busy: true, pending: false },
    ];
    w.view.problems = ['x-planner: refused'];
    await act(async () =>
      w.listener!({ type: 'changed', project: 'alpha', seq: 1, source: 'board' }),
    );
    await vi.waitFor(() => expect(restartButton(el)).toBeDefined());
    expect(byName(el, 'browser for Executors').getAttribute('aria-checked')).toBe('false');
    expect(el.textContent).toContain('x-executor-a (idle), x-executor-b (busy)');
    expect(el.textContent).toContain('x-planner: refused');
    expect(w.calls.map(([n]) => n)).not.toContain('hierarchy.restart');

    w.view.old = w.view.old.map((s) => ({ ...s, pending: true }));
    await click(restartButton(el)!);
    expect(w.calls).toContainEqual(['hierarchy.restart', { loadout: true }]);
    expect(el.textContent).toContain('x-executor-a (restarting)');
    expect(el.textContent).toContain('x-executor-b (restarts when it is idle)');
    expect(restartButton(el)!.disabled).toBe(true);
  });

  it('says so when the loadout cannot be read', async () => {
    const w = world();
    w.view = { ok: false, reason: 'cannot parse config.json' } as never;
    const el = await open(w);
    expect(el.textContent).toContain('cannot parse config.json');
  });
});
