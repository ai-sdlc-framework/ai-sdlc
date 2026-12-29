/** AISDLC-1899: decision, task and knowledge text reads correctly. */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { readProjectNotices } from '../home/notices.js';
import { DecisionsView } from './DecisionsView.js';
import { IssuesView } from './IssuesView.js';
import { KnowledgeView } from './KnowledgeView.js';
import { RfcsView } from './RfcsView.js';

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

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}

const text = (el: Element | null) => el?.textContent ?? '';

function decisionApi(spec: object, research: object = { state: 'none' }) {
  const record = {
    metadata: { id: 'DEC-9' },
    spec: { summary: 's', options: [], ...spec },
    status: { lifecycle: 'open' },
  };
  return createStubApi({
    'decisions.list': () => ({ items: [record], total: 1, nextCursor: null, skipped: 0 }),
    'decisions.show': () => ({ found: true, decision: record, options: [] }),
    'decisions.evidence': () => ({ status: 'no-ledger', decisionId: 'DEC-9' }),
    'decisions.proposalStatus': () => ({ state: 'none', decisionId: 'DEC-9' }),
    'decisions.researchStatus': () => ({ decisionId: 'DEC-9', ...research }),
  }).api;
}

async function decisionBody(body: string) {
  const el = await mount(<DecisionsView api={decisionApi({ body })} project="p" focusId="DEC-9" />);
  return vi.waitFor(() => {
    const found = el.querySelector('[aria-label="Body of DEC-9"]');
    expect(found).not.toBeNull();
    return found!;
  });
}

describe('the body of a decision', () => {
  it('shows a table as a table and a code block as a code block', async () => {
    const body = await decisionBody(
      ['| a | b |', '| --- | --- |', '| 1 | 2 |', '', '```', 'const x = 1;', '```'].join('\n'),
    );
    expect([...body.querySelectorAll('th')].map((c) => c.textContent)).toEqual(['a', 'b']);
    expect([...body.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['1', '2']);
    expect(body.querySelector('pre')!.textContent).toBe('const x = 1;');
    expect(body.textContent).not.toContain('```');
  });

  it('runs nothing and gives no link for raw HTML, a script and a javascript: link', async () => {
    const hostile = [
      '<script>window.__pwned = 1</script>',
      '<img src="x" onerror="window.__pwned = 1">',
      '[press me](javascript:window.__pwned=1)',
      '<a href="javascript:window.__pwned=1">here</a>',
    ];
    const body = await decisionBody(hostile.join('\n\n'));
    expect(body.querySelector('a, script, img, iframe, [href], [src], [onerror]')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    for (const line of hostile) expect(body.textContent).toContain(line);
  });
});

describe('the wording', () => {
  it('says "Not routed" for a decision with no tier', async () => {
    const el = await mount(<DecisionsView api={decisionApi({})} project="p" focusId="DEC-9" />);
    await vi.waitFor(() =>
      expect(text(el.querySelector('[data-testid="tier-DEC-9"]'))).toBe('Not routed'),
    );
  });

  it('says "Research requested just now" for a request of this minute', async () => {
    const research = { state: 'requested', requestedAt: new Date().toISOString() };
    const el = await mount(
      <DecisionsView api={decisionApi({}, research)} project="p" focusId="DEC-9" />,
    );
    await vi.waitFor(() => expect(text(el)).toContain('Research requested just now.'));
    expect(text(el)).not.toContain('now ago');
  });

  it('says "1 entry" and "1 link" for one', async () => {
    const api = createStubApi({
      'knowledge.tree': () => ({ items: [], total: 0, nextOffset: null, all: 1, trunks: [] }),
      'knowledge.get': () => ({ entry: null }),
      'knowledge.graph': () => ({
        status: 'ok',
        center: 'k1',
        depth: 1,
        nodes: ['k1'],
        summaries: [],
        edges: [{ from: 'k1', to: 'k1', type: 'depends_on' }],
        beyond: 0,
        hidden: 0,
        nodesLimited: true,
        depthLimited: false,
      }),
    }).api;
    const el = await mount(<KnowledgeView api={api} project="p" focusId="k1" />);
    await vi.waitFor(() => expect(text(el)).toContain('1 entry · 1 link'));
    expect(text(el)).toContain('at most 1 entry;');
    expect(text(el)).not.toContain('1 entries');
  });
});

describe('a task whose last run failed', () => {
  const failed = { taskId: 'T-1', state: 'failed', title: 'one', outcome: 'failed' };
  // The queued manifest is still on the board next to the failed verdict.
  const board = (p: Record<string, unknown>) => {
    const items =
      p.state === 'failed'
        ? [failed]
        : p.state === 'queued'
          ? [{ taskId: 'T-1', state: 'queued' }]
          : [];
    return { items, cursor: null, total: items.length };
  };
  const api = createStubApi({
    'hierarchy.boardItems': board,
    'hierarchy.heldPrs': () => ({ items: [], cursor: null, total: 0 }),
    'rfcs.list': () => ({
      items: [{ id: 'RFC-1', title: 'A plan', lifecycle: 'draft', openQuestions: 0 }],
      total: 1,
      offset: 0,
      limit: 200,
      nextOffset: null,
    }),
    'rfcs.detail': () => ({
      ok: true,
      id: 'RFC-1',
      title: 'A plan',
      lifecycle: 'draft',
      summary: '',
      questions: [],
      questionTotal: 0,
      tasks: [{ id: 'T-1', title: 'one', status: 'To Do', landed: false }],
      taskTotal: 1,
      landedCount: 0,
    }),
  }).api;

  it('shows as failed in its plan', async () => {
    const el = await mount(<RfcsView api={api} project="p" focusId="RFC-1" />);
    await vi.waitFor(() =>
      expect(text(el.querySelector('[aria-label="Tasks"]'))).toContain('T-1 one failed'),
    );
  });

  it('shows as failed on the board', async () => {
    const el = await mount(<IssuesView api={api} project="p" />);
    await vi.waitFor(() =>
      expect(text(el.querySelector('section[aria-label="Failed"]'))).toContain('T-1'),
    );
  });

  it('shows as failed under Waiting for you', async () => {
    const notices = await readProjectNotices(api.call, 'p');
    expect(notices.filter((n) => n.id === 'T-1').map((n) => n.kind)).toEqual(['failed']);
  });
});
