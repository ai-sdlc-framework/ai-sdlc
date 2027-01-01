import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ControlCallError } from '@ai-sdlc/control-contract';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { NavContext } from '../nav.js';
import { ExtensionsView, KIND_LABELS, noExtensionCalls } from './ExtensionsView.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

type Item = Record<string, unknown> & { id: string; kind: string; name: string; source: string };

const item = (
  kind: string,
  name: string,
  mark = 'in use',
  more: Record<string, unknown> = {},
): Item => ({
  id: `id-${kind}-${name}`,
  kind,
  name,
  source: 'project',
  file: `/work/p/.claude/${name}`,
  route: 'pull-request',
  mark,
  ...more,
});

const SEVEN: Item[] = [
  item('plugin', 'slack@slack', 'in use', { source: 'user', route: 'user-file' }),
  item('agent', 'reviewer', 'replaced'),
  item('skill', 'audit', 'switched off'),
  item('command', 'ship', 'not known'),
  item('hook', 'PreToolUse[Bash]', 'in use'),
  item('rule', 'CLAUDE.md'),
  item('mcp', 'backlog', 'in use', {
    route: 'read-only',
    ignored: true,
    reason: 'git ignores this file, so no pull request can carry a change',
    file: '/work/p/.mcp.json',
  }),
];

const HOSTILE =
  '<script>window.pwned = 1</script>\n[link](https://evil.example)\n<img src="https://evil.example/p.png">';

const loadoutRow = (kind: string, name: string, executor: boolean) => ({
  kind,
  name,
  origin: 'user',
  roles: {
    planner: { on: executor },
    'operator-dispatch': { on: false },
    executor: { on: executor },
  },
});

function handlers(over: Record<string, (p: Record<string, unknown>) => unknown> = {}) {
  return {
    'extensions.list': (p: Record<string, unknown>) => {
      const query = String(p.query ?? '').toLowerCase();
      const items = SEVEN.filter(
        (e) =>
          (!p.kind || e.kind === p.kind) &&
          [e.name, e.source].some((v) => v.toLowerCase().includes(query)),
      );
      return {
        ok: true,
        items,
        total: items.length,
        offset: 0,
        limit: 25,
        nextOffset: null,
        problems: [],
      };
    },
    'extensions.show': (p: Record<string, unknown>) => ({
      ok: true,
      item: SEVEN.find((e) => e.id === p.id),
      text: HOSTILE,
      truncated: false,
      problems: [],
    }),
    'hierarchy.loadout': () => ({
      ok: true,
      rows: [loadoutRow('plugin', 'slack@slack', true), loadoutRow('server', 'backlog', false)],
      old: [],
      problems: [],
    }),
    'worktrees.list': () => ({
      items: [
        { path: '/work/p-task', main: false },
        { path: '/work/p', main: true },
      ],
      cursor: null,
      total: 2,
    }),
    'worktrees.openInEditor': () => ({ ok: true }),
    ...over,
  };
}

async function mount(
  stubbed: ReturnType<typeof createStubApi>,
  focusId: string | null = null,
  navigate = vi.fn(),
) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(
      <NavContext.Provider value={navigate}>
        <ExtensionsView api={stubbed.api} project="p" focusId={focusId} />
      </NavContext.Provider>,
    ),
  );
  return el;
}

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.startsWith(text))!;
const click = (b: HTMLElement) =>
  act(async () => {
    b.click();
  });
const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('[aria-label="Extensions"] li')].map((li) => li.textContent ?? '');
const detail = (el: HTMLElement) =>
  el.querySelector('[aria-label="Extension detail"]') as HTMLElement;

