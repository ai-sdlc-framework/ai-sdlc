import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from './__test-helpers/stub-api.js';
import { App } from './App.js';
import { MENU_ENTRIES } from './menu.js';
import { DetailBack, useNavigate } from './nav.js';
import { dotOf, tileLetters } from './Rail.js';
import { isMac } from './keys/bindings.js';
import type { ProjectRow, ServiceStore, Snapshot } from './service.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The views are not under test: a stand-in shows which item is open and can navigate.
vi.mock('./views/index.js', () => ({
  ProjectView: (p: { entry: string; focusId?: string | null }) => {
    const navigate = useNavigate();
    return (
      <div data-testid="view">
        <p data-testid="where">{`${p.entry}:${p.focusId ?? ''}`}</p>
        <button
          type="button"
          onClick={() =>
            navigate(
              { entry: 'Tasks', focusId: 'T-1' },
              { focusId: 'DEC-1', label: 'DEC-1 the summary' },
            )
          }
        >
          go
        </button>
        {['Decisions', 'Plans', 'Tasks'].includes(p.entry) && (
          <aside data-testid="detail-column">
            <DetailBack />
          </aside>
        )}
      </div>
    );
  },
}));

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const project = (id: string, counts = { waiting: 0, running: 0, failed: 0 }): ProjectRow => ({
  id,
  root: `/w/${id}`,
  available: true,
  counts,
});

async function mount(projects: ProjectRow[], initial: string | null = 'alpha') {
  const snapshot: Snapshot = { status: { kind: 'connecting' }, projects };
  const store = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    api: createStubApi({}).api,
  } as unknown as ServiceStore;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<App store={store} initialProject={initial} />));
  return el;
}

const press = async (key: string, init: KeyboardEventInit = {}) => {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
};
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
};
const where = (el: HTMLElement) => el.querySelector('[data-testid="where"]')?.textContent;
const byText = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
const cmd = () => (isMac() ? { metaKey: true } : { ctrlKey: true });

describe('projects rail', () => {
  const two = [project('alpha', { waiting: 2, running: 0, failed: 0 }), project('beta-site')];

  it('renders the rail inside a project and shows names with the buttons and Cmd+B', async () => {
    const el = await mount(two);
    const side = el.querySelector('[aria-label="Projects sidebar"]')!;
    expect(side.textContent).not.toContain('Waiting for you');
    expect(side.querySelector('[aria-label="Waiting for you (0)"]')).not.toBeNull();
    expect(side.textContent).toContain('AL');
    expect(side.textContent).toContain('BE');
    expect(side.querySelector('[data-status="waiting"]')).not.toBeNull();
    await click(side.querySelector('[aria-label="Show project names"]'));
    expect(el.textContent).toContain('Waiting for you');
    expect(el.textContent).toContain('beta-site');
    await click(byText(el, '« Collapse'));
    expect(el.textContent).not.toContain('Waiting for you');
    await press('b', cmd());
    expect(el.textContent).toContain('beta-site');
    await press('b', cmd());
    expect(el.textContent).not.toContain('beta-site');
  });

  it('shows the full list on the Waiting home and has no menu column there', async () => {
    const el = await mount(two, null);
    // The Waiting row carries its count; with something waiting it is a badge.
    const waitingRow = byText(el, 'Waiting for you0');
    expect(waitingRow).toBeDefined();
    expect(el.textContent).toContain('Waiting for you');
    expect(el.textContent).toContain('beta-site');
    expect(el.querySelector('[data-pane="menu"]')).toBeNull();
    expect(el.textContent).not.toContain('Collapse');
  });

  it('opens a project from its tile and goes home from the Waiting tile', async () => {
    const el = await mount(two);
    await click(
      el.querySelector('[aria-label="beta-site (Ctrl+2)"], [aria-label="beta-site (⌘2)"]'),
    );
    expect(el.querySelector('[aria-label="Menu of beta-site"]')).not.toBeNull();
    await click(el.querySelector('[aria-label="Waiting for you (0)"]'));
    expect(el.querySelector('[data-pane="menu"]')).toBeNull();
  });

  it('draws a divider after the Waiting tile and gives each tile a tooltip with its key and counts', async () => {
    const el = await mount([
      project('alpha', { waiting: 2, running: 0, failed: 1 }),
      project('beta'),
    ]);
    const side = el.querySelector('[aria-label="Projects sidebar"]')!;
    expect(
      side.querySelector('[data-testid="rail-divider"] [aria-label^="Waiting"]'),
    ).not.toBeNull();
    const tile = side.querySelector('li:nth-child(2) > button') as HTMLElement;
    expect(tile.title).toBe(`alpha (${isMac() ? '⌘' : 'Ctrl+'}1), 2 waiting, 1 failed`);
    expect(tile.getAttribute('aria-label')).toBe(tile.title);
  });

  it('makes an unavailable project tile aria-disabled, not clickable, and labelled unavailable', async () => {
    const gone = { ...project('old-project'), available: false };
    const el = await mount([project('alpha'), gone]);
    const tile = el.querySelector('[aria-label="old-project: unavailable"]') as HTMLElement;
    expect(tile.getAttribute('aria-disabled')).toBe('true');
    expect(tile.textContent).toContain('OL');
    await click(tile);
    expect(el.querySelector('[aria-label="Menu of old-project"]')).toBeNull();
    expect(el.querySelector('[aria-label="Menu of alpha"]')).not.toBeNull();
  });

  it('derives the letters and the dot', () => {
    expect(tileLetters('alpha')).toBe('AL');
    expect(tileLetters('my-app')).toBe('MY');
    expect(tileLetters('ai-sdlc')).toBe('AI');
    expect(tileLetters('---')).toBe('--');
    const c = (waiting: number, running: number, failed: number) =>
      dotOf({ ...project('x'), counts: { waiting, running, failed } });
    expect(c(1, 1, 1)).toBe('failed');
    expect(c(1, 1, 0)).toBe('waiting');
    expect(c(0, 1, 0)).toBe('running');
    expect(c(0, 0, 0)).toBe('none');
    expect(dotOf({ ...project('x'), counts: null })).toBe('none');
  });
});

