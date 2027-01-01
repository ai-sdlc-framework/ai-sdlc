/**
 * The reads behind the control service's run calls (AISDLC-1905), against a record, transcripts and
 * logs in a temporary folder.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { gitEnv, repoIdFor } from '@ai-sdlc/reference/log';

import {
  MAX_CALL_CHARS,
  MAX_ENTRY_CHARS,
  MAX_LOG_MSG_CHARS,
  readRunDetail,
  readRunList,
  readRunTranscript,
  type RunsTarget,
} from './read.js';
import { appendRunEvent, type NewRunEvent } from './record.js';

const RUN = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
/** Built at run time so that no secret-shaped literal is committed. */
const SECRET = `ghp_${'5'.repeat(36)}`;

let base: string;
let target: RunsTarget;

const at = (second: number): Date => new Date(Date.UTC(2026, 11, 30, 10, 0, second));

function entry(type: 'user' | 'assistant', second: number, content: unknown): string {
  return JSON.stringify({ type, timestamp: at(second).toISOString(), message: { content } });
}

beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), 'runs-read-'));
  const root = path.join(base, 'repo');
  mkdirSync(root);
  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', root, ...args], {
      stdio: 'ignore',
      env: {
        ...gitEnv(process.env),
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.com',
      },
    });
  };
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '--no-verify', '-m', 'init');

  const env = {
    AI_SDLC_RUNS_DIR: path.join(base, 'runs'),
    CLAUDE_CONFIG_DIR: path.join(base, 'claude'),
    AI_SDLC_LOG_DIR: path.join(base, 'logs'),
    ARTIFACTS_DIR: path.join(base, 'artifacts'),
  };
  target = { projectRoot: root, env };

  const projects = path.join(base, 'claude', 'projects', 'proj');
  mkdirSync(projects, { recursive: true });
  const transcript = path.join(projects, 'session-1.jsonl');
  writeFileSync(
    transcript,
    [
      entry('assistant', 2, [{ type: 'text', text: `key ${SECRET} ${'w '.repeat(50_000)}` }]),
      entry('assistant', 3, [
        { type: 'tool_use', id: 'small', name: 'Bash', input: { command: 'ls' } },
      ]),
      entry('user', 4, [{ type: 'tool_result', tool_use_id: 'small', content: 'ok\u009b' }]),
      entry('assistant', 5, [
        { type: 'tool_use', id: 'big', name: 'Bash', input: { command: 'y '.repeat(200_000) } },
      ]),
      entry('user', 6, [
        { type: 'tool_result', tool_use_id: 'big', content: 'z '.repeat(200_000) },
      ]),
      entry('assistant', 7, [
        { type: 'tool_use', id: 'open', name: 'Bash', input: { command: 'sleep' } },
      ]),
    ].join('\n') + '\n',
  );

  const record = (second: number, event: NewRunEvent): void =>
    appendRunEvent(event, { env, now: at(second) });
  const project = repoIdFor(root)!;
  record(0, { event: 'opened', runId: RUN, taskId: 'AISDLC-1', project });
  record(1, {
    event: 'session',
    runId: RUN,
    sessionId: 'session-1',
    harness: 'claude-code',
    transcript,
    reason: 'claim',
  });
  record(1, { event: 'agent', runId: RUN, agentId: 'dev1' });
  record(1, { event: 'opened', runId: OTHER, taskId: 'AISDLC-2', project: 'elsewhere#0' });

  mkdirSync(env.AI_SDLC_LOG_DIR, { recursive: true });
  writeFileSync(
    path.join(env.AI_SDLC_LOG_DIR, 'pipeline-cli-2026-12-30.jsonl'),
    [20, 10]
      .map((second) =>
        JSON.stringify({
          ts: at(second).toISOString(),
          level: 'info',
          component: 'pipeline-cli',
          msg: `at ${second} ${SECRET} ${'m '.repeat(5000)}`,
          traceId: RUN,
          project,
        }),
      )
      .join('\n') + '\n',
  );
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('readRunList', () => {
  it('lists only the runs of the project, in pages', () => {
    const all = readRunList(target);
    expect(all).toMatchObject({ ok: true, total: 1, cursor: null });
    expect(all.ok && all.items[0]?.runId).toBe(RUN);
    expect(readRunList(target, { cursor: '1', limit: 0 })).toMatchObject({ items: [] });
    expect(readRunList(target, { task: 'aisdlc-1', since: '2026-12-01' })).toMatchObject({
      total: 1,
    });
    expect(readRunList(target, { since: 'soon' })).toEqual({ ok: false, reason: 'bad-since' });
  });

  it('serves nothing where the project has no repository identity', () => {
    expect(readRunList({ ...target, projectRoot: base })).toMatchObject({ total: 0 });
    expect(readRunDetail({ ...target, projectRoot: base }, { runId: RUN })).toEqual({
      ok: false,
      reason: 'not-in-record',
    });
  });
});

describe('readRunDetail', () => {
  it('returns the run and its log records in time order, redacted and cut', () => {
    const first = readRunDetail(target, { runId: RUN, logLimit: 1 });
    if (!first.ok) throw new Error(first.reason);
    expect(first.run.agentList).toEqual([{ agentId: 'dev1', agentType: 'agent' }]);
    expect(first.logs).toMatchObject({ total: 2, cursor: '1' });
    expect(first.logs.items[0]!.msg.startsWith('at 10 ')).toBe(true);
    expect(first.logs.items[0]!.msg.length).toBeLessThan(MAX_LOG_MSG_CHARS + 20);
    expect(JSON.stringify(first)).not.toContain(SECRET);
    const rest = readRunDetail(target, { runId: RUN, logCursor: '1' });
    expect(rest.ok && rest.logs.items[0]!.msg.startsWith('at 20 ')).toBe(true);
  });

  it.each([
    [OTHER, 'not-in-record'],
    ['c'.repeat(32), 'not-in-record'],
    ['../x', 'not-a-run-id'],
  ])('refuses %s', (runId, reason) => {
    expect(readRunDetail(target, { runId })).toEqual({ ok: false, reason });
    expect(readRunTranscript(target, { runId })).toEqual({ ok: false, reason });
  });
});

describe('readRunTranscript', () => {
  it('returns a redacted page with long entries cut', () => {
    const page = readRunTranscript(target, { runId: RUN, agentId: 'main' });
    if (!page.ok || !('entries' in page)) throw new Error('expected a page');
    expect(page.state).toBe('ok');
    expect(page.entries[0]!.text.length).toBeLessThan(MAX_ENTRY_CHARS + 20);
    expect(page.entries[0]!.text.endsWith('(cut)')).toBe(true);
    expect(JSON.stringify(page)).not.toContain(SECRET);
    const again = readRunTranscript(target, { runId: RUN, page: 'session-1:999999999' });
    expect(again.ok && 'entries' in again && again.entries).toEqual([]);
  });

  it('opens a call, with a large input and output cut', () => {
    const open = (id: string) => {
      const res = readRunTranscript(target, { runId: RUN, entry: id });
      if (!res.ok || !('call' in res)) throw new Error('expected a call');
      return res.call;
    };
    expect(open('small')).toMatchObject({ input: { command: 'ls' }, output: 'ok ' });
    expect(typeof open('big').input).toBe('string');
    expect(open('big').output!.length).toBeLessThan(MAX_CALL_CHARS + 20);
    expect(open('open').output).toBeUndefined();
    expect(readRunTranscript(target, { runId: RUN, entry: 'none' })).toEqual({
      ok: false,
      reason: 'no-such-call',
    });
  });
});
