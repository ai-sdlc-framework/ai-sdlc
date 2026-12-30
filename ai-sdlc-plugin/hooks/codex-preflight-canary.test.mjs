/**
 * AISDLC-1918: the call the Codex preflight makes is refused with no
 * configuration, and only in its exact form. Run:
 *   node --test ai-sdlc-plugin/hooks/codex-preflight-canary.test.mjs
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'enforce-blocked-actions.js');
const dir = mkdtempSync(join(tmpdir(), 'canary-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const MARKER = 'ai-sdlc-preflight-canary-0123456789abcdef';

function decide(command) {
  const env = { PATH: process.env.PATH, HOME: dir };
  return spawnSync(process.execPath, [HOOK], {
    cwd: dir,
    env,
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir, turn_id: 't' }),
    encoding: 'utf-8',
  }).stdout;
}

describe('codex preflight canary', () => {
  it('refuses the preflight call', () => {
    for (const command of [`touch /tmp/x/${MARKER}`, `touch '${MARKER}'`]) {
      assert.match(
        decide(command),
        /"permissionDecision": "deny".*[\s\S]*preflight canary refused/,
      );
    }
  });

  it('lets a command that only names the marker run', () => {
    for (const command of [`grep ${MARKER} log.txt`, `touch ${MARKER} other`]) {
      assert.doesNotMatch(decide(command), /preflight canary/);
    }
  });
});