describe('menu names', () => {
  it('reads in order and keys 1-9 and 0 open the first ten in that order', async () => {
    expect(MENU_ENTRIES).toEqual([
      'Decisions',
      'Plans',
      'Tasks',
      'Knowledge',
      'Memories',
      'Sessions',
      'Runs',
      'Worktrees',
      'Extensions',
      'Settings',
      'Resources',
    ]);
    const el = await mount([project('alpha')]);
    const menu = el.querySelector('[aria-label="Menu of alpha"]')!;
    expect([...menu.querySelectorAll('button')].map((b) => b.textContent)).toEqual(
      // The eleventh entry, Resources, has no number key and shows none.
      MENU_ENTRIES.map((e, i) => (i < 10 ? `${e}${(i + 1) % 10}` : e)),
    );
    for (const [i, entry] of MENU_ENTRIES.slice(0, 10).entries()) {
      await press(String((i + 1) % 10), {});
      expect(where(el)).toBe(`${entry}:`);
    }
  });
});

describe('navigate with a back link', () => {
  const open = async () => {
    const el = await mount([project('alpha'), project('beta')]);
    await click(byText(el, 'go'));
    return el;
  };

  it('opens the item in its own view with the link and returns with Esc', async () => {
    const el = await open();
    expect(where(el)).toBe('Tasks:T-1');
    expect(el.querySelector('[data-testid="back-link"]')?.textContent).toContain(
      'DEC-1 the summary',
    );
    expect(el.querySelector('[data-testid="back-link"]')?.textContent).toContain('Esc');
    await press('Escape');
    expect(where(el)).toBe('Decisions:DEC-1');
    expect(el.querySelector('[data-testid="back-link"]')).toBeNull();
    await press('Escape');
    expect(where(el)).toBe('Decisions:DEC-1');
  });

  it('puts the link at the top of the detail column of a split view', async () => {
    const el = await open();
    const column = el.querySelector('[data-testid="detail-column"]')!;
    expect(column.querySelector('[data-testid="back-link"]')).not.toBeNull();
    expect(el.querySelectorAll('[data-testid="back-link"]')).toHaveLength(1);
  });

  it('returns when the link is clicked', async () => {
    const el = await open();
    await click(el.querySelector('[data-testid="back-link"]'));
    expect(where(el)).toBe('Decisions:DEC-1');
  });

  it('lets a field or dialog keep its own Esc', async () => {
    const el = await open();
    const input = document.createElement('input');
    el.append(input);
    input.focus();
    await press('Escape');
    expect(el.querySelector('[data-testid="back-link"]')).not.toBeNull();
    await press('?');
  });

  it('drops the link when a menu entry is chosen', async () => {
    const el = await open();
    await click(byText(el, 'Plans1'.slice(0, 5) + '2'));
    expect(el.querySelector('[data-testid="back-link"]')).toBeNull();
    expect(where(el)).toBe('Plans:');
  });

  it('drops the link on a view key and on a project change', async () => {
    let el = await open();
    await press('4');
    expect(el.querySelector('[data-testid="back-link"]')).toBeNull();
    await click(byText(el, 'go'));
    await press('2', cmd());
    expect(el.querySelector('[data-testid="back-link"]')).toBeNull();
    expect(el.querySelector('[aria-label="Menu of beta"]')).not.toBeNull();
    el = await open();
    expect(el).not.toBeNull();
  });

  it('drops the link when the Waiting tile is chosen', async () => {
    const el = await open();
    await click(el.querySelector('[aria-label="Waiting for you (0)"]'));
    expect(el.querySelector('[data-testid="back-link"]')).toBeNull();
  });
});
