import { act } from 'react';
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

const P = { id: 'p', name: 'p', path: '/p' } as never;

async function mountBoard(byState: Record<string, unknown[]>) {
  const s = createStubApi({
    'hierarchy.boardItems': (p: Record<string, unknown>) => {
      const items = byState[p.state as string] ?? [];
      return { items, cursor: null, total: items.length };
    },
    'hierarchy.heldPrs': () => ({ items: [], cursor: null, total: 0 }),
  });
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<IssuesView api={s.api} project={P} />));
  await act(async () => {});
  return el;
}

const row = (el: HTMLElement, id: string) =>
  [...el.querySelectorAll('li')].find((li) => li.textContent?.includes(id))!;

describe('task rows (AISDLC-1617)', () => {
  const items = {
    queued: [
      { taskId: 'AISDLC-1611', state: 'queued', title: 'fix(hooks): refuse a tmux kill-server' },
      { taskId: 'AISDLC-1610', state: 'queued', title: 'feat(desktop-app): task detail' },
      { taskId: 'CANARY-1797262045', state: 'queued', title: 'Hierarchy loop canary probe' },
      {
        taskId: 'AISDLC-1',
        state: 'queued',
        held: true,
        waitsOn: ['AISDLC-1610'],
        title: 'wibble(a-very-long-scope-name): odd',
      },
    ],
    failed: [{ taskId: 'AISDLC-9', state: 'failed', title: 'feat(hooks)!: break it' }],
  };

  it('orders dot, id, subject, held note, type, scope, PR and age; tooltip and name carry the title', async () => {
    const el = await mountBoard(items);
    const li = row(el, 'AISDLC-1611');
    const parts = [
      '[data-status]',
      'strong',
      'span[title]:not([data-status])',
      '[data-badge="type"]',
      '[data-badge="scope"]',
      '[data-testid="pr-state"]',
    ].map((q) => li.querySelector(q)!);
    const pos = parts.map((p) => [...li.querySelectorAll('*')].indexOf(p));
    expect(pos).toEqual([...pos].sort((a, b) => a - b));
    expect(li.querySelector('span[title]:not([data-status])')?.textContent).toBe(
      'Refuse a tmux kill-server',
    );
    const button = li.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe(
      'AISDLC-1611: fix(hooks): refuse a tmux kill-server',
    );
    expect(button.getAttribute('title')).toBe(button.getAttribute('aria-label'));
    expect(li.querySelector('span[title]:not([data-status])')?.getAttribute('title')).toBe(
      'fix(hooks): refuse a tmux kill-server',
    );
    expect(li.querySelector('[data-testid="pr-state"]')?.textContent).toBe('no PR');
    expect(li.textContent).not.toContain('queued');
  });

  it('shows a title without a prefix whole and with no badges', async () => {
    const el = await mountBoard(items);
    const li = row(el, 'CANARY-1797262045');
    expect(li.textContent).toContain('Hierarchy loop canary probe');
    expect(li.querySelector('[data-badge]')).toBeNull();
  });

  it('gives a scope one colour on every row, an unknown type the neutral badge, and a breaking type its bang', async () => {
    const el = await mountBoard({
      queued: [
        { taskId: 'A-1', state: 'queued', title: 'fix(hooks): one' },
        { taskId: 'A-2', state: 'queued', title: 'feat(hooks): two' },
        { taskId: 'A-3', state: 'queued', title: 'wibble(other): three' },
      ],
      failed: items.failed,
    });
    const color = (id: string) =>
      row(el, id).querySelector('[data-badge="scope"]')!.getAttribute('data-scope-color');
    expect(color('A-1')).toBe(color('A-2'));
    expect(row(el, 'A-3').querySelector('[data-badge="type"]')?.getAttribute('data-type')).toBe(
      'neutral',
    );
    expect(row(el, 'A-1').querySelector('[data-badge="type"]')?.getAttribute('data-type')).toBe(
      'fix',
    );
    expect(row(el, 'AISDLC-9').querySelector('[data-badge="type"]')?.textContent).toBe('feat!');
  });

  it('keeps the held reason as a note, cuts a long scope with the full scope in the tooltip', async () => {
    const el = await mountBoard(items);
    const held = [...el.querySelectorAll('section[aria-label="Held"] li')][0]!;
    expect(held.textContent).toContain('waits on AISDLC-1610');
    const scope = held.querySelector('[data-badge="scope"]')!;
    expect(scope.textContent).toBe('a-very-long-sco…');
    expect(scope.getAttribute('title')).toBe('a-very-long-scope-name');
  });

  it('gives every row the same id column width, the longest id on the board', async () => {
    const el = await mountBoard(items);
    expect(document.documentElement.style.getPropertyValue('--id-col')).toBe('17ch');
    const idCells = [...el.querySelectorAll('li strong')];
    expect(idCells.length).toBeGreaterThanOrEqual(5);
    // Every row has the id cell right after the dot and before the subject, so one column width
    // shared through --id-col puts every subject at the same x in every group.
    for (const cell of idCells) {
      expect(cell.previousElementSibling?.getAttribute('data-status')).toBeTruthy();
      expect(cell.nextElementSibling?.getAttribute('title') ?? '').not.toBe('');
    }
  });

  it('uses the same row in Backlog tasks by state', async () => {
    const s = createStubApi({
      'backlog.list': () => ({
        items: [{ id: 'AISDLC-5', title: 'fix(ci): flaky', status: 'To Do', priority: 'high' }],
        cursor: null,
        total: 1,
      }),
    });
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => root!.render(<IssuesView api={s.api} project={P} />));
    await act(async () => {
      [...el.querySelectorAll('button')]
        .find((b) => b.textContent === 'Backlog tasks by state')!
        .click();
    });
    await act(async () => {});
    const li = row(el, 'AISDLC-5');
    expect(li.querySelector('[data-badge="type"]')?.textContent).toBe('fix');
    expect(li.querySelector('[data-badge="scope"]')?.textContent).toBe('ci');
    expect(li.textContent).toContain('Flaky');
    expect(li.textContent).toContain('high');
  });
});
