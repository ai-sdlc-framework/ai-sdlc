import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { DecisionsView, recommendationReason } from './DecisionsView.js';
import { SessionsView, SettingsView, WorktreesView } from './ControlViews.js';
import { evidenceBlock } from './AnswerForm.js';
import { isMac } from '../keys/bindings.js';
import { WaitingContext } from '../nav.js';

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
  vi.restoreAllMocks();
});

async function mount(ui: ReactElement) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(ui));
  return el;
}
const text = (el: Element | null) => el?.textContent ?? '';
const buttons = (el: ParentNode = document.body) => [...el.querySelectorAll('button')];
const button = (label: string | RegExp, el: ParentNode = document.body) => {
  const b = buttons(el).find((x) =>
    typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? ''),
  );
  if (!b) throw new Error(`no button ${String(label)}`);
  return b;
};
const click = (b: HTMLElement) => act(async () => b.click());
/** The one button of an option card. */
const pick = (id: string, el: ParentNode = document.body) =>
  el.querySelector(`[data-option="${id}"] button`) as HTMLButtonElement;
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const P = 'alpha';
const OPERATOR = 'operator:dom';
const meta = () => ({
  serviceVersion: '1',
  contractVersion: '1.2.0',
  project: P,
  operator: OPERATOR,
});

// ── The answer form ──────────────────────────────────────────────────────────

const decisionRecord = (withReason: boolean, lifecycle = 'open', extra: object = {}) => ({
  metadata: { id: 'DEC-7' },
  spec: { summary: 's', options: [] },
  status: {
    lifecycle,
    ...(withReason
      ? {
          evaluation: {
            stageC: {
              recommendation: { optionId: 'opt-b', confidence: 0.9, rationale: 'it is cheaper' },
            },
          },
        }
      : {}),
    ...extra,
  },
});

type Handlers = Parameters<typeof createStubApi>[0];
function decisionApi(
  opts: {
    reason?: boolean;
    evidence?: object;
    answer?: Handlers[string];
    lifecycle?: string;
    status?: object;
    meta?: Handlers[string];
    recommended?: string | undefined;
  } = {},
) {
  const record = decisionRecord(opts.reason ?? true, opts.lifecycle, opts.status);
  return createStubApi({
    meta: opts.meta ?? meta,
    'decisions.list': () => ({ items: [record], total: 1, nextCursor: null, skipped: 0 }),
    'decisions.show': () => ({
      found: true,
      decision: record,
      options: [
        { id: 'opt-a', description: 'first way' },
        { id: 'opt-b', description: 'second way' },
        { id: 'opt-c', description: 'third way' },
      ],
      ...('recommended' in opts
        ? opts.recommended === undefined
          ? {}
          : { recommendedOptionId: opts.recommended }
        : { recommendedOptionId: 'opt-b' }),
    }),
    'decisions.evidence': () =>
      opts.evidence ?? {
        status: 'ledger',
        decisionId: 'DEC-7',
        ok: true,
        claims: [],
        failures: [],
      },
    'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
    'decisions.researchStatus': () => {
      const ev = opts.evidence as { status?: string; ok?: boolean } | undefined;
      return ev?.status === 'no-ledger'
        ? { state: 'none', decisionId: 'DEC-7' }
        : { state: 'ledger', decisionId: 'DEC-7', ok: ev?.ok ?? true };
    },
    'decisions.answer':
      opts.answer ??
      ((p) => ({ ok: true, decisionId: p.decisionId, chosenOptionId: p.optionId, event: {} })),
  });
}

async function open(s: ReturnType<typeof decisionApi>) {
  const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-7" />);
  await vi.waitFor(() =>
    expect(el.querySelector('[aria-label="Options of DEC-7"]')).not.toBeNull(),
  );
  await vi.waitFor(() => expect(button('Accept').disabled).toBe(false));
  return el;
}
const answers = (s: ReturnType<typeof decisionApi>) =>
  s.calls.filter((c) => c.name === 'decisions.answer');

