import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';
import { FakeService } from '../__test-helpers/fake-service.js';
import { createStubApi } from '../__test-helpers/stub-api.js';
import {
  createServiceStore,
  type ProjectRow,
  type ServiceStore,
  type Snapshot,
} from '../service.js';
import { COALESCE_MS } from '../views/use-view.js';
import { readProjectNotices } from './notices.js';
import { useWaiting } from './waiting.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const decision = (id: string, lifecycle: string, tier?: string) => ({
  metadata: { id },
  spec: { summary: `summary of ${id}`, options: [] },
  status: { lifecycle, ...(tier ? { escalationTier: tier } : {}) },
});

const page = <T,>(items: T[]) => ({ items, cursor: null, nextCursor: null, total: items.length });

/** One project with every kind of notice, and the answers a stubbed service gives for it. */
function fixture() {
  const data = {
    decisions: [
      decision('DEC-1', 'open', 'operator'),
      decision('DEC-2', 'open', 'design'),
      decision('DEC-3', 'answered', 'operator'),
      decision('DEC-4', 'open'),
    ],
    escalations: [
      { taskId: 'T-3', file: 'T-3-1.json', answered: false, message: 'cannot proceed' },
    ],
    heldPrs: [
      { pr: 12, state: 'open', holdUntil: '2026-12-20T00:00:00.000Z' },
      { pr: 13, state: 'merged', holdUntil: '2026-12-20T00:00:00.000Z' },
    ],
  };
  const s = createStubApi({
    'decisions.list': () => ({ ...page(data.decisions), skipped: 0 }),
    'hierarchy.escalations': () => page(data.escalations),
    'hierarchy.heldPrs': () => page(data.heldPrs),
    'hierarchy.boardItems': (p) =>
      page(
        p.state === 'failed'
          ? [{ taskId: 'T-9', state: 'failed', title: 'broke' }]
          : [{ taskId: 'T-5', state: 'queued', held: true, heldReason: 'cool-down' }],
      ),
  });
  return { ...s, data };
}

describe('notices (AISDLC-1568)', () => {
  it('lists operator-tier decisions, unanswered escalations and held PRs, with a total (AC1)', async () => {
    const f = fixture();
    const notices = await readProjectNotices(f.api.call, 'alpha');
    const kinds = notices.map((n) => `${n.kind}:${n.id}`).sort();
    expect(kinds).toEqual([
      'decision:DEC-1',
      'decision:DEC-4',
      'escalation:T-3',
      'failed:T-9',
      'held-pr:PR #12',
      'held:T-5',
    ]);
  });

  it('updates on a change event', async () => {
    const f = fixture();
    const seen: number[] = [];
    function Probe() {
      const w = useWaiting(f.api, [
        { id: 'alpha', root: '/a', available: true, counts: null },
      ] as ProjectRow[]);
      seen.push(w.items.length);
      return <p data-testid="n">{w.items.length}</p>;
    }
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => root!.render((<Probe />) as ReactElement));
    await vi.waitFor(() => expect(el.textContent).toBe('6'));
    f.data.escalations.push({ taskId: 'T-4', file: 'T-4-1.json', answered: false, message: 'x' });
    await act(async () => {
      f.emit('alpha', 'board');
      await new Promise((r) => setTimeout(r, COALESCE_MS + 50));
    });
    await vi.waitFor(() => expect(el.textContent).toBe('7'));
  });
});

