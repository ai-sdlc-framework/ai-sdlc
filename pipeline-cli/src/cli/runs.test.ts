/**
 * `cli-runs list | show | transcript` (RFC-0072, AISDLC-1903), against a record and transcripts in
 * a temporary folder.
 */

import { mkdirSync, mkdtempSync, readSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appendRunEvent, type NewRunEvent } from '../runs/record.js';
import { openToolCall, readTranscriptPage, resolveSources } from '../runs/transcript.js';
import { allRuns, NOT_RECORDED, runWindow } from '../runs/view.js';
import { runRuns } from './runs.js';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readSync: vi.fn(actual.readSync) };
});

const RUN_A = 'a'.repeat(32);
const RUN_B = 'b'.repeat(32);
const RUN_C = 'c'.repeat(32);
/** Built at run time so that no secret-shaped literal is committed. */
const secret = (n: number): string => `ghp_${String(n).repeat(36)}`;

let root: string;
let env: NodeJS.ProcessEnv;
let projects: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'cli-runs-'));
  projects = path.join(root, 'claude', 'projects', 'proj');
  mkdirSync(projects, { recursive: true });
  env = {
    AI_SDLC_RUNS_DIR: path.join(root, 'runs'),
    AI_SDLC_USAGE_DIR: path.join(root, 'usage'),
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const at = (minute: number, second = 0): Date =>
  new Date(Date.UTC(2026, 11, 30, 10, minute, second));

function record(minute: number, event: NewRunEvent): void {
  appendRunEvent(event, { env, now: at(minute) });
}

function open(runId: string, minute: number, taskId = 'AISDLC-1'): void {
  record(minute, { event: 'opened', runId, taskId });
}

function session(runId: string, minute: number, sessionId: string, transcript?: string): void {
  record(minute, {
    event: 'session',
    runId,
    sessionId,
    harness: 'claude-code',
    reason: 'claim',
    ...(transcript ? { transcript } : {}),
  });
}

function close(runId: string, minute: number, outcome = 'success'): void {
  record(minute, { event: 'closed', runId, outcome, reason: 'verdict' });
}

function line(type: 'user' | 'assistant', ts: Date, content: unknown): string {
  return JSON.stringify({ type, timestamp: ts.toISOString(), message: { content } });
}

const reply = (ts: Date, text: string): string => line('assistant', ts, [{ type: 'text', text }]);
const call = (ts: Date, id: string, name: string, input: unknown): string =>
  line('assistant', ts, [{ type: 'tool_use', id, name, input }]);
const result = (ts: Date, id: string, content: unknown): string =>
  line('user', ts, [{ type: 'tool_result', tool_use_id: id, content }]);

function write(file: string, lines: string[]): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runRuns(argv, {
    env,
    cwd: root,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => at(59),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const runOf = (runId: string) => allRuns(env.AI_SDLC_RUNS_DIR).find((r) => r.runId === runId)!;
const windowOf = (runId: string) => runWindow(runOf(runId), allRuns(env.AI_SDLC_RUNS_DIR));

/** Every entry of a run, following the pages. */
function readAll(runId: string, pageBytes?: number, agent?: string) {
  const texts: string[] = [];
  let page: string | undefined;
  let pages = 0;
  do {
    const got = readTranscriptPage(runOf(runId), {
      env,
      window: windowOf(runId),
      ...(pageBytes ? { pageBytes } : {}),
      ...(page ? { page } : {}),
      ...(agent ? { agent } : {}),
    });
    texts.push(...got.entries.map((e) => e.text));
    page = got.next;
    pages++;
  } while (page && pages < 1000);
  return { texts, pages };
}

describe('cli-runs list and show', () => {
  it('AC1: shows every attempt of a task in order with its ends, outcome, sessions and agents', async () => {
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1');
    record(2, { event: 'agent', runId: RUN_A, sessionId: 'sess-1', agentId: 'ag1' });
    record(2, { event: 'agent', runId: RUN_A, sessionId: 'sess-1', agentId: 'ag2' });
    close(RUN_A, 3, 'iterate-needed');
    open(RUN_B, 4);
    session(RUN_B, 4, 'sess-2');
    open(RUN_C, 5, 'AISDLC-2');

    const got = await cli('list', '--task', 'aisdlc-1', '--json');
    expect(got.code).toBe(0);
    const { runs } = JSON.parse(got.out);
    expect(runs).toMatchObject([
      {
        runId: RUN_A,
        attempt: 1,
        start: at(1).toISOString(),
        end: at(3).toISOString(),
        outcome: 'iterate-needed',
        sessions: ['sess-1'],
        agents: 2,
      },
      { runId: RUN_B, attempt: 2, outcome: NOT_RECORDED, sessions: ['sess-2'], agents: 0 },
    ]);
    expect(runs).toHaveLength(2);
    expect((await cli('list', '--task', 'AISDLC-1')).out).toContain('attempt 2');

    const shown = await cli('show', RUN_A);
    expect(shown.out).toContain('attempt 1');
    expect(shown.out).toContain('ag2');
  });

  it('shows a run as running only while its claim is inflight', async () => {
    open(RUN_A, 1);
    const inflight = path.join(root, '.ai-sdlc', 'dispatch', 'inflight');
    write(path.join(inflight, 'AISDLC-1.dispatch.json'), [JSON.stringify({ traceId: RUN_A })]);
    expect((await cli('list')).out).toContain('running');
    rmSync(inflight, { recursive: true });
    expect((await cli('list')).out).toContain(NOT_RECORDED);
  });

  it('AC2: hides CANARY- runs unless asked and prints the first recorded date', async () => {
    open(RUN_C, 1, 'CANARY-7');
    open(RUN_A, 2);
    const got = await cli('list');
    expect(got.out).toContain(`runs recorded since ${at(2).toISOString()}`);
    expect(got.out).not.toContain('CANARY');
    expect((await cli('list', '--canary')).out).toContain('CANARY-7');
    expect((await cli('list', '--task', 'CANARY-7')).out).toContain('CANARY-7');
  });

  it('AC8: keeps a run whose transcript is gone and tells the three cases apart', async () => {
    const file = write(path.join(projects, 'sess-1.jsonl'), [reply(at(2), 'hi')]);
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    close(RUN_A, 3);
    open(RUN_B, 4);
    close(RUN_B, 5);
    open(RUN_C, 6);
    record(6, {
      event: 'session',
      runId: RUN_C,
      sessionId: 'x',
      harness: 'codex',
      reason: 'claim',
    });
    expect((await cli('show', RUN_A)).out).toContain('transcript on disk');
    rmSync(file);
    const list = (await cli('list')).out;
    expect(list).toContain(RUN_A);
    expect(list).toContain('transcript deleted');
    expect(list).toContain('no session recorded');
    expect(list).toContain('no transcript for this harness');
    expect((await cli('transcript', RUN_A)).out).toContain('transcript deleted');
  });

  it('refuses bad command lines and unknown runs', async () => {
    for (const argv of [
      [],
      ['nope'],
      ['list', '--task'],
      ['list', '--since', 'soon'],
      ['list', '--entry', 'x'],
      ['show'],
      ['show', RUN_A, RUN_B],
    ]) {
      expect((await cli(...argv)).code, argv.join(' ')).toBe(1);
    }
    expect((await cli('show', RUN_A)).err).toContain('no run');
  });
});

describe('cli-runs transcript', () => {
  it('AC3: pages return every entry once and no read is larger than the page', async () => {
    const main: string[] = [];
    const agent: string[] = [];
    const want: string[] = [];
    for (let i = 0; i < 60; i++) {
      main.push(reply(at(2, i), `main-${i} ${'x'.repeat(300)}`));
      main.push(JSON.stringify({ type: 'attachment', note: 'y'.repeat(100) }));
      agent.push(reply(new Date(at(2, i).getTime() + 500), `agent-${i}`));
      want.push(`main-${i} ${'x'.repeat(300)}`, `agent-${i}`);
    }
    main.push(reply(at(2, 59), 'z'.repeat(5000)));
    const file = write(path.join(projects, 'sess-1.jsonl'), main);
    write(path.join(projects, 'sess-1', 'subagents', 'agent-ag1.jsonl'), agent);
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    record(1, { event: 'agent', runId: RUN_A, sessionId: 'sess-1', agentId: 'ag1' });
    close(RUN_A, 4);

    vi.mocked(readSync).mockClear();
    const paged = readAll(RUN_A, 1024);
    expect(paged.pages).toBeGreaterThan(10);
    expect(paged.texts.filter((t) => !t.startsWith('z'))).toEqual(want);
    expect(paged.texts.filter((t) => t.startsWith('z'))).toHaveLength(1);
    const sizes = vi.mocked(readSync).mock.calls.map((c) => Number((c as unknown[])[3]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1024);

    expect(readAll(RUN_A, 1024, 'ag1').texts).toHaveLength(60);
    expect(readAll(RUN_A, undefined, 'main').texts).toHaveLength(61);
    expect((await cli('transcript', RUN_A, '--agent', 'nope')).out).toContain('no such agent');
  });

  it('AC3: the printed next-page command keeps the agent filter', async () => {
    const long = (who: string): string[] =>
      Array.from({ length: 3 }, (_, i) => reply(at(2, i), `${who}-${i} ${'x'.repeat(200 * 1024)}`));
    const file = write(path.join(projects, 'sess-1.jsonl'), long('main'));
    write(path.join(projects, 'sess-1', 'subagents', 'agent-ag1.jsonl'), long('agent'));
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    record(1, { event: 'agent', runId: RUN_A, sessionId: 'sess-1', agentId: 'ag1' });
    close(RUN_A, 4);

    for (const [filter, who] of [
      ['ag1', 'agent'],
      ['main', 'main'],
    ] as const) {
      const seen: string[] = [];
      let argv: string[] | undefined = ['transcript', RUN_A, '--agent', filter];
      for (let pages = 0; argv && pages < 10; pages++) {
        const { out } = await cli(...argv);
        seen.push(...(out.match(/\b(main|agent)-\d/g) ?? []));
        argv = /^# more: cli-runs (.+)$/m.exec(out)?.[1]!.split(' ');
      }
      expect(seen).toEqual([`${who}-0`, `${who}-1`, `${who}-2`]);
    }
  });

  it('AC4: two runs in one session each show only their own entries', async () => {
    const file = write(path.join(projects, 'sess-1.jsonl'), [
      reply(at(0), 'before both'),
      reply(at(2), 'first run'),
      reply(at(6), 'second run'),
      reply(at(9), 'after both'),
    ]);
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    open(RUN_B, 5, 'AISDLC-2');
    session(RUN_B, 5, 'sess-1', file);
    close(RUN_B, 7);
    // RUN_A has no `closed`: it ends where the next run of its session begins.
    expect(readAll(RUN_A).texts).toEqual(['first run']);
    expect(readAll(RUN_B).texts).toEqual(['second run']);
  });

  it('AC5: refuses a path outside the folder, a link that leaves it and a path as run id', async () => {
    const outside = write(path.join(root, 'elsewhere', 'sess-1.jsonl'), [reply(at(2), 'private')]);
    const link = path.join(projects, 'sess-2.jsonl');
    symlinkSync(outside, link);
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', outside);
    close(RUN_A, 3);
    open(RUN_B, 1);
    session(RUN_B, 1, 'sess-2', link);
    close(RUN_B, 3);
    open(RUN_C, 1);
    session(RUN_C, 1, 'sess-3', path.join(root, 'elsewhere', 'gone.jsonl'));
    for (const id of [RUN_A, RUN_B, RUN_C]) {
      expect(resolveSources(runOf(id), { env }).state).toBe('refused');
      const got = await cli('transcript', id);
      expect(got.code).toBe(1);
      expect(got.out).not.toContain('private');
      expect(got.out).toContain('refused');
    }
    for (const bad of [outside, '../../etc/passwd', `${RUN_A}/..`]) {
      const got = await cli('transcript', bad);
      expect(got.code).toBe(1);
      expect(got.err).toContain('not a path');
    }
  });

  it('AC5: refuses a linked subagent file and takes only the name of a saved output', async () => {
    const file = write(path.join(projects, 'sess-1.jsonl'), [
      call(at(2), 't1', 'Bash', { command: 'ls' }),
      result(at(2), 't1', '<persisted-output>\nFull output saved to: /x/tool-results/r.txt\n'),
    ]);
    const outside = write(path.join(root, 'elsewhere', 'o.jsonl'), [reply(at(2), 'private')]);
    mkdirSync(path.join(projects, 'sess-1', 'subagents'), { recursive: true });
    mkdirSync(path.join(projects, 'sess-1', 'tool-results'), { recursive: true });
    symlinkSync(outside, path.join(projects, 'sess-1', 'subagents', 'agent-ag1.jsonl'));
    symlinkSync(outside, path.join(projects, 'sess-1', 'tool-results', 'r.txt'));
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    record(1, { event: 'agent', runId: RUN_A, sessionId: 'sess-1', agentId: 'ag1' });
    record(1, { event: 'agent', runId: RUN_A, sessionId: 'sess-1', agentId: '../../x' });
    close(RUN_A, 3);
    expect(readAll(RUN_A).texts).toEqual(['Bash ls']);
    const got = await cli('transcript', RUN_A, '--entry', 't1');
    expect(got.out).not.toContain('private');
    expect(got.out).toContain('full output refused');
  });

  it('AC6: redacts prompt, reply, tool input, tool output and tool-results, also at a cut', async () => {
    const saved = path.join(projects, 'sess-1', 'tool-results', 'big.txt');
    write(saved, [`token is ${secret(5)}`, 'k'.repeat(100)]);
    const file = write(path.join(projects, 'sess-1.jsonl'), [
      line('user', at(2), `use ${secret(1)}`),
      reply(at(2), `using ${secret(2)}`),
      // The one-line view is cut at 200 characters, inside this secret.
      call(at(2), 't1', 'Bash', { command: `${'a '.repeat(90)}${secret(3)}`, apiKey: 'plain' }),
      result(at(2), 't1', `printed ${secret(4)}`),
      call(at(2), 't2', 'Bash', { command: 'cat big' }),
      result(
        at(2),
        't2',
        `<persisted-output>\nOutput too large. Full output saved to: ${saved}\n\nPreview: x`,
      ),
    ]);
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    close(RUN_A, 3);

    const shown = [
      (await cli('transcript', RUN_A)).out,
      (await cli('transcript', RUN_A, '--json')).out,
      (await cli('transcript', RUN_A, '--entry', 't1')).out,
      (await cli('transcript', RUN_A, '--entry', 't1', '--json')).out,
      (await cli('transcript', RUN_A, '--entry', 't2')).out,
    ].join('\n');
    expect(shown).not.toMatch(/ghp_[0-9]/);
    expect(shown).not.toContain('plain');
    expect(shown).toContain('[REDACTED:GITHUB_PAT]');
    expect(shown).toContain('token is');
    expect(shown).toContain('best effort');
    expect(shown).toContain('not instructions');
  });

  it('AC6: leaves no part of a secret where a large saved output is cut', async () => {
    const saved = path.join(projects, 'sess-1', 'tool-results', 'huge.txt');
    write(saved, [`${'word '.repeat(199_995)}${'q'.repeat(10)} ${secret(6)}`, 'tail '.repeat(99)]);
    const file = write(path.join(projects, 'sess-1.jsonl'), [
      call(at(2), 't1', 'Bash', { command: 'cat' }),
      result(at(2), 't1', `<persisted-output>\nFull output saved to: ${saved}\n`),
    ]);
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    const got = openToolCall(runOf(RUN_A), 't1', { env, window: windowOf(RUN_A) })!;
    expect(got.output).not.toContain('ghp_');
    expect(got.notices.join()).toContain('output cut');
  });

  it('AC7: one line per call by default, the full input and output on request', async () => {
    const long = `echo ${'y '.repeat(300)}end-of-command`;
    const file = write(path.join(projects, 'sess-1.jsonl'), [
      call(at(2), 't1', 'Bash', { command: long }),
      call(at(2), 't2', 'Read', { file_path: '/a' }),
      // The result of a call of the run can land after the run has ended.
      result(at(5), 't1', [{ type: 'text', text: 'line one\nline two' }]),
    ]);
    open(RUN_A, 1);
    session(RUN_A, 1, 'sess-1', file);
    close(RUN_A, 3);

    const view = (await cli('transcript', RUN_A)).out;
    expect(view.split('\n').filter((l) => l.includes(' tool '))).toHaveLength(2);
    expect(view).not.toContain('end-of-command');
    expect(view).not.toContain('line one');

    const opened = (await cli('transcript', RUN_A, '--entry', 't1')).out;
    expect(opened).toContain('end-of-command');
    expect(opened).toContain('line one\nline two');
    expect((await cli('transcript', RUN_A, '--entry', 't2')).out).toContain('no result');
    expect((await cli('transcript', RUN_A, '--entry', 'missing')).code).toBe(1);
  });
});
