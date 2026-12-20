/** AISDLC-1663: the "something else" card, the From line, the disabled hint and the closed wording. */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { isMac } from '../keys/bindings.js';
import { closedText, DecisionsView, sourceOf } from './DecisionsView.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | null = null;
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-19T12:00:00Z') }));
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}

const text = (el: Element | null) => el?.textContent ?? '';
const card = (el: Element) =>
  el.querySelector<HTMLElement>('[aria-label="Something else for DEC-7"]')!;
const button = (el: Element, label: string | RegExp) =>
  [...el.querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''),
  );
const click = (b: HTMLElement) => act(async () => b.click());
const area = (el: Element) => card(el).querySelector('textarea')!;

async function type(el: HTMLTextAreaElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const cmdEnter = (el: Element) =>
  act(async () => {
    const mac = isMac();
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: mac, ctrlKey: !mac, bubbles: true }),
    );
  });

const AT = '2026-12-19T11:00:00.000Z';
const base = { decisionId: 'DEC-7', requestedAt: AT, text: 'do the second, but slowly' };

interface Opts {
  proposal?: object;
  ledgerOk?: boolean;
  record?: { metadata?: object; spec?: object; status?: object };
  answer?: () => unknown;
  notice?: 'queued' | 'no-planner';
  discard?: () => unknown;
}

function api(opts: Opts = {}) {
  let proposal: object = opts.proposal ?? { state: 'none' };
  const record = {
    metadata: { id: 'DEC-7', ...opts.record?.metadata },
    spec: { summary: 's', options: [], ...opts.record?.spec },
    status: { lifecycle: 'open', ...opts.record?.status },
  };
  const ok = opts.ledgerOk ?? true;
  const s = createStubApi({
    meta: () => ({
      serviceVersion: '1',
      contractVersion: '1.10.0',
      project: 'p',
      operator: 'operator:dom',
    }),
    'decisions.list': () => ({ items: [record], total: 1, nextCursor: null, skipped: 0 }),
    'decisions.show': () => ({
      found: true,
      decision: record,
      options: [
        { id: 'opt-a', description: 'first way' },
        { id: 'opt-b', description: 'second way' },
      ],
      recommendedOptionId: 'opt-b',
    }),
    'decisions.evidence': () => ({
      status: 'ledger',
      decisionId: 'DEC-7',
      ok,
      claims: [],
      failures: [],
    }),
    'decisions.researchStatus': () => ({ state: 'ledger', decisionId: 'DEC-7', ok }),
    'decisions.proposalStatus': () => ({ decisionId: 'DEC-7', ...proposal }),
    'decisions.requestProposal': (p) => {
      proposal = { state: 'requested', requestedAt: AT, text: p.text };
      return { ok: true, decisionId: 'DEC-7', requestedAt: AT, plannerNotice: opts.notice };
    },
    'decisions.acceptProposal':
      opts.answer ??
      (() => ({ ok: true, decisionId: 'DEC-7', chosenOptionId: 'opt-a', event: {} })),
    'decisions.discardProposal':
      opts.discard ??
      (() => {
        proposal = { state: 'none' };
        return { ok: true, decisionId: 'DEC-7' };
      }),
  });
  return Object.assign(s, { set: (next: object) => void (proposal = next) });
}

const sent = (s: ReturnType<typeof api>, name: string) =>
  s.calls.filter((c) => c.name === name).map((c) => c.params);

async function open(s: ReturnType<typeof api>) {
  const el = await mount(<DecisionsView api={s.api} project="p" focusId="DEC-7" />);
  await vi.waitFor(() => expect(card(el)).not.toBeNull());
  await vi.waitFor(() => expect(text(el)).not.toContain('Checking the evidence.'));
  return el;
}

