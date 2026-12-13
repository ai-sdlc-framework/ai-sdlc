/**
 * RFC-0066 OQ-6 (DEC-0483, AISDLC-1558): the terminal UI is deleted once no
 * non-test code outside `pipeline-cli/src/tui/` imports from it. This guard
 * fails when one does. The backlog reader is the one named exception until
 * AISDLC-1557 moves it.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TUI = join(SRC, 'tui');
/** Remove when AISDLC-1557 lands. */
const ALLOWED_TARGETS = new Set([join(TUI, 'sources', 'backlog-walker')]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const SPEC_RE = /(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

describe('tui import boundary', () => {
  it('no non-test file outside src/tui imports from src/tui (except the backlog reader)', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      if (file.startsWith(TUI + sep)) continue;
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(SPEC_RE)) {
        const target = resolve(dirname(file), m[1]!).replace(/\.js$/, '');
        if (!target.startsWith(TUI + sep)) continue;
        if (ALLOWED_TARGETS.has(target)) continue;
        offenders.push(`${relative(SRC, file)} -> ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
