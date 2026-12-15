import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { FakeService } from './__test-helpers/fake-service.js';
import { MENU_ENTRIES } from './menu.js';
import { createServiceStore } from './service.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let stop: (() => void) | null = null;
afterEach(() => {
  act(() => root?.unmount());
  stop?.();
  root = null;
  document.body.innerHTML = '';
});

async function mount(fake: FakeService, readToken?: () => Promise<string>) {
  const store = createServiceStore({
    readToken: readToken ?? (() => Promise.resolve(fake.token)),
    socketFactory: fake.factory,
    sleep: () => new Promise<void>(() => undefined),
  });
  stop = () => store.stop();
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(<App store={store} />);
    void store.start();
  });
  return { el, store };
}

/** Inside a project the list is a rail; the names show once the rail is expanded (AISDLC-1607). */
async function expandRail(el: HTMLElement) {
  await vi.waitFor(() =>
    expect(el.querySelector('[aria-label="Show project names"]')).not.toBeNull(),
  );
  await act(async () =>
    (el.querySelector('[aria-label="Show project names"]') as HTMLElement).click(),
  );
}

const text = (el: HTMLElement) => el.textContent ?? '';

describe('App', () => {
  it('shows the three counts per project and updates on an event', async () => {
    const fake = new FakeService();
    fake.projects = [{ id: 'alpha', decisions: ['open'], sessions: ['running'], failed: 1 }];
    const { el } = await mount(fake);
    await expandRail(el);
    await vi.waitFor(() =>
      expect(text(el.querySelector('[data-testid="counts-alpha"]') as HTMLElement)).toContain(
        '1 waiting1 running1 failed',
      ),
    );
    fake.projects[0]!.decisions.push('open');
    await act(async () => {
      fake.emit('alpha', 'decisions');
    });
    await vi.waitFor(() =>
      expect(text(el.querySelector('[data-testid="counts-alpha"]') as HTMLElement)).toContain(
        '2 waiting1 running1 failed',
      ),
    );
  });

  it('shows the eight menu entries of a selected project', async () => {
    const fake = new FakeService();
    fake.projects = [
      { id: 'alpha', decisions: [], sessions: [], failed: 0 },
      { id: 'beta', available: false, decisions: [], sessions: [], failed: 0 },
    ];
    const { el } = await mount(fake);
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Projects"] li:nth-child(2) > button')).not.toBeNull(),
    );
    expect(el.querySelector('nav')).toBeNull();
    // An unavailable project is not a way in: aria-disabled, no click, and it says so.
    const beta = el.querySelector(
      '[aria-label="Projects"] li:nth-child(3) > button',
    ) as HTMLElement;
    expect(beta.getAttribute('aria-disabled')).toBe('true');
    expect(text(beta)).toContain('unavailable');
    expect(text(el)).not.toContain('(not available)');
    await act(async () => beta.click());
    expect(el.querySelector('nav')).toBeNull();
    await act(async () => {
      (
        el.querySelector('[aria-label="Projects"] li:nth-child(2) > button') as HTMLButtonElement
      ).click();
    });
    const entries = [...el.querySelectorAll('nav li button')].map(
      (b) => b.firstElementChild?.textContent,
    );
    expect(entries).toEqual([...MENU_ENTRIES]);
    expect(entries).toHaveLength(8);
    await act(async () => {
      (el.querySelectorAll('nav li button')[5] as HTMLButtonElement).click();
    });
    expect(el.querySelector('section h2')?.textContent).toBe('Sessions');
  });

  it('marks only the clicked menu entry as the current page', async () => {
    const fake = new FakeService();
    fake.projects = [{ id: 'alpha', decisions: [], sessions: [], failed: 0 }];
    const { el } = await mount(fake);
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Projects"] li:nth-child(2) > button')).not.toBeNull(),
    );
    const projectButton = el.querySelector(
      '[aria-label="Projects"] li:nth-child(2) > button',
    ) as HTMLButtonElement;
    await act(async () => {
      projectButton.click();
    });
    expect(projectButton.getAttribute('aria-pressed')).toBe('true');
    for (const [i, name] of MENU_ENTRIES.entries()) {
      await act(async () => {
        (el.querySelectorAll('nav li button')[i] as HTMLButtonElement).click();
      });
      const current = [...el.querySelectorAll('nav li button')].filter((b) =>
        b.hasAttribute('aria-current'),
      );
      expect(current.map((b) => b.firstElementChild?.textContent)).toEqual([name]);
      expect(current[0]!.getAttribute('aria-current')).toBe('page');
      expect(el.querySelector('section h2')?.textContent).toBe(name);
    }
  });

  it('says so when no project is registered', async () => {
    const fake = new FakeService();
    const { el } = await mount(fake);
    await vi.waitFor(() => expect(text(el)).toContain('No project is registered'));
    expect(text(el)).toContain('Connected to the control service 0.1.0.');
    // The contract version is in the tooltip.
    expect(el.querySelector('[data-state="connected"]')?.getAttribute('title')).toMatch(
      /^Contract \d+\.\d+\.\d+$/,
    );
    // The title bar offers the two ways in that the keys open.
    const names = [...el.querySelectorAll('header button')].map((b) => b.textContent);
    expect(names.some((n) => n?.startsWith('Go to anything'))).toBe(true);
    expect(names.some((n) => n?.startsWith('Shortcuts'))).toBe(true);
  });

  it('shows the not-installed message naming the install command', async () => {
    const fake = new FakeService();
    fake.up = false;
    const { el } = await mount(fake);
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')).not.toBeNull());
    expect(text(el)).toContain('cli-hierarchy service install');
  });

  it('shows the version refusal', async () => {
    const fake = new FakeService();
    fake.contractVersion = '2.0.0';
    const { el } = await mount(fake);
    await vi.waitFor(() => expect(text(el)).toContain('This app is older than the service'));
  });

  it('shows connecting first', async () => {
    const fake = new FakeService();
    const { el } = await mount(fake, () => new Promise<string>(() => undefined));
    expect(text(el)).toContain('Connecting to the local service');
  });
});
