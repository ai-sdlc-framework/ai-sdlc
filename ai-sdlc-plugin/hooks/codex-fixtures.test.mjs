/**
 * AISDLC-1914: the recorded Codex CLI hook input.
 *
 * Captured from codex-cli 0.177.3 with paths and ids replaced. Run:
 *   node --test ai-sdlc-plugin/hooks/codex-fixtures.test.mjs
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'lib', 'fixtures', 'codex');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.json'));
const read = (file) => readFileSync(join(DIR, file), 'utf-8');
const parse = (file) => JSON.parse(read(file));

const HOME_PATH = /\/Users\/|\/home\/|\/root\/|\/private\/|\/var\/folders\/|[A-Za-z]:\\\\Users/;

describe('codex hook input fixtures', () => {
  it('holds a shell call, a patch and an MCP call', () => {
    assert.deepEqual(FILES.sort(), [
      'pre-tool-use-apply-patch.json',
      'pre-tool-use-mcp.json',
      'pre-tool-use-shell.json',
    ]);
  });

  for (const file of FILES) {
    it(`${file} parses and names no user or home path`, () => {
      const input = parse(file);
      assert.equal(input.hook_event_name, 'PreToolUse');
      assert.equal(typeof input.tool_name, 'string');
      const text = read(file);
      assert.doesNotMatch(text, HOME_PATH);
      const { username } = userInfo();
      assert.ok(!new RegExp(`\\b${username}\\b`, 'i').test(text), 'fixture names the user');
    });
  }

  it('records the tool names and input a guard receives', () => {
    const shell = parse('pre-tool-use-shell.json');
    assert.equal(shell.tool_name, 'Bash');
    assert.equal(typeof shell.tool_input.command, 'string');

    const patch = parse('pre-tool-use-apply-patch.json');
    assert.equal(patch.tool_name, 'apply_patch');
    for (const marker of ['Add File:', 'Update File:', 'Move to:', 'Delete File:']) {
      assert.ok(patch.tool_input.command.includes(`*** ${marker}`), marker);
    }

    const mcp = parse('pre-tool-use-mcp.json');
    assert.match(mcp.tool_name, /^mcp__[a-z]+__\w+$/);
    assert.equal(typeof mcp.tool_input.text, 'string');
  });
});
