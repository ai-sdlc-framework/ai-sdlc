import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackContext } from '../nav.js';
import { createStubApi } from '../__test-helpers/stub-api.js';
import { RfcsView } from './RfcsView.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const P = 'alpha';

/** The view inside a list pane whose scroll position can be set, as in the app. */
async function mount(ui: ReactElement) {
  const pane = document.createElement('section');
  pane.dataset.pane = 'list';
  let top = 0;
  Object.defineProperty(pane, 'scrollTop', { get: () => top, set: (v: number) => (top = v) });
  document.body.append(pane);
  root = createRoot(pane);
  await act(async () => root!.render(ui));
  return pane;
}

const button = (el: Element, label: string | RegExp) => {
  const found = [...el.querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''),
  );
  if (!found) throw new Error(`no button ${String(label)}`);
  return found;
};
const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
const click = (el: Element, label: string | RegExp) => act(async () => button(el, label).click());

const DOC = [
  '---',
  'id: RFC-1',
  'secretmarker: yes',
  '---',
  '',
  '# Title',
  '',
  '## First section',
  '',
  '| Name | Value |',
  '| :--- | ---: |',
  '| a \\| b | **bold `x`** |',
  '| short |',
  '',
  '- [x] done item',
  '- [ ] open item',
  '  - nested item',
  '    1. deeper item',
  '',
  '> quoted line',
  '> ## not a section',
  '',
  '---',
  '',
  '```mermaid',
  'graph TD; A-->B',
  '```',
  '',
  '### Sub `code` section',
  '',
  '3. three',
  '',
  '   more of three',
  '',
  '~~~',
  '# not a heading',
  '~~~',
  '',
  '<script>window.__pwned = 1</script>',
  '<img src="x" onerror="window.__pwned = 1">',
  '![remote](https://evil.example/pixel.png)',
].join('\n');

/** The service: the document in two reads. */
function service(id: string, doc = DOC) {
  const cut = Math.floor(doc.length / 2);
  return createStubApi({
    'rfcs.list': () => ({
      items: [{ id, title: 'A plan', lifecycle: 'draft', openQuestions: 0 }],
      total: 1,
      offset: 0,
      limit: 200,
      nextOffset: null,
    }),
    'rfcs.detail': () => ({
      ok: true,
      id,
      title: 'A plan',
      lifecycle: 'draft',
      summary: 'The summary.',
      questions: [],
      questionTotal: 0,
      tasks: [],
      taskTotal: 0,
      landedCount: 0,
    }),
    'rfcs.show': (p) => ({
      ok: true,
      id,
      title: 'A plan',
      lifecycle: 'draft',
      text: p.offset === undefined ? doc.slice(0, cut) : doc.slice(cut),
      offset: p.offset ?? 0,
      bytes: cut,
      totalBytes: doc.length,
      nextOffset: p.offset === undefined ? cut : null,
    }),
  });
}

async function open(id = 'RFC-1', doc = DOC) {
  const s = service(id, doc);
  const pane = await mount(<RfcsView api={s.api} project={P} />);
  await click(pane, new RegExp(id));
  button(pane, 'Read the full plan').focus();
  await click(pane, 'Read the full plan');
  return { pane, s };
}

const reader = (pane: Element) => pane.querySelector(`[aria-label^="Reading "]`);
const body = (pane: Element) => pane.querySelector('[data-testid="markdown"]')!;