describe('the answer form (AC7)', () => {
  it('renders each option as a button, the recommended one first, marked, with its reason', async () => {
    const s = decisionApi();
    const el = await open(s);
    const options = [...el.querySelectorAll('[aria-label="Options of DEC-7"] li')];
    expect(options.map((b) => b.getAttribute('data-option'))).toEqual(['opt-b', 'opt-a', 'opt-c']);
    expect(options.map((b) => b.getAttribute('data-recommended'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(text(options[0]!)).toContain('★ Recommended');
    expect(text(options[0]!)).toContain('it is cheaper');
    expect(text(options[1]!)).not.toContain('★');
    expect(el.querySelector('input[type="radio"]')).toBeNull();
    expect(buttons(el).some((b) => /^Answer$/.test(b.textContent ?? ''))).toBe(false);
  });

  it('Accept sends the recommended option with the rationale and the operator identity', async () => {
    const s = decisionApi();
    const el = await open(s);
    await click(button('Accept'));
    expect(answers(s).map((c) => c.params)).toEqual([
      {
        decisionId: 'DEC-7',
        optionId: 'opt-b',
        rationale: 'Accepted the recommendation: it is cheaper',
        by: OPERATOR,
      },
    ]);
    await vi.waitFor(() => expect(text(el)).toMatch(/Answered opt-b at \d{4}-\d\d-\d\dT/));
    expect(el.querySelector('[aria-label="Options of DEC-7"]')).toBeNull();
  });

  it('after an answer offers the next waiting item, or says nothing else waits', async () => {
    const next = vi.fn();
    const s = decisionApi();
    const el = await mount(
      <WaitingContext.Provider value={{ ids: ['DEC-7', 'DEC-9'], next }}>
        <DecisionsView api={s.api} project={P} focusId="DEC-7" />
      </WaitingContext.Provider>,
    );
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Options of DEC-7"]')).not.toBeNull(),
    );
    await click(button('Accept'));
    await vi.waitFor(() =>
      expect(text(el)).toContain(
        'The answer is in the catalog; the task it unblocks returns to the queue.',
      ),
    );
    await click(button(/Next waiting item/));
    expect(next).toHaveBeenCalledOnce();
    act(() => root?.unmount());
    const el2 = await mount(
      <WaitingContext.Provider value={{ ids: ['DEC-7'], next }}>
        <DecisionsView api={decisionApi().api} project={P} focusId="DEC-7" />
      </WaitingContext.Provider>,
    );
    await vi.waitFor(() =>
      expect(el2.querySelector('[aria-label="Options of DEC-7"]')).not.toBeNull(),
    );
    await click(button('Accept'));
    await vi.waitFor(() => expect(text(el2)).toContain('Nothing else is waiting.'));
  });

  it('gives each card its own button, Accept on the recommended one, and no other', async () => {
    const s = decisionApi();
    const el = await open(s);
    const cards = [...el.querySelectorAll('[aria-label="Options of DEC-7"] li')];
    expect(cards.map((c) => buttons(c).map((b) => b.textContent))).toEqual([
      ['Accept'],
      ['Choose'],
      ['Choose'],
    ]);
    expect(buttons(el).filter((b) => b.textContent === 'Accept')).toHaveLength(1);
    await click(cards[1] as HTMLElement);
    expect(el.querySelector('input')).toBeNull();
    expect(answers(s)).toHaveLength(0);
  });

  it('submits the one line with Cmd+Enter or Ctrl+Enter, and not while it is empty', async () => {
    const s = decisionApi();
    const el = await open(s);
    await click(pick('opt-a', el));
    const input = el.querySelector('input[aria-label^="opt-a goes against"]') as HTMLInputElement;
    expect(input.placeholder).toBe('One line. Recorded with your answer.');
    const cmdEnter = () =>
      act(async () => {
        const mac = isMac();
        input.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            metaKey: mac,
            ctrlKey: !mac,
            bubbles: true,
          }),
        );
      });
    await cmdEnter();
    expect(answers(s)).toHaveLength(0);
    await type(input, 'the cheaper one hides a cost');
    await cmdEnter();
    expect(answers(s).map((c) => c.params.optionId)).toEqual(['opt-a']);
  });

  it('asks for one line before a non-recommended option and will not send it empty', async () => {
    const s = decisionApi();
    const el = await open(s);
    await click(pick('opt-a', el));
    expect(text(el)).toContain('opt-a goes against the recommendation. Why?');
    const send = button(/^Answer opt-/);
    expect(send.disabled).toBe(true);
    await click(send);
    expect(answers(s)).toHaveLength(0);
    const input = el.querySelector('input[aria-label^="opt-a goes against"]') as HTMLInputElement;
    await type(input, '   ');
    expect(button(/^Answer opt-/).disabled).toBe(true);
    await type(input, 'the cheaper one hides a cost');
    await click(button(/^Answer opt-/));
    expect(answers(s).map((c) => c.params)).toEqual([
      {
        decisionId: 'DEC-7',
        optionId: 'opt-a',
        rationale: 'the cheaper one hides a cost',
        by: OPERATOR,
      },
    ]);
    await vi.waitFor(() => expect(text(el)).toContain('Answered opt-a at'));
  });

  it('puts the primary action rightmost, with Cancel to its left, and Cancel closes the line', async () => {
    const s = decisionApi();
    const el = await open(s);
    await click(pick('opt-c', el));
    const actions = [...el.querySelectorAll('form button')];
    expect(actions.map((b) => b.textContent)).toEqual([
      'Cancel',
      expect.stringMatching(/^Answer opt-c (⌘|Ctrl\+)↵$/),
      expect.stringMatching(/^Send /),
    ]);
    expect(actions[1]!.getAttribute('data-variant')).toBe('primary');
    await click(button('Cancel', el));
    expect(el.querySelector('input')).toBeNull();
  });

  it('asks for one line when the record has no reason for its recommendation', async () => {
    const s = decisionApi({ reason: false });
    const el = await open(s);
    await click(button('Accept'));
    expect(answers(s)).toHaveLength(0);
    expect(text(el)).toContain('Why accept opt-b?');
    await type(
      el.querySelector('input[aria-label="Why accept opt-b?"]') as HTMLInputElement,
      'fine',
    );
    await click(button(/^Answer opt-/));
    expect(answers(s)[0]!.params).toMatchObject({ optionId: 'opt-b', rationale: 'fine' });
  });

  it('asks for a line for every option when the decision has no recommendation', async () => {
    const s = decisionApi({ recommended: undefined });
    const el = await open(s).catch(async () => {
      await vi.waitFor(() => expect(el0()).not.toBeNull());
      return document.body;
    });
    function el0() {
      return document.querySelector('[aria-label="Options of DEC-7"]');
    }
    expect(buttons(el).some((b) => b.textContent === 'Accept')).toBe(false);
    await click(pick('opt-a', el));
    expect(text(el)).toContain('Why opt-a?');
  });

  it('disables every option and promotes none when the ledger did not pass, with the reason', async () => {
    const s = decisionApi({
      evidence: {
        status: 'ledger',
        decisionId: 'DEC-7',
        ok: false,
        claims: [],
        failures: [{ entry: 'f2', reason: 'no quote' }],
      },
    });
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-7" />);
    await vi.waitFor(() => expect(text(el)).toContain('You can answer once a ledger passes.'));
    expect(text(el)).toContain('f2: no quote');
    const options = [...el.querySelectorAll('[aria-label="Options of DEC-7"] li')];
    expect(options.map((b) => b.getAttribute('data-option'))).toEqual(['opt-a', 'opt-b', 'opt-c']);
    expect(options.every((b) => b.querySelector('button')!.disabled)).toBe(true);
    expect(options.every((b) => b.getAttribute('data-recommended') === 'false')).toBe(true);
    expect(text(el.querySelector('[aria-label="Options of DEC-7"]'))).not.toContain('★');
    expect(buttons(el).some((b) => b.textContent === 'Accept')).toBe(false);
    await click(pick('opt-a', el));
    expect(answers(s)).toHaveLength(0);
  });

  it('states why for a missing, malformed and unreadable ledger', () => {
    expect(evidenceBlock({ kind: 'loading' })).toBe('Checking the evidence.');
    expect(evidenceBlock({ kind: 'failed', message: 'boom' })).toBe(
      'Could not read the evidence: boom',
    );
    expect(evidenceBlock({ kind: 'ready', value: { status: 'no-ledger', decisionId: 'D' } })).toBe(
      'You can answer once the research ledger passes.',
    );
    expect(
      evidenceBlock({
        kind: 'ready',
        value: { status: 'malformed', decisionId: 'D', message: 'bad json' },
      }),
    ).toBe('You can answer once a ledger passes.');
    expect(
      evidenceBlock({
        kind: 'ready',
        value: {
          status: 'ledger',
          decisionId: 'D',
          ok: false,
          claims: [],
          failures: [],
          draft: null,
        },
      }),
    ).toBe('You can answer once a ledger passes.');
    expect(
      evidenceBlock({
        kind: 'ready',
        value: {
          status: 'ledger',
          decisionId: 'D',
          ok: true,
          claims: [],
          failures: [],
          draft: null,
        },
      }),
    ).toBeNull();
  });

  it('shows the catalog reason when the service refuses, and lets the person try again', async () => {
    let n = 0;
    const s = decisionApi({
      answer: () =>
        n++ === 0
          ? { ok: false, reason: 'cannot answer DEC-7: the escalation tier owns it' }
          : { ok: true, decisionId: 'DEC-7', chosenOptionId: 'opt-b', event: {} },
    });
    const el = await open(s);
    await click(button('Accept'));
    await vi.waitFor(() =>
      expect(text(el.querySelector('[role="alert"]'))).toContain(
        'cannot answer DEC-7: the escalation tier owns it',
      ),
    );
    expect(text(el)).not.toContain('Answered opt-b');
    await click(button('Accept'));
    await vi.waitFor(() => expect(text(el)).toContain('Answered opt-b at'));
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows a failed call as a reason too', async () => {
    const s = decisionApi({
      answer: () => {
        throw new Error('the connection closed');
      },
    });
    const el = await open(s);
    await click(button('Accept'));
    await vi.waitFor(() => expect(text(el)).toContain('the connection closed'));
  });

  it('cannot answer when the service does not say who the operator is', async () => {
    const s = decisionApi({
      meta: () => ({ serviceVersion: '1', contractVersion: '1.2.0', project: P }),
    });
    const el = await mount(<DecisionsView api={s.api} project={P} focusId="DEC-7" />);
    await vi.waitFor(() => expect(text(el)).toContain('did not say who you are'));
    expect(button('Accept').disabled).toBe(true);
  });

  it('shows the answer an answered decision holds, and no form for a closed one', async () => {
    const answered = decisionApi({
      lifecycle: 'answered',
      status: { answeredOptionId: 'opt-a', answeredAt: '2026-12-13T10:00:00.000Z' },
    });
    const el = await mount(<DecisionsView api={answered.api} project={P} focusId="DEC-7" />);
    await vi.waitFor(() =>
      expect(text(el)).toContain('Answered opt-a at 2026-12-13T10:00:00.000Z'),
    );
    expect(el.querySelector('[aria-label="Options of DEC-7"]')).toBeNull();
    act(() => root?.unmount());
    root = null;
    const withdrawn = decisionApi({ lifecycle: 'withdrawn' });
    const el2 = await mount(<DecisionsView api={withdrawn.api} project={P} focusId="DEC-7" />);
    await vi.waitFor(() =>
      expect(text(el2)).toContain('The record and its reason stay in the catalog.'),
    );
    expect(buttons(el2).some((b) => b.textContent === 'Accept')).toBe(false);
  });

  it('reads the reason of a recommendation from the record, or none', () => {
    const rec = decisionRecord(true);
    expect(recommendationReason(rec, 'opt-b')).toBe('it is cheaper');
    expect(recommendationReason(rec, 'opt-a')).toBeNull();
    expect(recommendationReason(rec, undefined)).toBeNull();
    expect(recommendationReason(decisionRecord(false), 'opt-b')).toBeNull();
    expect(recommendationReason({ status: { recommendationReason: 'r' } }, 'opt-a')).toBe('r');
  });
});

