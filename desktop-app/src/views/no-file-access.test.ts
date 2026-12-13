import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = import.meta.dirname;
const sources = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'));

/** AISDLC-1563: a view gets its data through contract calls, never from a file. */
describe('the views read no file', () => {
  it('finds the view sources', () => {
    expect(sources).toContain('DecisionsView.tsx');
  });
  it.each(sources)('%s imports no Node file-system module and no Tauri file command', (file) => {
    const src = readFileSync(join(dir, file), 'utf8');
    const imports = [...src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
      (m) => m[1]!,
    );
    for (const spec of imports) {
      expect(spec).not.toMatch(/^(node:)?(fs|fs\/promises|path|child_process|os)$/);
      expect(spec).not.toMatch(/^@tauri-apps\/(plugin-fs|api\/fs)/);
      expect(spec).not.toMatch(/^@tauri-apps\/api\/(core|tauri)$/);
    }
    expect(src).not.toMatch(/\binvoke\s*\(/);
    expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
});
