/**
 * The hook suites never write to the operator's run record (AISDLC-1901).
 *
 * Run with: node --test ai-sdlc-plugin/hooks/hook-suites-isolation.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const hooks = dirname(fileURLToPath(import.meta.url));
const STARTS_A_HOOK = /(session-start|subagent-start)\.js'/;

describe('hook suites stay out of the run record', () => {
  it('every suite that starts a hook imports the isolation setup', () => {
    const missing = readdirSync(hooks)
      .filter((name) => name.endsWith('.test.mjs'))
      .filter((name) => {
        const source = readFileSync(join(hooks, name), 'utf8');
        return STARTS_A_HOOK.test(source) && !source.includes('isolate-run-record.mjs');
      });
    assert.deepEqual(missing, []);
  });

  it('with a held claim in the environment, a direct run writes nothing under HOME', () => {
    const home = mkdtempSync(join(tmpdir(), 'hook-suite-home-'));
    try {
      const board = join(home, 'board');
      mkdirSync(join(board, 'inflight'), { recursive: true });
      writeFileSync(
        join(board, 'inflight', 'AISDLC-1.dispatch.json'),
        JSON.stringify({ taskId: 'AISDLC-1', workerId: 'ex1', traceId: 'c'.repeat(32) }),
      );
      const env = {
        ...process.env,
        HOME: home,
        AI_SDLC_DISPATCH_BOARD_DIR: board,
        AI_SDLC_HIERARCHY_SESSION: 'ex1',
        AI_SDLC_ACTIVE_TASK_ID: 'AISDLC-1',
      };
      // A nested `node --test` would report through this run.
      delete env.NODE_TEST_CONTEXT;
      delete env.AI_SDLC_RUNS_DIR;
      const suites = ['subagent-start', 'session-start', 'session-start-clear'];
      const result = spawnSync(
        process.execPath,
        ['--test', ...suites.map((s) => join(hooks, `${s}.test.mjs`))],
        { env, encoding: 'utf8', timeout: 240_000 },
      );
      assert.equal(result.status, 0, result.stdout.slice(-4000));
      assert.equal(existsSync(join(home, '.ai-sdlc', 'runs')), false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