describe('no component shows a CLI command to copy', () => {
  it('has no CopyCommand and no "Answer from a terminal" text in the app source', () => {
    const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
    expect(existsSync(path.join(src, 'views', 'CopyCommand.tsx'))).toBe(false);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx?|css)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(p);
      }
    };
    walk(src);
    for (const f of files) {
      const body = readFileSync(f, 'utf8');
      expect(body, f).not.toMatch(/CopyCommand|Answer from a terminal|navigator\.clipboard/);
    }
  });

  it('renders no command line in the decision detail', async () => {
    const s = decisionApi();
    const el = await open(s);
    expect(el.querySelector('[data-testid="command"]')).toBeNull();
    expect(text(el)).not.toMatch(/cli-decisions|cli-hierarchy/);
  });
});

// ── Sessions: start, stop, restart, hold, resume ─────────────────────────────

function hierarchyApi(over: Handlers = {}) {
  return createStubApi({
    'config.files': () => ({ ok: true, maxBytes: 100, files: [] }),
    'hierarchy.status': () => ({ items: [], cursor: null, total: 0 }),
    'hierarchy.roster': () => ({ items: [], cursor: null, total: 3 }),
    'hierarchy.boardCounts': () => ({ queued: 1, inflight: 2, done: 0, failed: 0 }),
    'hierarchy.up': () => ({ ok: true, started: [{}, {}], existing: [{}], warnings: [] }),
    'hierarchy.down': () => ({ ok: true, stopped: [{}, {}, {}], refused: [] }),
    'hierarchy.restart': () => ({
      ok: true,
      restarted: [{}],
      deferred: [],
      failed: [],
      skipped: [],
    }),
    'hierarchy.hold': (p) => ({ ok: true, held: { reason: p.reason, by: OPERATOR } }),
    'hierarchy.resume': () => ({ ok: true, resumed: true }),
    ...over,
  });
}
const writes = (s: ReturnType<typeof hierarchyApi>) =>
  s.calls.filter(
    (c) => c.name.startsWith('hierarchy.') && !/status|roster|boardCounts/.test(c.name),
  );

