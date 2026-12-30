import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  appendRunEvent,
  findTranscript,
  foldRuns,
  lastRunId,
  readRunEvents,
  resolveRunsDir,
  runFileForTs,
} from './record.js';

const hook = createRequire(import.meta.url)('../../../ai-sdlc-plugin/hooks/lib/run-record.js') as {
  resolveRunsDir(env: NodeJS.ProcessEnv, home: string): string;
  recordSessionStart(input: unknown, env: NodeJS.ProcessEnv): void;
  recordAgentStart(input: unknown, env: NodeJS.ProcessEnv): void;
};

const RUN = 'a'.repeat(32);
let root: string;
let dir: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'runs-'));
  dir = path.join(root, 'runs');
  vi.stubEnv('AI_SDLC_RUNS_DIR', dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const mode = (p: string): number => statSync(p).mode & 0o777;
const opened = (runId: string, taskId = 'AISDLC-1') =>
  ({ event: 'opened', runId, taskId, project: 'p' }) as const;

describe('run record writer', () => {
  it('names the folder by the environment, else under the home folder', () => {
    for (const env of [{}, { AI_SDLC_RUNS_DIR: dir }, { AI_SDLC_RUNS_DIR: '  ' }]) {
      expect(hook.resolveRunsDir(env, root)).toBe(resolveRunsDir(env, root));
    }
    expect(resolveRunsDir({}, root)).toBe(path.join(root, '.ai-sdlc', 'runs'));
    expect(runFileForTs('2026-01-31T23:59:59.000Z')).toBe('runs-2026-01.jsonl');
  });

  it('keeps the folder 0700 and the file 0600, also when the folder was open', () => {
    mkdirSync(dir);
    chmodSync(dir, 0o755);
    appendRunEvent(opened(RUN));
    expect(mode(dir)).toBe(0o700);
    expect(mode(path.join(dir, readdirSync(dir)[0]!))).toBe(0o600);
  });

  it('writes the same lines and modes from the hooks', () => {
    const board = path.join(root, '.ai-sdlc', 'dispatch', 'inflight');
    mkdirSync(board, { recursive: true });
    writeFileSync(
      path.join(board, 'AISDLC-1.dispatch.json'),
      JSON.stringify({ taskId: 'AISDLC-1', workerId: 'ex1', traceId: RUN }),
    );
    const env = { AI_SDLC_RUNS_DIR: dir, AI_SDLC_HIERARCHY_SESSION: 'ex1' };
    hook.recordSessionStart(
      { session_id: 's1', source: 'clear', transcript_path: '/t/s1.jsonl', cwd: root },
      env,
    );
    hook.recordAgentStart(
      { session_id: 's1', agent_id: 'a1', agent_type: 'ai-sdlc:developer', cwd: root },
      env,
    );
    const run = foldRuns(readRunEvents(dir)).get(RUN)!;
    expect(run.sessions[0]).toMatchObject({
      v: 1,
      sessionId: 's1',
      harness: 'claude-code',
      transcript: '/t/s1.jsonl',
      reason: 'clear',
    });
    expect(run.agents[0]).toMatchObject({
      sessionId: 's1',
      agentId: 'a1',
      agentType: 'ai-sdlc:developer',
    });
    expect(readdirSync(dir)).toEqual([runFileForTs(new Date().toISOString())]);
    expect(mode(dir)).toBe(0o700);
    expect(mode(path.join(dir, readdirSync(dir)[0]!))).toBe(0o600);
  });

  it('folds one run across two month files, and the first closed counts', () => {
    appendRunEvent(opened(RUN), { now: new Date('2026-01-31T23:00:00.000Z') });
    appendRunEvent(
      { event: 'closed', runId: RUN, outcome: 'success', reason: 'verdict' },
      { now: new Date('2026-02-01T01:00:00.000Z') },
    );
    appendRunEvent(
      { event: 'closed', runId: RUN, outcome: 'released', reason: 'released' },
      { now: new Date('2026-02-01T02:00:00.000Z') },
    );
    writeFileSync(path.join(dir, 'runs-2026-03.jsonl'), '{"torn\n');
    expect(readdirSync(dir)).toHaveLength(3);
    const runs = foldRuns(readRunEvents(dir));
    expect(runs.size).toBe(1);
    expect(runs.get(RUN)).toMatchObject({ taskId: 'AISDLC-1', closed: { outcome: 'success' } });
  });

  it('finds the newest run of a task of the same project', () => {
    appendRunEvent(opened('1'.repeat(32)));
    appendRunEvent(opened('2'.repeat(32)));
    appendRunEvent(opened('3'.repeat(32), 'AISDLC-2'));
    expect(lastRunId('AISDLC-1', 'p')).toBe('2'.repeat(32));
    expect(lastRunId('AISDLC-1', 'other')).toBeUndefined();
    expect(readRunEvents(path.join(root, 'none'))).toEqual([]);
  });

  it('finds a session transcript in any project folder', () => {
    const project = path.join(root, '.claude', 'projects', '-x');
    mkdirSync(project, { recursive: true });
    writeFileSync(path.join(project, 'abc-1.jsonl'), '');
    expect(findTranscript('abc-1', {}, root)).toBe(path.join(project, 'abc-1.jsonl'));
    expect(findTranscript('abc-2', {}, root)).toBeUndefined();
    expect(findTranscript('../x', {}, root)).toBeUndefined();
    expect(findTranscript('abc-1', { CLAUDE_CONFIG_DIR: path.join(root, 'no') })).toBeUndefined();
  });

  it('logs a failed write and does not throw', () => {
    writeFileSync(dir, 'a file where the folder should be');
    const logs = path.join(root, 'logs');
    vi.stubEnv('AI_SDLC_LOG_DIR', logs);
    expect(() => appendRunEvent(opened(RUN))).not.toThrow();
    const inflight = path.join(root, '.ai-sdlc', 'dispatch', 'inflight');
    mkdirSync(inflight, { recursive: true });
    writeFileSync(
      path.join(inflight, 'AISDLC-1.dispatch.json'),
      JSON.stringify({ taskId: 'AISDLC-1', workerId: 'ex1', traceId: RUN }),
    );
    const hookLogs = path.join(root, 'hook-logs');
    const env = {
      AI_SDLC_RUNS_DIR: dir,
      AI_SDLC_LOG_DIR: hookLogs,
      AI_SDLC_HIERARCHY_SESSION: 'ex1',
    };
    expect(() => hook.recordAgentStart({ agent_id: 'a', cwd: root }, env)).not.toThrow();
    const read = (folder: string): Array<Record<string, unknown>> =>
      readdirSync(folder)
        .flatMap((n) => readFileSync(path.join(folder, n), 'utf8').trim().split('\n'))
        .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(read(logs)).toMatchObject([{ msg: 'run record write failed' }]);
    expect(read(hookLogs)).toMatchObject([
      { level: 'warn', msg: 'run record write failed', attrs: { event: 'agent' } },
    ]);
  });
});