async function type(el: HTMLElement, value: string) {
  const field = el.querySelector('input') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the Extensions screen (AISDLC-1910)', () => {
  it('lists all seven kinds, and filters by kind, name and source (AC2)', async () => {
    const stub = createStubApi(handlers());
    const el = await mount(stub);
    await vi.waitFor(() => expect(rows(el)).toHaveLength(7));
    for (const label of Object.values(KIND_LABELS)) {
      expect(
        rows(el).some((r) => r.includes(label.one)),
        label.one,
      ).toBe(true);
    }
    for (const label of Object.values(KIND_LABELS)) {
      await click(button(el, label.many));
      await vi.waitFor(() => expect(rows(el)).toHaveLength(1));
      expect(rows(el)[0]).toContain(label.one);
      expect(button(el, label.many).getAttribute('aria-pressed')).toBe('true');
    }
    await click(button(el, 'All'));
    await type(el, 'audit');
    await vi.waitFor(() => expect(rows(el)).toHaveLength(1));
    await type(el, 'user');
    await vi.waitFor(() => expect(rows(el)[0]).toContain('slack@slack'));
    expect(el.querySelector('[role="status"]')?.textContent).toBe('1 extensions match.');
    await type(el, 'nothing like it');
    await vi.waitFor(() => expect(el.textContent).toContain('No extension matches.'));
  });

  it('labels each of the four marks in words, in the row and in the detail (AC3)', async () => {
    const el = await mount(createStubApi(handlers()));
    await vi.waitFor(() => expect(rows(el)).toHaveLength(7));
    for (const [name, mark] of [
      ['slack@slack', 'in use'],
      ['reviewer', 'replaced'],
      ['audit', 'switched off'],
      ['ship', 'not known'],
    ] as const) {
      const row = button(el, name);
      expect(row.querySelector(`[data-mark="${mark}"]`)?.textContent).toBe(mark);
      await click(row);
      await vi.waitFor(() =>
        expect(detail(el).querySelector(`[data-mark="${mark}"]`)?.textContent).toBe(mark),
      );
    }
  });

  it('keeps a script tag, a link and an image address as visible text (AC4)', async () => {
    const el = await mount(createStubApi(handlers()), 'rule/id-rule-CLAUDE.md');
    await vi.waitFor(() => expect(detail(el).textContent).toContain('<script>'));
    expect(detail(el).textContent).toContain('[link](https://evil.example)');
    expect(detail(el).textContent).toContain('<img src="https://evil.example/p.png">');
    expect(el.querySelector('script, img, a, iframe')).toBeNull();
    expect((window as { pwned?: number }).pwned).toBeUndefined();
  });

  it('shows an ignored file with its reason and opens the project (AC6)', async () => {
    const stub = createStubApi(handlers());
    const el = await mount(stub);
    await vi.waitFor(() => expect(rows(el)).toHaveLength(7));
    await click(button(el, 'backlog'));
    await vi.waitFor(() => expect(detail(el).textContent).toContain('Open project in editor'));
    expect(detail(el).textContent).toContain('/work/p/.mcp.json');
    expect(detail(el).textContent).toContain('git ignores this file');
    await click(button(el, 'Open project in editor'));
    await vi.waitFor(() =>
      expect(stub.calls.find((c) => c.name === 'worktrees.openInEditor')?.params).toEqual({
        worktree: '/work/p',
      }),
    );
  });

  it('says why the editor did not open', async () => {
    const stub = createStubApi(
      handlers({ 'worktrees.openInEditor': () => ({ ok: false, reason: 'no editor' }) }),
    );
    const el = await mount(stub, 'mcp/id-mcp-backlog');
    await vi.waitFor(() => expect(detail(el).textContent).toContain('Open project in editor'));
    await click(button(el, 'Open project in editor'));
    await vi.waitFor(() =>
      expect(el.querySelector('[role="alert"]')?.textContent).toBe('no editor'),
    );
  });

  it('says which sessions load an item and links to the loadout', async () => {
    const navigate = vi.fn();
    const el = await mount(createStubApi(handlers()), 'plugin/id-plugin-slack@slack', navigate);
    await vi.waitFor(() =>
      expect(detail(el).textContent).toContain('Sessions of: Planner, Executors'),
    );
    await click(button(el, 'Open the loadout in Settings'));
    expect(navigate).toHaveBeenCalledWith(
      { entry: 'Settings', focusId: 'loadout' },
      { focusId: 'plugin/id-plugin-slack@slack', label: 'slack@slack' },
    );
  });

  it.each([
    ['mcp/id-mcp-backlog', 'No role loads it.'],
    ['agent/id-agent-reviewer', 'another copy of this name replaces it'],
    ['skill/id-skill-audit', 'switched off in the settings'],
    ['command/id-command-ship', 'Not known.'],
    ['rule/id-rule-CLAUDE.md', 'Every session in this project.'],
  ])('states "Loaded by" of %s', async (focus, expected) => {
    const el = await mount(createStubApi(handlers()), focus);
    await vi.waitFor(() => expect(detail(el).textContent).toContain(expected));
  });

  it('says so when the service lacks the calls (AC8)', async () => {
    const unknown = () => {
      throw new ControlCallError('unknown-call', 'no call named extensions.list');
    };
    const el = await mount(
      createStubApi(handlers({ 'extensions.list': unknown, 'extensions.show': unknown })),
      'rule/id-rule-CLAUDE.md',
    );
    await vi.waitFor(() => expect(rows(el)).toHaveLength(0));
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Extension list"]')?.textContent).toContain(
        noExtensionCalls(),
      ),
    );
    expect(detail(el).textContent).toContain(noExtensionCalls());
  });

  it('shows a refusal of the list and of the detail', async () => {
    const refusal = () => ({ ok: false, reason: 'the folder cannot be read' });
    const el = await mount(
      createStubApi(handlers({ 'extensions.list': refusal, 'extensions.show': refusal })),
      'rule/x',
    );
    await vi.waitFor(() =>
      expect(detail(el).textContent).toContain('Could not show it: the folder cannot be read'),
    );
    expect(el.textContent).toContain('Could not load extensions: the folder cannot be read');
  });
});