describe('hierarchy controls in Sessions (AC7)', () => {
  const sessions = async (s: ReturnType<typeof hierarchyApi>) => {
    const el = await mount(<SessionsView api={s.api} project={P} />);
    await vi.waitFor(() =>
      expect(el.querySelector('[aria-label="Hierarchy controls"]')).not.toBeNull(),
    );
    return el;
  };

  it('starts with the executor count', async () => {
    const s = hierarchyApi();
    const el = await sessions(s);
    await type(el.querySelector('input[aria-label="Executors to start"]') as HTMLInputElement, '2');
    await click(button('Start'));
    expect(writes(s).map((c) => [c.name, c.params])).toEqual([['hierarchy.up', { executors: 2 }]]);
    await vi.waitFor(() => expect(text(el)).toContain('Started 2 sessions; 1 already running.'));
  });

  it('refuses a count out of range without calling', async () => {
    const s = hierarchyApi();
    const el = await sessions(s);
    await type(
      el.querySelector('input[aria-label="Executors to start"]') as HTMLInputElement,
      '40',
    );
    await click(button('Start'));
    expect(writes(s)).toHaveLength(0);
    expect(text(el)).toContain('from 0 to 16');
  });

  for (const [verb, call, params, says] of [
    ['Stop', 'hierarchy.down', {}, 'Stopped 3 sessions.'],
    ['Restart', 'hierarchy.restart', { all: true }, 'Restarted 1 session.'],
  ] as const) {
    it(`${verb} needs a confirmation that says what is in flight`, async () => {
      const s = hierarchyApi();
      const el = await sessions(s);
      await click(button(verb, el));
      expect(writes(s)).toHaveLength(0);
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(text(dialog)).toContain('2 tasks are in flight.');
      expect(text(dialog)).toContain('3');
      const actions = [...dialog.querySelectorAll('button')].map((b) => b.textContent);
      expect(actions.slice(-2)).toEqual(['Cancel', verb]);
      await click(button('Cancel', dialog));
      expect(writes(s)).toHaveLength(0);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await click(button(verb, el));
      await click(button(verb, document.querySelector('[role="dialog"]')!));
      expect(writes(s).map((c) => [c.name, c.params])).toEqual([[call, params]]);
      await vi.waitFor(() => expect(text(el)).toContain(says));
    });
  }

  it('says so when what is in flight could not be read, and still asks', async () => {
    const s = hierarchyApi({
      'hierarchy.boardCounts': () => {
        throw new Error('no board');
      },
    });
    const el = await sessions(s);
    await click(button('Stop', el));
    expect(text(document.querySelector('[role="dialog"]'))).toContain(
      'What is in flight could not be read (no board)',
    );
  });

  it('shows the reason when a write is refused or a restart partly fails', async () => {
    const s = hierarchyApi({
      'hierarchy.down': () => ({ ok: false, reason: 'no session named x' }),
      'hierarchy.restart': () => ({
        ok: true,
        restarted: [],
        deferred: [],
        failed: [{ name: 'executor-a', error: 'pane gone' }],
        skipped: [],
      }),
    });
    const el = await sessions(s);
    await click(button('Stop', el));
    await click(button('Stop', document.querySelector('[role="dialog"]')!));
    await vi.waitFor(() =>
      expect(text(el.querySelector('[role="alert"]'))).toContain('no session named x'),
    );
    await click(button('Restart', el));
    await click(button('Restart', document.querySelector('[role="dialog"]')!));
    await vi.waitFor(() => expect(text(el)).toContain('Failed: executor-a (pane gone).'));
  });

  it('lists what stop left alone', async () => {
    const s = hierarchyApi({
      'hierarchy.down': () => ({
        ok: true,
        stopped: [{}],
        refused: [{ name: 'ai-sdlc-planner', reason: 'not started by up' }],
      }),
    });
    const el = await sessions(s);
    await click(button('Stop', el));
    await click(button('Stop', document.querySelector('[role="dialog"]')!));
    await vi.waitFor(() => expect(text(el)).toContain('ai-sdlc-planner (not started by up)'));
  });

  it('hold asks for a reason, cannot be sent empty, and resume lifts it', async () => {
    const s = hierarchyApi();
    const el = await sessions(s);
    await click(button('Hold', el));
    expect(button('Hold the board', el).disabled).toBe(true);
    const input = el.querySelector('input[aria-label="Reason for the hold"]') as HTMLInputElement;
    await type(input, 'release freeze');
    const actions = [...input.closest('form')!.querySelectorAll('button')].map(
      (b) => b.textContent,
    );
    expect(actions).toEqual(['Cancel', 'Hold the board']);
    await click(button('Hold the board', el));
    expect(writes(s).map((c) => [c.name, c.params])).toEqual([
      ['hierarchy.hold', { reason: 'release freeze' }],
    ]);
    await vi.waitFor(() => expect(text(el)).toContain('The board is held: release freeze'));
    await click(button('Resume', el));
    await vi.waitFor(() => expect(text(el)).toContain('The board is resumed.'));
  });

  it('cancels a hold, and says when resume found no hold or a hold is refused', async () => {
    const s = hierarchyApi({
      'hierarchy.resume': () => ({ ok: true, resumed: false }),
      'hierarchy.hold': () => ({ ok: false, reason: 'the reason is too long' }),
    });
    const el = await sessions(s);
    await click(button('Hold', el));
    await click(button('Cancel', el));
    expect(el.querySelector('input[aria-label="Reason for the hold"]')).toBeNull();
    await click(button('Hold', el));
    await type(
      el.querySelector('input[aria-label="Reason for the hold"]') as HTMLInputElement,
      'x',
    );
    await click(button('Hold the board', el));
    await vi.waitFor(() => expect(text(el.querySelector('[role="alert"]'))).toContain('too long'));
    await click(button('Resume', el));
    await vi.waitFor(() => expect(text(el)).toContain('The board was not held.'));
  });
});