describe('the something else card (AC2)', () => {
  it('sends the words with Cmd+Enter and waits for the planner, answering nothing', async () => {
    const s = api({ notice: 'queued' });
    const el = await open(s);
    expect(text(card(el))).toContain('Talk it through');
    expect(text(card(el))).toContain('Nothing is recorded until you confirm what it proposes.');
    await cmdEnter(area(el));
    expect(sent(s, 'decisions.requestProposal')).toEqual([]);
    await type(area(el), '  do the second, but slowly ');
    await cmdEnter(area(el));
    expect(sent(s, 'decisions.requestProposal')).toEqual([
      { decisionId: 'DEC-7', text: 'do the second, but slowly' },
    ]);
    await vi.waitFor(() =>
      expect(text(card(el))).toContain(
        'The planner is reading your reply against DEC-7 and its research.',
      ),
    );
    expect(text(card(el))).not.toContain('not running');
    expect(sent(s, 'decisions.answer')).toEqual([]);
  });

  it('says so when no planner is running', async () => {
    const s = api({ notice: 'no-planner' });
    const el = await open(s);
    await type(area(el), 'x');
    await click(button(card(el), /^Send/)!);
    await vi.waitFor(() => expect(text(card(el))).toContain('The planner is not running'));
  });

  it('answers with the proposed option and its condition', async () => {
    const s = api({
      proposal: {
        ...base,
        state: 'proposed',
        proposal: { kind: 'option', optionId: 'opt-a', condition: 'after Friday' },
      },
    });
    const el = await open(s);
    expect(text(card(el))).toContain(
      'I read this as opt-a: first way, with one condition: after Friday.',
    );
    await click(button(card(el), 'Answer opt-a')!);
    expect(sent(s, 'decisions.acceptProposal')).toEqual([{ decisionId: 'DEC-7', requestedAt: AT }]);
    await vi.waitFor(() => expect(text(el)).toContain('Answered opt-a at'));
  });

  it('adds a new option and answers', async () => {
    const s = api({
      proposal: {
        ...base,
        state: 'proposed',
        proposal: { kind: 'new', optionId: 'slow', description: 'Do it slowly' },
      },
      answer: () => ({ ok: true, decisionId: 'DEC-7', chosenOptionId: 'slow', event: {} }),
    });
    const el = await open(s);
    expect(text(card(el))).toContain('I read it as a new option: Do it slowly');
    await click(button(card(el), 'Add the option and answer')!);
    await vi.waitFor(() => expect(text(el)).toContain('Answered slow at'));
  });

  it('shows the refusal of a confirm', async () => {
    const s = api({
      proposal: { ...base, state: 'proposed', proposal: { kind: 'option', optionId: 'opt-a' } },
      answer: () => ({ ok: false, reason: 'the catalog refused it' }),
    });
    const el = await open(s);
    await click(button(card(el), 'Answer opt-a')!);
    await vi.waitFor(() => expect(text(card(el))).toContain('the catalog refused it'));
  });

  it("drops the proposal on That's not what I meant and gives the words back", async () => {
    const s = api({
      proposal: { ...base, state: 'proposed', proposal: { kind: 'option', optionId: 'opt-a' } },
    });
    const el = await open(s);
    await click(button(card(el), "That's not what I meant")!);
    expect(sent(s, 'decisions.discardProposal')).toEqual([
      { decisionId: 'DEC-7', requestedAt: AT },
    ]);
    await vi.waitFor(() => expect(area(el)).not.toBeNull());
    expect(area(el).value).toBe(base.text);
    expect(sent(s, 'decisions.acceptProposal')).toEqual([]);
  });

  it('keeps the proposal when the rejection is refused', async () => {
    const s = api({
      proposal: { ...base, state: 'proposed', proposal: { kind: 'option', optionId: 'opt-a' } },
      discard: () => ({ ok: false, reason: 'no longer current' }),
    });
    const el = await open(s);
    await click(button(card(el), "That's not what I meant")!);
    await vi.waitFor(() => expect(text(card(el))).toContain('no longer current'));
    expect(button(card(el), 'Answer opt-a')).toBeDefined();
  });

  it('shows why the planner could not propose, with the words to send again', async () => {
    const s = api({ proposal: { ...base, state: 'failed', reason: 'it asks a question' } });
    const el = await open(s);
    expect(text(card(el))).toContain('could not propose an answer: it asks a question');
    expect(area(el).value).toBe(base.text);
  });

  it('cannot send or confirm while no answer may be given', async () => {
    const s = api({ ledgerOk: false });
    const el = await open(s);
    await type(area(el), 'x');
    expect(button(card(el), /^Send/)!.disabled).toBe(true);
    await cmdEnter(area(el));
    expect(sent(s, 'decisions.requestProposal')).toEqual([]);
  });
});

describe('the detail wording (AC3)', () => {
  it('says where the decision came from', async () => {
    const s = api({
      record: { spec: { escalation: { raisedBy: 'ai-sdlc-executor-aisdlc-1577' } } },
    });
    const el = await open(s);
    expect(text(el.querySelector('[data-testid="source-DEC-7"]'))).toBe(
      'From escalation from ai-sdlc-executor-aisdlc-1577',
    );
    expect(sourceOf({ metadata: { source: 'rfc-open-question' } })).toBe('rfc open question');
    expect(sourceOf({})).toBeNull();
  });

  it('shows no From line without a source, and marks the choices disabled with the hint', async () => {
    const s = api();
    s.set({ state: 'none' });
    const el = await open(s);
    expect(el.querySelector('[data-testid="source-DEC-7"]')).toBeNull();
    const choices = () => el.querySelector('[aria-label="Choices of DEC-7"]')!;
    expect(choices().hasAttribute('aria-disabled')).toBe(false);
  });

  it('is aria-disabled with the hint while research runs', async () => {
    const s = api();
    const original = s.api.call;
    s.api.call = ((name: string, params: never, project: string) =>
      name === 'decisions.researchStatus'
        ? Promise.resolve({ state: 'requested', decisionId: 'DEC-7', requestedAt: AT })
        : original(name as never, params, project)) as typeof original;
    const el = await open(s);
    await vi.waitFor(() =>
      expect(text(el)).toContain('You can answer once the research ledger passes.'),
    );
    expect(el.querySelector('[aria-label="Choices of DEC-7"]')!.getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('words a closed decision with its age', async () => {
    const s = api({
      record: { metadata: { updated: '2026-12-19T09:00:00Z' }, status: { lifecycle: 'withdrawn' } },
    });
    const el = await mount(<DecisionsView api={s.api} project="p" focusId="DEC-7" />);
    await vi.waitFor(() =>
      expect(text(el)).toMatch(/Closed 3h ago\. The record and its reason stay in the catalog\./),
    );
    expect(el.querySelector('textarea')).toBeNull();
    expect(closedText({})).toBe('Closed. The record and its reason stay in the catalog.');
  });
});
