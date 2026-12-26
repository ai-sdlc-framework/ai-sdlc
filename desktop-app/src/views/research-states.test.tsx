/** AISDLC-1662: the research states of the Decisions screen, with the mockup wording. */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { DecisionsView } from './DecisionsView.js';
import { COALESCE_MS } from './use-view.js';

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

const record = {
  metadata: { id: 'DEC-9' },
  spec: { summary: 's', options: [] },
  status: { lifecycle: 'open' },
};
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

const ledger = (ok: boolean) => ({
  status: 'ledger',
  decisionId: 'DEC-9',
  ok,
  claims: [{ id: 'f1', kind: 'fact', claim: 'c', source: 's', result: ok ? 'passed' : 'failed' }],
  failures: ok ? [] : [{ entry: 'f1', reason: 'no quote' }],
});
const noLedger = { status: 'no-ledger', decisionId: 'DEC-9' };

function api(state: object, evidence: object, request?: () => unknown) {
  let current = state;
  const s = createStubApi({
    meta: () => ({ serviceVersion: '1', contractVersion: '1.9.0', project: 'p', operator: 'o' }),
    'decisions.list': () => ({ items: [record], total: 1, nextCursor: null, skipped: 0 }),
    'decisions.show': () => ({
      found: true,
      decision: record,
      options: [{ id: 'opt-a', description: 'first way' }],
      recommendedOptionId: 'opt-a',
    }),
    'decisions.evidence': () => evidence,
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.researchStatus': () => ({ decisionId: 'DEC-9', ...current }),
    'decisions.requestResearch':
      request ??
      (() => {
        current = { state: 'requested', requestedAt: minutesAgo(1) };
        return { ok: true, decisionId: 'DEC-9', requestedAt: minutesAgo(1) };
      }),
  });
  return Object.assign(s, { set: (next: object) => void (current = next) });
}

const show = (s: ReturnType<typeof api>) =>
  mount(<DecisionsView api={s.api} project="p" focusId="DEC-9" />);
const text = (el: Element | null) => el?.textContent ?? '';
const row = (el: Element) => text(el.querySelector('li[data-lifecycle="open"]'));
const option = (el: Element) =>
  el.querySelector<HTMLButtonElement>('[data-option="opt-a"] button')!;
const button = (el: Element, label: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === label);
const requests = (s: ReturnType<typeof api>) =>
  s.calls.filter((c) => c.name === 'decisions.requestResearch');

describe('research states (AC4)', () => {
  it('offers Request research when there is none, and records the request', async () => {
    const s = api({ state: 'none' }, noLedger);
    const el = await show(s);
    await vi.waitFor(() => expect(text(el)).toContain('No research yet.'));
    expect(row(el)).toContain('no research');
    expect(option(el).disabled).toBe(true);
    expect(text(el)).toContain('You can answer once the research ledger passes.');
    await act(async () => button(el, 'Request research')!.click());
    expect(requests(s)[0]!.params).toEqual({ decisionId: 'DEC-9' });
    await vi.waitFor(() =>
      expect(text(el)).toContain('Research requested 1m ago. The planner has not started it yet.'),
    );
    expect(button(el, 'Request research')).toBeUndefined();
    expect(option(el).disabled).toBe(true);
  });

  it.each([
    ['no-planner', 'The planner is not running; it will see this when it starts.'],
    ['not-queued', 'The planner was not notified; it will see this when it next orients.'],
    ['queued', 'The notice to the planner is queued; it has not started it yet.'],
  ])('says what became of the notice: %s', async (plannerNotice, wording) => {
    const requestedAt = minutesAgo(1);
    const s = api({ state: 'none' }, noLedger, () => {
      s.set({ state: 'requested', requestedAt });
      return { ok: true, decisionId: 'DEC-9', requestedAt, plannerNotice };
    });
    const el = await show(s);
    await vi.waitFor(() => expect(text(el)).toContain('No research yet.'));
    await act(async () => button(el, 'Request research')!.click());
    await vi.waitFor(() => expect(text(el)).toContain(wording));
    expect(text(el)).toContain('Research requested');
  });

  it('shows a running run, and picks up the next state from a board event', async () => {
    const s = api({ state: 'running', startedAt: minutesAgo(3), session: 'planner' }, ledger(true));
    const el = await show(s);
    await vi.waitFor(() =>
      expect(text(el)).toContain(
        'Research running. Started 3m ago by planner; the ledger is checked when it finishes.',
      ),
    );
    expect(row(el)).toContain('researching');
    expect(option(el).disabled).toBe(true);
    s.set({ state: 'ledger', ok: true });
    await act(async () => {
      s.emit('p', 'board');
      await new Promise((r) => setTimeout(r, COALESCE_MS + 50));
    });
    await vi.waitFor(() => expect(row(el)).toContain('researched'));
    expect(text(el)).toContain('Ledger passed: 1 of 1 claims');
    expect(option(el).disabled).toBe(false);
    expect(button(el, 'Run research again')).toBeUndefined();
  });

  it('shows a failed run with its reason and runs it again', async () => {
    const s = api(
      { state: 'failed', failedAt: minutesAgo(2), reason: "it hit the session's usage limit." },
      noLedger,
    );
    const el = await show(s);
    await vi.waitFor(() =>
      expect(text(el)).toContain(
        "Research failed. The research agent stopped before writing a ledger: it hit the session's usage limit.",
      ),
    );
    expect(row(el)).toContain('research failed');
    expect(text(el)).toContain('Starts a new research agent for DEC-9.');
    expect(text(el)).toContain('You can answer once research writes a ledger that passes.');
    expect(option(el).disabled).toBe(true);
    await act(async () => button(el, 'Run research again')!.click());
    expect(requests(s)).toHaveLength(1);
  });

  it('shows a failed ledger with Run research again, and the refusal of a request', async () => {
    const s = api({ state: 'ledger', ok: false }, ledger(false), () => ({
      ok: false,
      reason: 'DEC-9 is answered, not open',
    }));
    const el = await show(s);
    await vi.waitFor(() => expect(text(el)).toContain('The ledger failed: 1 of 1 claims'));
    expect(row(el)).toContain('ledger failed');
    expect(text(el)).toContain('The new agent sees which claims failed.');
    expect(text(el)).toContain('You can answer once a ledger passes.');
    expect(option(el).disabled).toBe(true);
    await act(async () => button(el, 'Run research again')!.click());
    expect(requests(s)).toHaveLength(1);
    await vi.waitFor(() => expect(text(el)).toContain('DEC-9 is answered, not open'));
  });
});