describe('where the hierarchy controls are (AISDLC-1631)', () => {
  const controls = (el: Element) => el.querySelector('[aria-label="Hierarchy controls"]');
  const row = (role: string, state: string) => ({
    entry: { role, name: `ai-sdlc-${role}-${state}`, status: 'running' },
    state,
    attached: false,
  });

  it('puts them above the session list, with the running sessions by role', async () => {
    const items = [
      row('planner', 'idle'),
      row('executor', 'busy'),
      row('executor', 'idle'),
      row('executor', 'gone'),
      row('reviewer', 'busy'),
      row('reviewer', 'idle'),
    ];
    const s = hierarchyApi({
      'hierarchy.status': () => ({ items, cursor: null, total: items.length }),
    });
    const el = await mount(<SessionsView api={s.api} project={P} />);
    await vi.waitFor(() => expect(el.querySelector('table')).not.toBeNull());
    expect(
      controls(el)!.compareDocumentPosition(el.querySelector('table')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(text(controls(el))).toContain('Session hierarchy');
    expect(text(controls(el))).toContain('sessions running');
    expect(text(controls(el))).toContain('5 running: planner, 2 executors, 2 reviewer sessions');
    expect(text(controls(el))).toContain('Hold stops new claims and relaunches');
  });

  it('keeps them when no session is registered', async () => {
    const el = await mount(<SessionsView api={hierarchyApi().api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('No session is registered.'));
    expect(text(controls(el))).toContain('stopped');
    expect(text(controls(el))).toContain('none running');
    expect(button('Start', el).disabled).toBe(false);
  });

  it('keeps them, without a state, when the sessions cannot be read', async () => {
    const s = hierarchyApi({
      'hierarchy.status': () => {
        throw new Error('no tmux');
      },
    });
    const el = await mount(<SessionsView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('Could not read sessions'));
    expect(controls(el)).not.toBeNull();
    expect(text(controls(el))).not.toMatch(/stopped|running:|none running/);
  });

  it('shows none of them in Settings', async () => {
    const s = hierarchyApi();
    const el = await mount(<SettingsView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('no configuration files'));
    expect(controls(el)).toBeNull();
    expect(el.querySelectorAll('button, input')).toHaveLength(0);
  });
});

// ── The two launch buttons ───────────────────────────────────────────────────

describe('the launch buttons (AC7)', () => {
  const entry = { path: '/w/aisdlc-1', branch: 'b', taskId: 'AISDLC-1', pr: null, main: false };

  it('opens a worktree of the list in the editor, and shows a refusal', async () => {
    let refuse = false;
    const s = createStubApi({
      'worktrees.list': () => ({ items: [entry], cursor: null, total: 1 }),
      'worktrees.openInEditor': () =>
        refuse ? { ok: false, reason: 'not-a-registered-worktree' } : { ok: true },
    });
    const el = await mount(<WorktreesView api={s.api} project={P} />);
    await vi.waitFor(() => expect(text(el)).toContain('/w/aisdlc-1'));
    await click(button(/Open in editor/, el));
    expect(s.calls.filter((c) => c.name === 'worktrees.openInEditor').map((c) => c.params)).toEqual(
      [{ worktree: '/w/aisdlc-1' }],
    );
    expect(el.querySelector('[role="alert"]')).toBeNull();
    refuse = true;
    await click(button(/Open in editor/, el));
    await vi.waitFor(() =>
      expect(text(el.querySelector('[role="alert"]'))).toContain('not-a-registered-worktree'),
    );
  });
});
