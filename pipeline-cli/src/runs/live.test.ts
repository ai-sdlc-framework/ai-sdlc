/** The live state of a running attempt (AISDLC-1906), from fixtures of each source. */

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { appendDecisionEvent, makeDecisionOpenedEvent } from '../decisions/event-log.js';
import { now as clockNow } from '../clock.js';
import { syncPermissionBlocked } from '../hierarchy/permission-blocked.js';
import {
  acquireVerifySlot,
  processStartTime,
  queuedSince,
  VERIFY_SLOTS_ROOT_ENV,
} from '../runtime/verify-slots.js';
import { MAX_LAST_CHARS, readRunLive } from './live.js';
import { describeRun } from './read.js';
import type { Run } from './record.js';
import { TAIL_BYTES } from './transcript.js';

/** Built at run time so that no secret-shaped literal is committed. */
const SECRET = `ghp_${'4'.repeat(36)}`;
const RUN = 'a'.repeat(32);
const TASK = 'AISDLC-1';

let base: string;
let boardDir: string;
let env: Record<string, string>;
let run: Run;

const ago = (seconds: number): Date => new Date(clockNow().getTime() - seconds * 1000);

const line = (text: string, at: Date = ago(30)): string =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at.toISOString(),
    message: { content: [{ type: 'text', text }] },
  });

const sessionDir = (): string => path.join(base, 'claude', 'projects', 'proj', 'session-1');

