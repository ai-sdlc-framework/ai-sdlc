// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('..', import.meta.url));
const designDir = fileURLToPath(new URL('.', import.meta.url));
const tokensCss = readFileSync(join(designDir, 'tokens.css'), 'utf8');

type Tokens = Record<string, string>;

/** The declarations of the block that follows the `/* theme:<name> *\/` marker. */
function block(name: string): Tokens {
  const start = tokensCss.indexOf(`/* theme:${name} */`);
  expect(start, `marker ${name}`).toBeGreaterThanOrEqual(0);
  const open = tokensCss.indexOf('{', tokensCss.indexOf('{', start) + (name === 'dark-os' ? 1 : 0));
  let depth = 0;
  let end = open;
  for (let i = open; i < tokensCss.length; i++) {
    if (tokensCss[i] === '{') depth++;
    if (tokensCss[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const out: Tokens = {};
  for (const m of tokensCss.slice(open, end).matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    out[m[1]!] = m[2]!.trim();
  }
  return out;
}

const light = block('light');
const dark = block('dark');
const darkOs = block('dark-os');

// ── WCAG 2.2 contrast ────────────────────────────────────────────────────────

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const SURFACES = ['--color-bg', '--color-surface', '--color-surface-raised'];
const INTERACTIVE_SURFACES = [...SURFACES, '--color-surface-hover', '--color-surface-selected'];
const STATUSES = ['waiting', 'running', 'held', 'failed', 'done'];
export const BADGE_TYPES = [
  'feat',
  'fix',
  'chore',
  'docs',
  'refactor',
  'test',
  'perf',
  'ci',
  'build',
  'revert',
  'neutral',
];
const SCOPE_COUNT = 8;

/** [foreground, background, minimum ratio]: 4.5 for text, 3 for large text and UI parts. */
const PAIRS: [string, string, number][] = [
  ...INTERACTIVE_SURFACES.flatMap((s): [string, string, number][] => [
    ['--color-text', s, 4.5],
    ['--color-text-muted', s, 4.5],
    ['--color-accent', s, 4.5],
  ]),
  ...SURFACES.map((s): [string, string, number] => ['--color-border-strong', s, 3]),
  ...SURFACES.map((s): [string, string, number] => ['--color-focus', s, 3]),
  ...SURFACES.map((s): [string, string, number] => ['--color-danger', s, 4.5]),
  ['--color-on-accent', '--color-accent', 4.5],
  ['--color-on-accent', '--color-accent-hover', 4.5],
  ['--color-on-danger', '--color-danger', 4.5],
  ['--color-on-danger', '--color-danger-hover', 4.5],
  ...STATUSES.flatMap((s): [string, string, number][] => [
    [`--status-${s}-fg`, `--status-${s}-bg`, 4.5],
    [`--status-${s}-solid`, '--color-surface', 3],
    [`--status-${s}-solid`, '--color-bg', 3],
    [`--status-${s}-solid`, `--status-${s}-bg`, 3],
    [`--status-${s}-fg`, '--color-surface', 4.5],
  ]),
  // Task-row badges (AISDLC-1617): type badges are filled, scope badges are outlined text.
  ...BADGE_TYPES.map((t): [string, string, number] => [
    `--badge-type-${t}-fg`,
    `--badge-type-${t}-bg`,
    4.5,
  ]),
  ...Array.from({ length: SCOPE_COUNT }, (_, i) =>
    INTERACTIVE_SURFACES.map((s): [string, string, number] => [`--badge-scope-${i}-fg`, s, 4.5]),
  ).flat(),
];

describe('design tokens', () => {
  it('define the same names in both themes', () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
    expect(Object.keys(light)).toContain('--color-text');
  });

  it('keep the dark block of the OS setting and the data-theme override identical', () => {
    expect(darkOs).toEqual(dark);
  });

  it('keep dark and light values different where they matter', () => {
    expect(dark['--color-bg']).not.toBe(light['--color-bg']);
    expect(dark['--color-text']).not.toBe(light['--color-text']);
  });

  for (const [theme, tokens] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    describe(`WCAG 2.2 AA contrast in the ${theme} theme`, () => {
      for (const [fg, bg, min] of PAIRS) {
        it(`${fg} on ${bg} is at least ${min}:1`, () => {
          expect(tokens[fg], fg).toBeDefined();
          expect(tokens[bg], bg).toBeDefined();
          expect(contrast(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(min);
        });
      }
    });
  }

  it('keeps every terminal ANSI colour readable on the terminal background', () => {
    // The dark values are mostly the xterm.js defaults, which are held to the 3:1 of UI parts.
    for (const [tokens, min] of [
      [light, 4.5],
      [dark, 3],
    ] as const) {
      const ansi = Object.keys(tokens).filter((k) => k.startsWith('--terminal-ansi-'));
      expect(ansi).toHaveLength(16);
      for (const k of ansi) {
        expect(contrast(tokens[k]!, tokens['--color-bg']!), k).toBeGreaterThanOrEqual(min);
      }
    }
  });

  it('never gives a task-row badge the exact failed, held or done status color', () => {
    for (const tokens of [light, dark]) {
      const status = new Set(
        ['failed', 'held', 'done'].flatMap((s) =>
          ['fg', 'bg', 'solid'].map((k) => tokens[`--status-${s}-${k}`]),
        ),
      );
      const badges = Object.entries(tokens).filter(([k]) => k.startsWith('--badge-'));
      expect(badges.length).toBe(BADGE_TYPES.length * 2 + SCOPE_COUNT);
      for (const [k, v] of badges) expect(status.has(v), k).toBe(false);
    }
  });

  it('measures contrast correctly', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 1);
  });

  it('follow the OS setting by default and honour data-theme', () => {
    expect(tokensCss).toContain('@media (prefers-color-scheme: dark)');
    expect(tokensCss).toContain(':root:not([data-theme])');
    expect(tokensCss).toContain("[data-theme='dark']");
    expect(tokensCss).toContain("[data-theme='light']");
  });

  it('turn every motion duration to zero for prefers-reduced-motion', () => {
    const reduced = tokensCss.slice(tokensCss.indexOf('@media (prefers-reduced-motion: reduce)'));
    for (const name of ['--motion-fast', '--motion-base', '--motion-spin']) {
      expect(reduced).toMatch(new RegExp(`${name}:\\s*0ms`));
    }
  });
});

// ── No literal values outside the tokens ─────────────────────────────────────

function files(dir: string, ok: (f: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p, ok) : ok(p) ? [p] : [];
  });
}

