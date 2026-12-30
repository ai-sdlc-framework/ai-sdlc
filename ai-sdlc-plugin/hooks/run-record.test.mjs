/**
 * The two hooks write the run record (RFC-0072, AISDLC-1901).
 *
 * Run with: node --test ai-sdlc-plugin/hooks/run-record.test.mjs
 */

import './__test-helpers/isolate-run-record.mjs';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
const RUN = 'b'.repeat(32);
let root;
let runs;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'run-hooks-'));
  runs = join(root, 'runs');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function claim() {
  const dir = join(root, '.ai-sdlc', 'dispatch', 'inflight');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'AISDLC-1.dispatch.json'),
    JSON.stringify({ taskId: 'AISDLC-1', workerId: 'ex1', traceId: RUN }),
  );
}

function run(script, input, extra = {}) {
  const env = {
    ...process.env,
    CLAUDE_PROJECT_DIR: root,
    AI_SDLC_DISPATCH_BOARD_DIR: join(root, '.ai-sdlc', 'dispatch'),
    AI_SDLC_RUNS_DIR: runs,
    AI_SDLC_LOG_DIR: join(root, 'logs'),
    AI_SDLC_HIERARCHY_SESSION: 'ex1',
    ...extra,
  };
  delete env.CLAUDE_PLUGIN_ROOT;
  // Throws on a non-zero exit.
  execFileSync('node', [join(hooks, script)], {
    input: JSON.stringify({ cwd: root, ...input }),
    env,
    cwd: root,
    timeout: 20_000,
  });
}

const events = () =>
  existsSync(runs)
    ? readdirSync(runs).flatMap((n) =>
        readFileSync(join(runs, n), 'utf8').trim().split('\n').map(JSON.parse),
      )
    : [];

const sessionStart = { session_id: 's2', source: 'clear', transcript_path: '/t/s2.jsonl' };
const agentStart = { session_id: 's2', agent_id: 'a1', agent_type: 'ai-sdlc:developer' };

describe('hooks record the run', () => {
  it('append session and agent events for the inflight claim', () => {
    claim();
    run('session-start.js', sessionStart);
    run('subagent-start.js', agentStart);
    const [session, agent] = events();
    assert.equal(session.event, 'session');
    assert.equal(session.runId, RUN);
    assert.equal(session.sessionId, 's2');
    assert.equal(session.transcript, '/t/s2.jsonl');
    assert.equal(session.reason, 'clear');
    assert.equal(agent.event, 'agent');
    assert.equal(agent.runId, RUN);
    assert.equal(agent.agentId, 'a1');
    assert.equal(agent.agentType, 'ai-sdlc:developer');
  });

  it('write nothing without a claim', () => {
    run('session-start.js', sessionStart);
    run('subagent-start.js', agentStart);
    assert.deepEqual(events(), []);
  });

  it("write nothing for a session that does not hold another worker's claim", () => {
    claim();
    const other = { AI_SDLC_HIERARCHY_SESSION: 'planner', AI_SDLC_ACTIVE_TASK_ID: 'AISDLC-1' };
    run('session-start.js', sessionStart, other);
    run('subagent-start.js', agentStart, other);
    assert.deepEqual(events(), []);
  });

  it("record a session with no roster name against its worktree's unnamed claim", () => {
    const dir = join(root, '.ai-sdlc', 'dispatch', 'inflight');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'AISDLC-1.dispatch.json'),
      JSON.stringify({ taskId: 'AISDLC-1', traceId: RUN }),
    );
    const cwd = join(root, '.worktrees', 'aisdlc-1');
    run('session-start.js', { ...sessionStart, cwd }, { AI_SDLC_HIERARCHY_SESSION: '' });
    assert.deepEqual(
      events().map((e) => [e.event, e.runId]),
      [['session', RUN]],
    );
  });

  it('still succeed with a folder that cannot be written', () => {
    claim();
    writeFileSync(runs, 'not a folder');
    run('session-start.js', sessionStart);
    run('subagent-start.js', agentStart);
    assert.equal(readFileSync(runs, 'utf8'), 'not a folder');
  });
});
