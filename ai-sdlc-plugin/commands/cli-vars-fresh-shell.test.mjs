// AISDLC-1714: Claude Code keeps no shell variables between Bash calls, so every
// fenced block and inline command that uses one of these variables must set it itself
// (an assignment, a default expansion, or sourcing the cli-env.sh Step 1 writes).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const VARS = ['PIPELINE_CLI_BIN', 'PLUGIN_SCRIPTS_DIR', 'BOARD_DIR'];

const isSet = (text, v) =>
  new RegExp(`(^|[\\s;(])${v}=`, 'm').test(text) ||
  new RegExp(`\\$\\{${v}:-`).test(text) ||
  /\bcli-env\.sh\b/.test(text);

const uses = (text, v) => new RegExp(`\\$\\{?${v}\\b`).test(text);

/** Units: each fenced block (start line) and each inline code span outside fences. */
export function units(raw) {
  const out = [];
  const lines = raw.split('\n');
  let fence = null;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) {
      if (fence) {
        out.push({ line: fence.line, text: fence.buf.join('\n') });
        fence = null;
      } else fence = { line: i + 1, buf: [] };
      return;
    }
    if (fence) return fence.buf.push(line);
    for (const m of line.matchAll(/`([^`]+)`/g)) out.push({ line: i + 1, text: m[1] });
  });
  return out;
}

export function violations(file, raw) {
  const found = [];
  for (const u of units(raw)) {
    for (const v of VARS) {
      if (uses(u.text, v) && !isSet(u.text, v))
        found.push(`${file}:${u.line} uses ${v} without setting it`);
    }
  }
  return found;
}

describe('command prompts resolve CLI variables where they use them', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
  it('finds command files', () => assert.ok(files.length > 10));
  it('no block or inline command relies on an earlier shell', () => {
    const all = files.flatMap((f) => violations(f, readFileSync(join(dir, f), 'utf8')));
    assert.deepEqual(all, []);
  });
  it('detects an unset variable and names file and line', () => {
    assert.deepEqual(violations('x.md', 'a\n```bash\nnode "$PIPELINE_CLI_BIN/x.mjs"\n```\n'), [
      'x.md:2 uses PIPELINE_CLI_BIN without setting it',
    ]);
    assert.deepEqual(
      violations('x.md', 'run `PIPELINE_CLI_BIN=a; node "$PIPELINE_CLI_BIN/x"`'),
      [],
    );
  });
});