describe('the count of a project equals its entries in the notices list (AC7)', () => {
  it('shows the same number in the project list and in the list', async () => {
    const fake = new FakeService();
    fake.projects = [
      {
        id: 'alpha',
        decisions: ['open', 'answered'],
        sessions: [],
        failed: 0,
        failedItems: ['T-9'],
        escalations: ['T-3', 'T-4'],
        heldPrs: [12],
      },
      { id: 'beta', decisions: ['open'], sessions: [], failed: 0 },
    ];
    const store: ServiceStore = createServiceStore({
      readToken: () => Promise.resolve(fake.token),
      socketFactory: fake.factory,
      sleep: () => new Promise<void>(() => undefined),
    });
    void store.start();
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => root!.render(<App store={store} />));
    await vi.waitFor(() => expect(el.textContent).toContain('Waiting for you6'));
    const rows = [...el.querySelectorAll('[aria-label="Waiting for you"] li')].map(
      (l) => l.textContent ?? '',
    );
    expect(rows).toHaveLength(6);
    for (const [id, n] of [
      ['alpha', 5],
      ['beta', 1],
    ] as const) {
      const shown = el.querySelector(`[data-testid="counts-${id}"]`)?.textContent ?? '';
      expect(shown).toContain(`${n} for you`);
      expect(rows.filter((r) => r.includes(id))).toHaveLength(n);
    }
    store.stop();
  });
});

describe('opening a notice (AC2)', () => {
  async function mountHome() {
    const f = fixture();
    const only = <T,>(project: string, items: T[]) => page(project === 'alpha' ? items : []);
    const stubAll = createStubApi({
      'decisions.list': (_p, proj) => ({ ...only(proj, f.data.decisions), skipped: 0 }),
      'hierarchy.escalations': (_p, proj) => only(proj, f.data.escalations),
      'hierarchy.heldPrs': (_p, proj) => only(proj, f.data.heldPrs),
      'hierarchy.boardItems': () => page([]),
      'hierarchy.roster': () => page([]),
      'backlog.show': (p) => ({
        task: {
          id: p.taskId,
          title: `Title of ${String(p.taskId)}`,
          status: 'To Do',
          priority: 'low',
          labels: [],
          dependencies: [],
          fileLocation: 'open',
          filePath: 'x.md',
          lastModified: '',
        },
      }),
      'hierarchy.verdict': () => ({ ok: false, reason: 'not-in-list' }),
      'hierarchy.escalation': () => ({ ok: false, reason: 'not-in-list' }),
      'decisions.show': (p) => ({
        found: true,
        decision: decision(String(p.decisionId), 'open'),
        options: [],
      }),
      'decisions.evidence': (p) => ({ status: 'no-ledger', decisionId: p.decisionId }),
      'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
      'decisions.researchStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    });
    const snapshot: Snapshot = {
      status: { kind: 'connecting' },
      projects: ['alpha', 'beta'].map((id) => ({
        id,
        root: `/${id}`,
        available: true,
        counts: null,
      })),
    };
    const store = {
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
      api: stubAll.api,
    } as unknown as ServiceStore;
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => root!.render(<App store={store} />));
    await vi.waitFor(() => expect(el.textContent).toContain('Open T-3'));
    const open = async (label: string) => {
      const btn = [...el.querySelectorAll('button')].find((b) => b.textContent === label);
      expect(btn, label).toBeDefined();
      await act(async () => btn!.click());
    };
    return { el, open };
  }

  it('opens an escalation in the Tasks view, on that task', async () => {
    const { el, open } = await mountHome();
    await open('Open T-3');
    await vi.waitFor(() => expect(el.textContent).toContain('Title of T-3'));
    expect(el.querySelector('[aria-current="page"]')?.textContent).toContain('Tasks');
  });

  it('opens a held PR with its hold record and state', async () => {
    const { el, open } = await mountHome();
    await open('Open PR #12');
    await vi.waitFor(() => expect(el.querySelector('[aria-label="Held PR 12"]')).not.toBeNull());
    expect(el.querySelector('[aria-label="Hold record"]')?.textContent).toContain('open');
    expect(el.querySelector('[aria-label="Hold record"]')?.textContent).toContain('2026-12-20');
  });

  it('opens an operator-tier decision in the Decisions view', async () => {
    const { el, open } = await mountHome();
    await open('Open DEC-1');
    await vi.waitFor(() => expect(el.textContent).toContain('summary of DEC-1'));
    expect(el.querySelector('[aria-current="page"]')?.textContent).toContain('Decisions');
  });
});
