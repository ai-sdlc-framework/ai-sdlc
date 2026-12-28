// @vitest-environment node
// The window never scrolls as a whole (AISDLC-1813). An absolute child, such as a
// `.visually-hidden` label, escapes a scroll container that is not positioned and makes the
// document taller than the window. jsdom has no layout, so the rule is checked in the styles.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./components/Shell.module.css', import.meta.url), 'utf8');

/** Every rule of the shell's styles as selector and body. */
const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
  (m) => ({ selector: m[1]!.trim(), body: m[2]! }),
);

const scrollers = rules.filter((r) =>
  /(^|;)\s*overflow(-[xy])?\s*:[^;]*(auto|scroll)/.test(r.body),
);

describe('the scroll containers of the shell', () => {
  it('are found', () => {
    expect(scrollers.map((r) => r.selector)).toEqual(['.sidebar', '.content']);
  });

  it.each(scrollers)('$selector is positioned', ({ body }) => {
    expect(body).toMatch(/(^|;)\s*position\s*:\s*(relative|absolute|fixed|sticky)\s*(;|$)/);
  });
});
