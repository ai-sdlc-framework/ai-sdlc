/**
 * The layout rules of the browser check (AISDLC-1854), measured in the page:
 * the page and its content pane do not scroll sideways; no visible text or control lies outside a
 * bordered or clipping box around it, unless it is inside one that scrolls (sideways, only code
 * blocks and tables may); no two controls overlap.
 */
import type { Page } from 'playwright';

/** A fault that stays for now: one view, one element (a CSS selector) and why. */
export interface KnownException {
  view: string;
  element: string;
  reason: string;
}

export interface LayoutResult {
  faults: string[];
  /** The selectors of the exceptions that matched a fault. */
  used: string[];
}

/** Measures the page now. `allowed` holds the selectors excused in this view. */
export function measure(page: Page, allowed: string[]): Promise<LayoutResult> {
  return page.evaluate((selectors) => {
    const faults = new Set<string>();
    const used = new Set<string>();
    /**
     * What is meant to scroll sideways. Every other box that scrolls does so up and down, and
     * content wider than it is a fault.
     */
    const SIDEWAYS = 'pre, [class*="tableScroll"], [aria-label="Limits table"]';
    const CONTROLS =
      'button, a[href], input, select, textarea, summary, [role="button"], [role="separator"][tabindex]';

    const describe = (el: Element) => {
      const label = el.getAttribute('aria-label');
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
      const classes = [...el.classList].map((c) => `.${c}`).join('');
      return `${el.tagName.toLowerCase()}${classes}${label ? `[aria-label="${label}"]` : ''} "${text}"`;
    };
    const report = (fault: string, el: Element) => {
      const excused = selectors.find((s) => el.matches(s));
      if (excused) used.add(excused);
      else faults.add(`${fault}: ${describe(el)}`);
    };

    /** Drawn for a person: not hidden, not the screen-reader-only kind, not inside a drawing. */
    const shown = (el: Element) => {
      if (el.closest('svg, .xterm, .visually-hidden, .skip-link')) return false;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    const bordered = (s: CSSStyleDeclaration) =>
      (['Top', 'Right', 'Bottom', 'Left'] as const).every(
        (side) =>
          parseFloat(s[`border${side}Width`]) > 0 &&
          s[`border${side}Style`] !== 'none' &&
          !/(transparent|,\s*0\))$/.test(s[`border${side}Color`]),
      );

    /**
     * The boxes an element has to stay in. Sideways it is every clipping or bordered ancestor, up to
     * one that is meant to scroll or cuts the text on purpose: a box can itself be cut further up.
     * Up and down it is the nearest one, and none inside a box that scrolls.
     */
    const boxes = (start: Element | null, isText: boolean) => {
      const x: Element[] = [];
      let y: Element | null | undefined;
      let xDone = false;
      for (let a = start; a && a !== document.documentElement; a = a.parentElement) {
        const s = getComputedStyle(a);
        const border = bordered(s);
        if (!xDone) {
          const cutOnPurpose = isText && s.overflowX !== 'visible' && s.textOverflow === 'ellipsis';
          const scrollsOnPurpose = /auto|scroll/.test(s.overflowX) && a.matches(SIDEWAYS);
          xDone = cutOnPurpose || scrollsOnPurpose;
          if (!xDone && (s.overflowX !== 'visible' || border)) x.push(a);
        }
        if (y === undefined) {
          if (/auto|scroll/.test(s.overflowY)) y = null;
          else if (s.overflowY !== 'visible') y = s.webkitLineClamp !== 'none' ? null : a;
          else if (border) y = a;
        }
        if (s.position === 'fixed') break;
      }
      return { x, y: y ?? null, window: !xDone };
    };

    const check = (el: Element, rects: DOMRect[], start: Element | null, isText: boolean) => {
      const { x, y, window: inWindow } = boxes(start, isText);
      const by = y?.getBoundingClientRect();
      for (const r of rects) {
        if (r.width === 0 || r.height === 0) continue;
        const outside = (b: { left: number; right: number }) =>
          r.left < b.left - 1 || r.right > b.right + 1;
        const cut = x.find((a) => outside(a.getBoundingClientRect()));
        if (cut) report(`sticks out sideways of ${describe(cut)}`, el);
        else if (inWindow && outside({ left: 0, right: window.innerWidth }))
          report('sticks out sideways of the window', el);
        if (by && (r.top < by.top - 2 || r.bottom > by.bottom + 2))
          report(`sticks out vertically of ${describe(y!)}`, el);
      }
    };

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement!;
      if (!node.textContent!.trim() || el.closest('option, style, script') || !shown(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      check(el, [...range.getClientRects()], el, true);
    }

    const controls = [...document.querySelectorAll(CONTROLS)].filter(shown);
    for (const el of controls) {
      check(el, [el.getBoundingClientRect()], el.parentElement, false);
    }
    // An element that cuts its own text must itself stay in its box.
    for (const el of document.body.querySelectorAll('*')) {
      if (getComputedStyle(el).textOverflow === 'ellipsis' && shown(el))
        check(el, [el.getBoundingClientRect()], el.parentElement, false);
    }

    /** The part of an element a person can see: cut by every clipping ancestor and the window. */
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      let { left, top, right, bottom } = r;
      left = Math.max(left, 0);
      top = Math.max(top, 0);
      right = Math.min(right, window.innerWidth);
      bottom = Math.min(bottom, window.innerHeight);
      for (let a = el.parentElement; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const b = a.getBoundingClientRect();
        left = Math.max(left, b.left);
        top = Math.max(top, b.top);
        right = Math.min(right, b.right);
        bottom = Math.min(bottom, b.bottom);
      }
      return { el, left, top, right, bottom };
    };
    const areas = controls.map(visible).filter((a) => a.right > a.left && a.bottom > a.top);
    for (const [i, a] of areas.entries()) {
      for (const b of areas.slice(i + 1)) {
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        if (
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
        )
          report(`overlaps ${describe(b.el)}`, a.el);
      }
    }

    for (const pane of [document.documentElement, document.getElementById('content')]) {
      if (!pane || pane.scrollWidth - pane.clientWidth <= 1) continue;
      const edge =
        pane === document.documentElement ? window.innerWidth : pane.getBoundingClientRect().right;
      /** What is inside a box that cuts or scrolls does not widen the pane. */
      const held = (el: Element) => {
        for (let a = el.parentElement; a && a !== pane; a = a.parentElement) {
          if (getComputedStyle(a).overflowX !== 'visible') return true;
        }
        return false;
      };
      const wide = [...pane.querySelectorAll('*')].find(
        (el) => shown(el) && el.getBoundingClientRect().right > edge + 1 && !held(el),
      );
      const name = pane === document.documentElement ? 'the page' : 'the content pane';
      report(`${name} scrolls sideways`, wide ?? pane);
    }

    return { faults: [...faults], used: [...used] };
  }, allowed);
}

/** Waits until the view has read its data: no loading line, and the text holds still. */
export async function settled(page: Page): Promise<void> {
  let before = '';
  for (let i = 0; i < 100; i++) {
    await page.waitForTimeout(150);
    const now = await page.evaluate(() => document.body.innerText);
    if (now === before && !/\bLoading\b|Reading the evidence|\breading\b/.test(now)) return;
    before = now;
  }
  throw new Error(`the page did not settle: ${before.slice(0, 500)}`);
}
