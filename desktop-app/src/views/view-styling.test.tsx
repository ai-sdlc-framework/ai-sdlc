import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';
import { Gallery } from '../gallery/Gallery.js';
import { sampleApi, sampleStore } from '../gallery/sample-api.js';
import { MENU_ENTRIES, type MenuEntry } from '../menu.js';
import { ProjectView } from './index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function mount(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  return el;
}

/** Elements whose browser-default look the design system replaces: each must carry a class. */
const STYLED = 'button, ul, ol, table, input, pre, dl, a, article';

function unstyled(el: HTMLElement): string[] {
  const bad = [...el.querySelectorAll(STYLED)].filter((e) => !e.getAttribute('class'));
  const headings = [...el.querySelectorAll('h5, h6')];
  return [...bad, ...headings].map((e) => e.outerHTML.slice(0, 80));
}

const click = (target: Element | undefined | null) =>
  act(async () => {
    (target as HTMLElement).click();
  });
const buttonNamed = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

describe('every view uses the design system (no browser-default look)', () => {
  const opened: Record<MenuEntry, (el: HTMLElement) => Promise<void>> = {
    Decisions: async (el) => {
      await click(buttonNamed(el, 'DEC-0618'));
      await vi.waitFor(() => expect(el.textContent).toContain('Ledger passed'));
    },
    Plans: async (el) => {
      await click(buttonNamed(el, 'RFC-0066'));
      await vi.waitFor(() => expect(el.textContent).toContain('Open questions'));
      await click(buttonNamed(el, 'Read the full plan'));
      await vi.waitFor(() => expect(el.textContent).toContain('window on the local control'));
    },
    Tasks: async (el) => {
      await click(buttonNamed(el, 'Backlog tasks by state'));
      await click(buttonNamed(el, 'completed'));
      await vi.waitFor(() => expect(el.textContent).toContain('Backlog tasks by state'));
    },
    Knowledge: async (el) => {
      await vi.waitFor(() => expect(buttonNamed(el, 'Systems')).toBeDefined());
      await click(buttonNamed(el, 'Systems'));
      await click(buttonNamed(el, 'constraint'));
      await vi.waitFor(() => expect(buttonNamed(el, 'k-0412')).toBeDefined());
      await click(buttonNamed(el, 'k-0412'));
      await vi.waitFor(() => expect(el.textContent).toContain('Relations'));
      await vi.waitFor(() => expect(el.querySelector('[data-id="k-0412"]')).not.toBeNull());
    },
    Memories: async (el) => {
      await click(buttonNamed(el, 'Pattern C routing races'));
      await vi.waitFor(() => expect(el.textContent).toContain('Edit worktree files directly'));
    },
    Sessions: async () => undefined,
    Worktrees: async (el) => {
      await click(buttonNamed(el, 'aisdlc-1600'));
      await vi.waitFor(() => expect(buttonNamed(el, 'App.tsx')).toBeDefined());
      await click(buttonNamed(el, 'App.tsx'));
      await vi.waitFor(() => expect(el.querySelector('[data-testid="diff"]')).not.toBeNull());
      expect(el.querySelectorAll('[data-kind="add"]').length).toBeGreaterThan(0);
    },
    Extensions: async (el) => {
      await click(buttonNamed(el, 'developer'));
      await vi.waitFor(() => expect(el.textContent).toContain('Loaded by'));
    },
    Settings: async () => undefined,
    Runs: async (el) => {
      await click(buttonNamed(el, 'AISDLC-1830'));
      await vi.waitFor(() => expect(el.textContent).toContain('Bash pnpm test'));
      await click(buttonNamed(el, 'More'));
      await vi.waitFor(() => expect(el.textContent).toContain('2 tests failed'));
      await click(buttonNamed(el, 'Logs'));
      expect(el.textContent).toContain('claimed AISDLC-1830');
    },
    Resources: async (el) => {
      await click(el.querySelector('tbody [aria-expanded="false"]'));
      expect(el.textContent).toContain('Task AISDLC-1737');
    },
  };
  const loaded: Record<MenuEntry, string> = {
    Decisions: 'Who owns pushes from several machines?',
    Plans: 'Local control service',
    Tasks: 'AISDLC-1590',
    Knowledge: 'Systems',
    Memories: 'Pattern C routing races',
    Sessions: 'ai-sdlc-executor-1',
    Worktrees: 'aisdlc-1600',
    Extensions: 'PreToolUse[Bash]',
    Settings: 'allowMerge',
    Runs: 'AISDLC-1830',
    Resources: 'executor cap',
  };

  for (const entry of MENU_ENTRIES) {
    it(`${entry}: every list, button, table and field has a design-system class`, async () => {
      const el = await mount(<ProjectView entry={entry} api={sampleApi} project="ai-sdlc" />);
      await vi.waitFor(() => expect(el.textContent).toContain(loaded[entry]));
      expect(unstyled(el)).toEqual([]);
      await opened[entry](el);
      expect(unstyled(el)).toEqual([]);
      expect(el.querySelector('[style]')).toBeNull();
    });
  }

  it('the app shell: project list, menu and connection line are styled', async () => {
    const el = await mount(<App store={sampleStore} initialProject="ai-sdlc" />);
    await vi.waitFor(() =>
      expect(el.textContent).toContain('Who owns pushes from several machines?'),
    );
    expect(unstyled(el)).toEqual([]);
    await click(el.querySelector('[aria-label="Show project names"]'));
    expect(unstyled(el)).toEqual([]);
    expect(el.querySelector('[data-state="connected"]')).not.toBeNull();
    expect(el.querySelector('[aria-current="page"]')?.textContent).toContain('Decisions');
    expect(
      el.querySelector('[data-testid="counts-ai-sdlc"] [data-status="waiting"]'),
    ).not.toBeNull();
    expect(el.textContent).toContain('unavailable');
    await click(buttonNamed(el, 'Settings'));
    await vi.waitFor(() => expect(el.textContent).toContain('allowMerge'));
  });

  it('the gallery shows every component and view in both themes', async () => {
    const el = await mount(<Gallery />);
    for (const theme of ['light', 'dark']) {
      const pane = el.querySelector(`[data-testid="pane-${theme}"]`) as HTMLElement;
      expect(pane.dataset.theme).toBe(theme);
      for (const title of [
        'Color tokens',
        'Buttons',
        'Status badges',
        'Menu items',
        'List rows and table',
        'Cards',
        'Empty, loading and error states',
        'Code block',
        'Key-value list',
        'Overlays (Radix: dialog, tooltip, menus)',
        'Whole app with sample data',
        ...MENU_ENTRIES.map((e) => `View: ${e}`),
      ]) {
        expect(
          pane.querySelector(`section[aria-label="${title}"]`),
          `${theme}: ${title}`,
        ).not.toBeNull();
      }
      expect(pane.querySelectorAll('[data-status]').length).toBeGreaterThan(5);
    }
    await vi.waitFor(() => expect(el.textContent).toContain('ai-sdlc-executor-1'));
  });
});