describe('the plan reader', () => {
  it.each(['RFC-1', 'doc-4'])('opens %s in place of the list', async (id) => {
    const { pane, s } = await open(id);
    expect(reader(pane)!.getAttribute('aria-label')).toBe(`Reading ${id}`);
    expect(pane.querySelector('[aria-label="Plan list"]')!.closest('[hidden]')).not.toBeNull();
    expect(body(pane).textContent).toContain('First section');
    expect(s.calls.filter((c) => c.name === 'rfcs.show')).toHaveLength(2);
  });

  it('returns with Back to the same plan and list position', async () => {
    const s = service('RFC-1');
    const pane = await mount(<RfcsView api={s.api} project={P} />);
    await click(pane, /RFC-1/);
    pane.scrollTop = 240;
    const read = button(pane, 'Read the full plan');
    read.focus();
    await act(async () => read.click());
    expect(pane.scrollTop).toBe(0);
    await click(pane, /Back/);
    expect(reader(pane)).toBeNull();
    expect(pane.scrollTop).toBe(240);
    expect(document.activeElement).toBe(read);
    expect(pane.querySelector('[aria-label="Plan RFC-1"]')).not.toBeNull();
    expect(pane.querySelector('[hidden]')).toBeNull();
  });

  it('renders headings, tables, check boxes, nested lists, quotes and rules as such', async () => {
    const { pane } = await open();
    const md = body(pane);
    expect(md.querySelector('h2')!.textContent).toBe('Title');
    expect(md.querySelector('h3')!.textContent).toBe('First section');
    expect(md.querySelector(':scope > h4')!.textContent).toBe('Sub code section');
    expect([...md.querySelectorAll('th')].map((c) => c.textContent)).toEqual(['Name', 'Value']);
    expect([...md.querySelectorAll('td')].map((c) => c.textContent)).toEqual([
      'a | b',
      'bold x',
      'short',
      '',
    ]);
    expect(md.querySelector('td strong code')!.textContent).toBe('x');
    const boxes = [...md.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(md.querySelector('ul ul li')!.textContent).toContain('nested item');
    expect(md.querySelector('ul ul ol li')!.textContent).toBe('deeper item');
    expect(md.querySelector('blockquote p')!.textContent).toBe('quoted line');
    expect(md.querySelector('hr')).not.toBeNull();
    expect(md.querySelector(':scope > ol')!.getAttribute('start')).toBe('3');
    expect(md.querySelector('ol li p')!.textContent).toBe('more of three');
    expect([...md.querySelectorAll('pre')].map((p) => p.textContent)).toEqual([
      'graph TD; A-->B',
      '# not a heading',
    ]);
  });

  it('does not show the frontmatter block', async () => {
    const { pane } = await open();
    expect(pane.textContent).not.toContain('secretmarker');
  });

  it('creates no element for raw HTML, a script tag or an image', async () => {
    const { pane } = await open();
    expect(pane.querySelector('script, img, a, iframe, object, embed, link, [onerror]')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(pane.textContent).toContain('<script>window.__pwned = 1</script>');
    expect(pane.textContent).toContain('![remote](https://evil.example/pixel.png)');
  });

  it('lists the headings in order and moves focus to the clicked section', async () => {
    const { pane } = await open();
    const outline = pane.querySelector('[aria-label="Outline"]')!;
    expect([...outline.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Title',
      'First section',
      'Sub code section',
    ]);
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    await click(outline, 'Sub code section');
    expect(document.activeElement).toBe(body(pane).querySelector(':scope > h4'));
    expect(scrolled).toHaveBeenCalled();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('opens a folded outline from Contents and folds it after a jump', async () => {
    const { pane } = await open();
    const outline = pane.querySelector('[aria-label="Outline"]')!;
    expect(outline.getAttribute('data-open')).toBe('false');
    await click(pane, 'Contents');
    expect(outline.getAttribute('data-open')).toBe('true');
    expect(document.activeElement).toBe(button(outline, 'Title'));
    await click(outline, 'First section');
    expect(outline.getAttribute('data-open')).toBe('false');
  });

  it('takes focus for scrolling and closes with Escape', async () => {
    const { pane } = await open();
    const text = pane.querySelector<HTMLElement>('[aria-label="Text of RFC-1"]')!;
    expect(document.activeElement).toBe(text);
    // A focused region keeps the arrow keys, so they scroll instead of moving rows.
    expect(text.getAttribute('role')).toBe('region');
    expect(text.tabIndex).toBe(0);
    await press(text, 'a');
    await press(text, 'Escape', { metaKey: true });
    expect(reader(pane)).not.toBeNull();
    await press(text, 'Escape');
    expect(reader(pane)).toBeNull();
    expect(document.activeElement).toBe(button(pane, 'Read the full plan'));
  });

  it('leaves Escape to an open menu or dialog', async () => {
    const { pane } = await open();
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);
    await press(menu, 'Escape');
    expect(reader(pane)).not.toBeNull();
  });

  it('claims the back link of the frame while it is open', async () => {
    const claim = vi.fn();
    const s = service('RFC-1');
    const pane = await mount(
      <BackContext.Provider value={{ step: null, onBack: () => {}, claim }}>
        <RfcsView api={s.api} project={P} />
      </BackContext.Provider>,
    );
    await click(pane, /RFC-1/);
    await click(pane, 'Read the full plan');
    expect(claim).toHaveBeenLastCalledWith(true);
    await click(pane, /Back/);
    expect(claim).toHaveBeenLastCalledWith(false);
  });

  it('states a plan with no text and draws no outline', async () => {
    const { pane } = await open('RFC-1', '---\nid: x\n---\n');
    expect(pane.textContent).toContain('This plan has no text.');
    expect(pane.querySelector('[aria-label="Outline"]')).toBeNull();
    expect(() => button(pane, 'Contents')).toThrow();
  });
});
