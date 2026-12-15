import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { FakeService } from './__test-helpers/fake-service.js';
import { createServiceStore } from './service.js';
import { PALETTE_EVENT } from './keys/targets.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let stop: (() => void) | null = null;
afterEach(() => {
  act(() => root?.unmount());
  stop?.();
  root = null;
  document.body.innerHTML = '';
});

async function mount(fake: FakeService, picked: string | null, initialProject?: string) {
  const store = createServiceStore({
    readToken: () => Promise.resolve(fake.token),
    socketFactory: fake.factory,
    sleep: () => new Promise<void>(() => undefined),
  });
  stop = () => store.stop();
  const pick = vi.fn(() => Promise.resolve(picked));
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(<App store={store} pickFolder={pick} initialProject={initialProject ?? null} />);
    void store.start();
  });
  return { el, pick };
}

const text = (el: HTMLElement) => el.textContent ?? '';
const byLabel = (el: HTMLElement, label: string) =>
  el.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
const click = (b: HTMLElement) => act(async () => b.click());
const entry = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>('button')].find((b) =>
    /\+ Add project…/.test(b.textContent ?? ''),
  )!;
const toast = (el: HTMLElement) => el.querySelector('[data-testid="toast"]')?.textContent;

const one = () => {
  const fake = new FakeService();
  fake.projects = ['alpha', 'alpine'].map((id) => ({ id, decisions: [], sessions: [], failed: 0 }));
  return fake;
};

describe('adding a project from the app (AISDLC-1616)', () => {
  it('the empty state says there are no projects and offers the entry', async () => {
    const fake = new FakeService();
    const { el, pick } = await mount(fake, null);
    await vi.waitFor(() => expect(text(el)).toContain('No projects yet.'));
    // The sidebar and the Waiting home each show the entry.
    const entries = [...el.querySelectorAll('button')].filter((b) =>
      /\+ Add project…/.test(b.textContent ?? ''),
    );
    expect(entries).toHaveLength(2);
    await click(entries[1]!);
    expect(pick).toHaveBeenCalledTimes(1);
    await click(entries[0]!);
    expect(pick).toHaveBeenCalledTimes(2);
  });

  it('the sidebar entry sits after the last project; cancel does nothing', async () => {
    const fake = one();
    const { el, pick } = await mount(fake, null);
    await vi.waitFor(() => expect(text(el)).toContain('alpha'));
    const list = el.querySelector('ul[aria-label="Projects"]')!;
    expect(list.nextElementSibling).toBe(entry(el));
    await click(entry(el));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(fake.requests.some((r) => r.call === 'projects.add')).toBe(false);
    expect(toast(el)).toBeFalsy();
  });

  it('the rail tile opens the picker; success shows the project, opens it and says so', async () => {
    const fake = one();
    const { el, pick } = await mount(fake, '/work/beta', 'alpha');
    await vi.waitFor(() => expect(byLabel(el, 'Show project names')).not.toBeNull());
    const tile = byLabel(el, 'Add project…');
    expect(tile.textContent).toBe('+');
    expect(tile.getAttribute('title')).toBe('Add project…');
    // The tile sits directly above the » tile.
    expect(tile.closest('li')!.nextElementSibling).toBe(
      byLabel(el, 'Show project names').closest('li'),
    );
    await click(tile);
    expect(pick).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(toast(el)).toBe('Added beta.'));
    expect(el.querySelector('[aria-label="Menu of beta"]')).not.toBeNull();
    expect(el.querySelector('[aria-label^="beta"]')).not.toBeNull();
  });

  it('a folder that is already registered opens that project and says so', async () => {
    const fake = one();
    const { el } = await mount(fake, '/work/alpha');
    await vi.waitFor(() => expect(text(el)).toContain('alpha'));
    await click(entry(el));
    await vi.waitFor(() => expect(toast(el)).toBe('alpha is already in the list.'));
    expect(el.querySelector('[aria-label="Menu of alpha"]')).not.toBeNull();
  });

  it('a refusal shows the reason of the service and no command', async () => {
    const fake = one();
    const reason = 'This folder is not an ai-sdlc project: it has no .ai-sdlc folder.';
    fake.addResult = () => ({ ok: false, reason });
    const { el } = await mount(fake, '/work/x');
    await vi.waitFor(() => expect(text(el)).toContain('alpha'));
    await click(entry(el));
    await vi.waitFor(() => expect(toast(el)).toBe(reason));
    expect(el.querySelector('[aria-label="Menu of alpha"]')).toBeNull();
  });

  it('a failed call shows its message', async () => {
    const fake = one();
    fake.failing.add('projects.add');
    const { el } = await mount(fake, '/work/x');
    await vi.waitFor(() => expect(text(el)).toContain('alpha'));
    await click(entry(el));
    await vi.waitFor(() => expect(toast(el)).toContain('projects.add broke'));
  });

  it('a picker that cannot open says so', async () => {
    const fake = one();
    const store = createServiceStore({
      readToken: () => Promise.resolve(fake.token),
      socketFactory: fake.factory,
      sleep: () => new Promise<void>(() => undefined),
    });
    stop = () => store.stop();
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => {
      root!.render(<App store={store} pickFolder={() => Promise.reject(new Error('x'))} />);
      void store.start();
    });
    await vi.waitFor(() => expect(text(el)).toContain('alpha'));
    await click(entry(el));
    expect(toast(el)).toBe('The folder picker could not be opened.');
  });

  it('the palette has an Add project command that opens the picker', async () => {
    const fake = one();
    const { el, pick } = await mount(fake, '/work/gamma');
    await vi.waitFor(() => expect(text(el)).toContain('alpha'));
    await act(async () => window.dispatchEvent(new Event(PALETTE_EVENT)));
    const option = [...document.querySelectorAll('[role="option"]')].find((o) =>
      /Add project…/.test(o.textContent ?? ''),
    ) as HTMLElement;
    expect(option.textContent).toContain('Command');
    await click(option);
    expect(pick).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(toast(el)).toBe('Added gamma.'));
  });

  it('no text of the add flow names a command', () => {
    for (const f of ['App.tsx', 'Rail.tsx', 'home/WaitingHome.tsx', 'pick-folder.ts']) {
      const src = readFileSync(join(import.meta.dirname, f), 'utf8');
      const literals = src.match(/'[^'\n]*'|`[^`\n]*`|>[^<>{}\n]+</g) ?? [];
      const joined = literals.filter((l) => /project|folder|picker/i.test(l)).join('\n');
      expect(joined, f).not.toMatch(/cli-|pnpm |npx |git init|--[a-z]/);
    }
  });
});