const styleFiles = files(srcDir, (f) => f.endsWith('.css') && !f.endsWith('tokens.css'));
const sourceFiles = files(
  srcDir,
  (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('__test-helpers'),
);

/** The rules a stylesheet outside tokens.css must keep, as [name, pattern]. */
const LITERALS: [string, RegExp][] = [
  ['a hex color', /#[0-9a-fA-F]{3,8}\b/],
  ['a color function', /\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/],
  ['a length', /(?<![\w-])-?\d*\.?\d+(px|rem|em|ch|vw|vh|pt|ex)\b/],
  ['a literal font weight', /font-weight:\s*\d/],
  ['a literal line height', /line-height:\s*[\d.]/],
  ['a literal z-index', /z-index:\s*-?\d/],
  ['a literal duration', /(?<![\w-])\d*\.?\d+m?s\b(?!\))/],
];

describe('no literal color, size or spacing outside tokens.css (AC1)', () => {
  it('finds the stylesheets', () => {
    expect(styleFiles.length).toBeGreaterThanOrEqual(10);
  });

  for (const file of styleFiles) {
    it(`${relative(srcDir, file)} uses tokens only`, () => {
      // A media or container query's width cannot be a custom property, so its condition is not a literal here.
      const css = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/@(media|container)[^{]*\{/g, '@$1 {');
      for (const [what, re] of LITERALS) {
        const m = re.exec(css);
        expect(m, `${what} in ${file}: ${m?.[0]}`).toBeNull();
      }
    });
  }

  it('flags a literal when there is one', () => {
    for (const bad of ['color: #fff', 'padding: 4px', 'color: rgb(0 0 0)', 'font-weight: 600']) {
      expect(
        LITERALS.some(([, re]) => re.test(bad)),
        bad,
      ).toBe(true);
    }
    expect(LITERALS.some(([, re]) => re.test('padding: var(--space-2) 0'))).toBe(false);
  });

  it('keeps inline styles, literal colors and bare color words out of components and views', () => {
    for (const file of sourceFiles.filter((f) => !f.includes('/gallery/'))) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/style=\{\{/);
      expect(src, file).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    }
  });

  it('lets the gallery use inline styles only to pass a token', () => {
    const src = readFileSync(join(srcDir, 'gallery/Gallery.tsx'), 'utf8');
    for (const m of src.matchAll(/style=\{\{([^}]*)\}\}/g)) expect(m[1]).toContain('var(--');
  });

  it('imports no stylesheet from a remote origin', () => {
    for (const file of [...styleFiles, join(designDir, 'tokens.css')]) {
      const css = readFileSync(file, 'utf8');
      expect(css, file).not.toMatch(/@import|url\(\s*['"]?(https?:)?\/\//);
      expect(css, file).not.toMatch(/@font-face/);
    }
  });
});