describe('a record that awaits research (AISDLC-1765)', () => {
  const needing = (spec: object) =>
    createStubApi({
      meta: () => ({ serviceVersion: '1', contractVersion: '1.9.0', project: 'p', operator: 'o' }),
      'decisions.list': () => ({
        items: [{ ...record, ...spec }],
        total: 1,
        nextCursor: null,
        skipped: 0,
      }),
      'decisions.show': () => ({
        found: true,
        decision: { ...record, ...spec },
        options: (spec as { spec: { options: unknown[] } }).spec.options,
      }),
      'decisions.evidence': () => noLedger,
      'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
      'decisions.researchStatus': () => ({ decisionId: 'DEC-9', state: 'none' }),
    });

  it.each([
    ['awaiting research', { spec: { summary: 's', options: [], awaitingResearch: true } }],
    [
      'the stand-in options',
      {
        metadata: { id: 'DEC-9', source: 'rfc-open-question' },
        spec: {
          summary: 's',
          options: [
            { id: 'opt-answer', description: 'Answer it' },
            { id: 'opt-defer', description: 'Defer it' },
          ],
        },
      },
    ],
  ])('is shown as needing research: %s', async (_name, spec) => {
    const s = needing(spec);
    const el = await mount(<DecisionsView api={s.api} project="p" focusId="DEC-9" />);
    await vi.waitFor(() => expect(text(el)).toContain('Needs research: this question has no'));
    expect(row(el)).toContain('needs research');
    expect(button(el, 'Request research')).toBeDefined();
    expect(el.querySelector('[data-option]')).toBeNull();
    const free = el.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(free).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        free,
        'my own answer',
      );
      free.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(el.querySelector<HTMLButtonElement>('form button[type="submit"]')!.disabled).toBe(false);
  });

  it('marks the recommended option with the reason it was filed with', async () => {
    const s = needing({
      spec: {
        summary: 's',
        options: [{ id: 'opt-a', description: 'first way' }],
        recommendedOptionId: 'opt-a',
        recommendationReason: 'it is the cheaper one',
      },
    });
    const shown = s.api.call;
    const api = {
      ...s.api,
      call: (async (name, params, project) => {
        const r = await shown(name, params, project);
        return name === 'decisions.show' ? { ...r, recommendedOptionId: 'opt-a' } : r;
      }) as typeof shown,
    };
    const el = await mount(<DecisionsView api={api} project="p" focusId="DEC-9" />);
    await vi.waitFor(() => expect(text(el)).toContain('Recommended'));
    const card = el.querySelector('[data-option="opt-a"]')!;
    expect(card.getAttribute('data-recommended')).toBe('true');
    expect(text(card)).toContain('it is the cheaper one');
  });
});
