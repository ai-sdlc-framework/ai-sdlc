import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { sampleTaskDetail } from '../gallery/sample-api.js';
import { NavContext } from '../nav.js';
import { IssuesView } from './IssuesView.js';
import { planIdOf, TaskDetail } from './TaskDetail.js';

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

const minimal = {
  id: 'AISDLC-2',
  title: 'Plain',
  status: 'To Do',
  priority: 'low',
  labels: [],
  dependencies: [],
  fileLocation: 'open',
  filePath: 'x.md',
  lastModified: '',
};

const statuses: Record<string, string> = { 'AISDLC-1565': 'Done', 'AISDLC-1568': 'To Do' };
const handlers = (tasks: Record<string, unknown>) => ({
  'backlog.show': (p: Record<string, unknown>) => ({
    task: tasks[p.taskId as string] ?? {
      ...minimal,
      id: p.taskId,
      status: statuses[p.taskId as string] ?? 'To Do',
    },
  }),
  'rfcs.detail': () => ({ ok: true, title: 'A desktop window' }),
});

async function detail(task: Record<string, unknown>, navigate = vi.fn()) {
  const s = createStubApi(handlers({ [task.id as string]: task }));
  const el = await mount(
    <NavContext.Provider value={navigate}>
      <TaskDetail
        api={s.api}
        project="p"
        taskId={task.id as string}
        pr="#7 armed"
        state="queued"
        age="3h"
      />
    </NavContext.Provider>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  return { el, navigate, s };
}

const text = (el: HTMLElement) => el.textContent ?? '';

describe('TaskDetail (AISDLC-1610)', () => {
  it('renders the grid, footer and references for a task with every field', async () => {
    const { el } = await detail(sampleTaskDetail);
    const t = text(el);
    for (const label of [
      'Status',
      'Priority',
      'Pull request',
      'Dispatch',
      'Plan',
      'Depends on',
      'Assignee',
      'Parent task',
      'Milestone',
    ])
      expect(t).toContain(label);
    expect(t).toContain('#7 armed');
    expect(t).toContain('human only');
    expect(t).toContain('RFC-0066 A desktop window');
    expect(t).toContain('@operator');
    expect(t).toContain('queued');
    expect(t).toContain('3h');
    expect(t).toContain('created 2026-12-13');
    expect(t).toContain('updated 2026-12-14');
    expect(t).toContain('completed 2026-12-15');
    expect(t).toContain('drift clean');
    expect(t).toContain('2 references, may write to 1');
    expect(el.querySelector('details')?.hasAttribute('open')).toBe(false);
    expect(t).toContain('/work/sibling-repo');
    expect(el.querySelectorAll('[aria-label="Labels"] li')).toHaveLength(3);
    expect(t).toContain('Context');
    expect(t).toContain('Walkthrough changes 9, 10 and 11.');
  });

  it('renders no empty cell for a task with only the required fields', async () => {
    const { el } = await detail(minimal);
    const t = text(el);
    expect(t).toContain('automatic');
    expect(t).toContain('unassigned');
    expect(t).toContain('none');
    for (const absent of [
      'Parent task',
      'Milestone',
      'drift',
      'reference',
      'created',
      'Blocked',
      'Human only',
    ])
      expect(t).not.toContain(absent);
    expect(el.querySelector('details')).toBeNull();
    expect(el.querySelector('[aria-label="Labels"]')).toBeNull();
    for (const dd of el.querySelectorAll('dd')) expect(dd.textContent?.trim()).not.toBe('');
  });

  it('shows acceptance criteria as read-only checkboxes with their count', async () => {
    const { el } = await detail(sampleTaskDetail);
    const boxes = [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    expect(boxes[0]!.getAttribute('aria-readonly')).toBe('true');
    expect(el.querySelector('input[type="radio"]')).toBeNull();
    await act(async () => boxes[1]!.click());
    expect(boxes[1]!.checked).toBe(false);
    expect(text(el)).toContain('#1');
    expect(text(el)).toContain('#2');
    expect(text(el)).toContain('1 of 2 met');
  });

  it('shows the notice for blocked.reason and for dispatchable false, each on its own', async () => {
    const both = (await detail(sampleTaskDetail)).el;
    expect(text(both)).toContain('Blocked. waits on AISDLC-1568');
    expect(text(both)).toContain('Human only: the walkthrough needs a person');
    await act(() => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    const blockedOnly = (await detail({ ...minimal, blocked: { reason: 'waits' } })).el;
    expect(text(blockedOnly)).toContain('Blocked. waits');
    expect(text(blockedOnly)).not.toContain('Human only');
    await act(() => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    const humanOnly = (await detail({ ...minimal, dispatchable: false })).el;
    expect(text(humanOnly)).toContain('Human only.');
    expect(text(humanOnly)).not.toContain('Blocked.');
  });

  it('renders Markdown and keeps raw HTML as text', async () => {
    const { el } = await detail({
      ...minimal,
      sections: [
        {
          heading: 'Description',
          markdown:
            'One **bold** and `code` here.\ncontinued\n\n- first\n  more\n- second\n\n1. one\n2. two\n\n### Sub\n\n```\n<b>x</b>\n```\n\n<script>alert(1)</script>',
        },
      ],
    });
    expect(el.querySelector('[data-testid="markdown"] strong')?.textContent).toBe('bold');
    expect(el.querySelector('code')?.textContent).toBe('code');
    expect([...el.querySelectorAll('ul li')].map((l) => l.textContent)).toContain('first more');
    expect(el.querySelectorAll('ol li')).toHaveLength(2);
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('b')).toBeNull();
    expect(text(el)).toContain('<script>alert(1)</script>');
    expect(text(el)).toContain('<b>x</b>');
    expect(text(el)).toContain('Sub');
  });

  it('opens the plan and each dependency with the navigation helper', async () => {
    const { el, navigate } = await detail(sampleTaskDetail);
    const from = { focusId: 'AISDLC-1574', label: 'AISDLC-1574 Show the task detail in full' };
    const click = (name: string) =>
      act(async () => el.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click());
    await click('Open plan RFC-0066');
    expect(navigate).toHaveBeenLastCalledWith({ entry: 'Plans', focusId: 'RFC-0066' }, from);
    await click('Open AISDLC-1568');
    expect(navigate).toHaveBeenLastCalledWith({ entry: 'Tasks', focusId: 'AISDLC-1568' }, from);
    await click('Open AISDLC-1600');
    expect(navigate).toHaveBeenLastCalledWith({ entry: 'Tasks', focusId: 'AISDLC-1600' }, from);
    expect(el.querySelectorAll('[data-status="done"]').length).toBeGreaterThan(0);
  });

  it('states a missing task, a failed load and a cut body', async () => {
    const s = createStubApi({ 'backlog.show': () => ({ task: null }) });
    const el = await mount(<TaskDetail api={s.api} project="p" taskId="Z-1" pr="no PR" />);
    expect(text(el)).toContain('Z-1 is not in the backlog');
    const f = createStubApi({});
    const el2 = await mount(<TaskDetail api={f.api} project="p" taskId="Z-2" pr="no PR" />);
    expect(text(el2)).toContain('Could not load Z-2');
    const { el: el3 } = await detail({ ...minimal, sectionsTruncated: true });
    expect(text(el3)).toContain('cut to its size limit');
  });

  it('finds the plan in the labels', () => {
    expect(planIdOf(['x', 'rfc-0066'])).toBe('RFC-0066');
    expect(planIdOf(['x'])).toBeNull();
  });

  it('opens a board row with the task detail, and opens a focused task directly', async () => {
    const s = createStubApi({
      ...handlers({ 'AISDLC-1574': sampleTaskDetail }),
      'hierarchy.boardItems': (p: Record<string, unknown>) => ({
        items:
          p.state === 'queued'
            ? [
                {
                  taskId: 'AISDLC-1574',
                  state: 'queued',
                  title: 'T',
                  prNumber: 5,
                  prState: 'armed',
                },
              ]
            : [],
        cursor: null,
        total: p.state === 'queued' ? 1 : 0,
      }),
      'hierarchy.heldPrs': () => ({ items: [], cursor: null, total: 0 }),
    });
    const el = await mount(<IssuesView api={s.api} project="p" focusId="AISDLC-1574" />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(text(el)).toContain('#5 armed');
    expect(text(el)).toContain('Acceptance criteria');
  });
});