/** Write a transcript and set when it was last written. */
function transcript(file: string, lines: string[], written: Date): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join('\n')}\n`);
  utimesSync(file, written, written);
}

const main = (lines: string[], written = ago(100)): void =>
  transcript(`${sessionDir()}.jsonl`, lines, written);
const agent = (id: string, lines: string[], written: Date): void =>
  transcript(path.join(sessionDir(), 'subagents', `agent-${id}.jsonl`), lines, written);

const live = () =>
  readRunLive(run, {
    env,
    root: base,
    boardDir,
    window: { fromMs: ago(3600).getTime(), toMs: Number.MAX_SAFE_INTEGER },
  });
const reasons = (): string[] => live().waiting.map((w) => w.reason);

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'runs-live-'));
  boardDir = path.join(base, 'board');
  env = {
    CLAUDE_CONFIG_DIR: path.join(base, 'claude'),
    [VERIFY_SLOTS_ROOT_ENV]: path.join(base, 'slots'),
  };
  run = {
    runId: RUN,
    taskId: TASK,
    openedAt: ago(3600).toISOString(),
    worker: 'executor-2',
    sessions: [
      {
        v: 1,
        event: 'session',
        ts: ago(3600).toISOString(),
        runId: RUN,
        sessionId: 'session-1',
        harness: 'claude-code',
        transcript: `${sessionDir()}.jsonl`,
        reason: 'claim',
      },
    ],
    agents: ['one', 'two'].map((agentId) => ({
      v: 1,
      event: 'agent',
      ts: ago(3600).toISOString(),
      runId: RUN,
      sessionId: 'session-1',
      agentId,
      agentType: 'ai-sdlc:developer',
    })),
  };
  main([line('main speaks')]);
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('last entry', () => {
  it('comes from the subagent transcript written last (AC1)', () => {
    agent('one', [line('from one')], ago(10));
    agent('two', [line('from two')], ago(50));
    expect(live().last).toMatchObject({ text: 'from one', agent: 'ai-sdlc:developer:one' });
    agent('two', [line('from two again')], ago(1));
    expect(live().last?.text).toBe('from two again');
  });

  it('comes from the next newest file when the newest holds none', () => {
    agent('one', ['{"type":"user","message":{"content":[]}}'], ago(1));
    expect(live().last?.text).toBe('main speaks');
  });

  it('is not read from beyond the tail limit (AC3)', () => {
    const filler = JSON.stringify({ type: 'system', pad: 'x'.repeat(1000) });
    const far = Array.from({ length: Math.ceil(TAIL_BYTES / 1000) + 1 }, () => filler);
    main([line('only at the start'), ...far]);
    expect(live().last).toBeUndefined();
    main([...far, line('at the end')]);
    expect(live().last?.text).toBe('at the end');
  });

  it('is redacted and cut (AC5)', () => {
    main([line(`the key is ${SECRET} ${'w '.repeat(MAX_LAST_CHARS)}`)]);
    const text = live().last!.text;
    expect(text).not.toContain(SECRET);
    expect(text).toContain('the key is');
    expect(text.endsWith('... (cut)')).toBe(true);
  });

  it('is absent when no transcript is left', () => {
    rmSync(path.join(base, 'claude'), { recursive: true, force: true });
    expect(live()).toEqual({ waiting: [] });
  });
});

describe('waiting reasons (AC2)', () => {
  it('shows none without a fact', () => {
    main([line('busy')], ago(1));
    expect(live().waiting).toEqual([]);
  });

  it('a ticket in the test slot queue for this task', async () => {
    main([line('busy')], ago(1));
    const root = env[VERIFY_SLOTS_ROOT_ENV]!;
    const deps = { isAlive: () => true, startTimeOf: () => 'then', startWaitSpan: () => span };
    const span = { setDetail: () => {}, end: () => {} };
    const first = await acquireVerifySlot(root, { ...deps, pid: 11, taskId: 'AISDLC-8' });
    const second = await acquireVerifySlot(root, { ...deps, pid: 12, taskId: 'AISDLC-9' });
    let seen: string[] = [];
    await acquireVerifySlot(root, {
      ...deps,
      // The live view asks the system whether the waiting process still runs.
      pid: process.pid,
      startTimeOf: (pid) => (pid === process.pid ? processStartTime(pid) : 'then'),
      taskId: TASK,
      log: () => {},
      sleep: async () => {
        seen = reasons();
        expect(queuedSince(root, TASK, { isAlive: () => false })).toBeUndefined();
        first.release();
      },
    });
    second.release();
    expect(seen).toEqual(['test-slot']);
    expect(reasons()).toEqual([]);
  });

  it('an open decision the task raised', () => {
    main([line('busy')], ago(1));
    const raise = (decisionId: string, taskId: string): void => {
      appendDecisionEvent(
        makeDecisionOpenedEvent({
          decisionId,
          source: 'ad-hoc',
          by: 'test',
          scope: 'test',
          summary: 's',
          options: [{ id: 'a', description: 'a' }],
          recommendedOptionId: 'a',
          recommendationReason: 'r',
          escalation: { route: 'operational', taskId, parked: false },
        }),
        { workDir: base },
      );
    };
    raise('DEC-0002', 'AISDLC-2');
    expect(live().waiting).toEqual([]);
    raise('DEC-0001', TASK);
    expect(live().waiting).toMatchObject([{ reason: 'decision', detail: 'DEC-0001' }]);
  });

  it('a permission prompt of its executor', () => {
    main([line('busy')], ago(1));
    syncPermissionBlocked(boardDir, ['executor-9'], ago(20));
    expect(live().waiting).toEqual([]);
    syncPermissionBlocked(boardDir, ['executor-2'], ago(20));
    expect(live().waiting).toMatchObject([{ reason: 'permission-prompt', detail: 'executor-2' }]);
  });

  it('no activity for some minutes', () => {
    main([line('quiet')], ago(20 * 60));
    expect(reasons()).toEqual(['idle']);
  });
});

describe('describeRun', () => {
  const describedWith = (inflight: string[], closed?: Run['closed']) =>
    describeRun(
      { ...run, ...(closed ? { closed } : {}) },
      [run],
      new Set(inflight),
      { env },
      { root: base, boardDir },
    );

  it('gives a live state to a running run only (AC4)', () => {
    expect(describedWith([RUN]).live?.last?.text).toBe('main speaks');
    expect(describedWith([]).live).toBeUndefined();
    const closed = {
      v: 1 as const,
      event: 'closed' as const,
      ts: clockNow().toISOString(),
      runId: RUN,
      outcome: 'success',
      reason: 'verdict',
    };
    expect(describedWith([RUN], closed).live).toBeUndefined();
  });
});
