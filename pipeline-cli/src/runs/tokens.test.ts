/**
 * Tokens per run (RFC-0072, AISDLC-1907), against a record and a ledger in a temporary folder.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runRuns } from '../cli/runs.js';
import { appendRunEvent, foldRuns, readRunEvents, type NewRunEvent } from './record.js';
import { ledgerRange, TOKENS_NOT_RECORDED } from './tokens.js';

const RUN_A = 'a'.repeat(32);
const RUN_B = 'b'.repeat(32);
const RUN_C = 'c'.repeat(32);

let root: string;
let env: NodeJS.ProcessEnv;
let usage: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'run-tokens-'));
  usage = path.join(root, 'usage');
  mkdirSync(usage);
  env = {
    AI_SDLC_RUNS_DIR: path.join(root, 'runs'),
    AI_SDLC_USAGE_DIR: usage,
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 30, 10, minute));

function record(minute: number, event: NewRunEvent): void {
  appendRunEvent(event, { env, now: at(minute) });
}

function claim(runId: string, minute: number, sessionId: string, taskId = 'AISDLC-1'): void {
  record(minute, { event: 'opened', runId, taskId });
  record(minute, { event: 'session', runId, sessionId, harness: 'claude-code', reason: 'claim' });
}

function agent(runId: string, minute: number, agentId: string, agentType: string): void {
  record(minute, { event: 'agent', runId, sessionId: 's1', agentId, agentType });
}

let calls = 0;
/** One ledger row whose classes are n, 2n, 3n, 4n and 5n. */
function row(minute: number, sessionId: string, n: number, agentId?: string): void {
  writeFileSync(
    path.join(usage, 'ledger-2026-12.jsonl'),
    `${JSON.stringify({
      schemaVersion: 'v1',
      callId: `m${calls++}`,
      ts: at(minute).toISOString(),
      sessionId,
      ...(agentId ? { agentId } : {}),
      agentRole: agentId ? 'subagent-unknown' : 'main-session',
      tokens: {
        input: n,
        cacheWrite5m: 2 * n,
        cacheWrite1h: 3 * n,
        cacheRead: 4 * n,
        output: 5 * n,
      },
    })}\n`,
    { flag: 'a' },
  );
}

const totals = (n: number) => ({
  input: n,
  cacheWrite5m: 2 * n,
  cacheWrite1h: 3 * n,
  cacheRead: 4 * n,
  output: 5 * n,
  total: 15 * n,
});

async function cli(...argv: string[]): Promise<string> {
  const out: string[] = [];
  const code = await runRuns(argv, { env, cwd: root, out: (l) => out.push(l), now: () => at(59) });
  expect(code).toBe(0);
  return out.join('\n');
}

const show = async (runId: string) => JSON.parse(await cli('show', runId, '--json'));

describe('tokens of a run', () => {
  it('AC1 and AC3: sums its sessions and subagents per class, and agent types add up', async () => {
    claim(RUN_A, 1, 's1');
    record(2, {
      event: 'session',
      runId: RUN_A,
      sessionId: 's2',
      harness: 'claude-code',
      reason: 'clear',
    });
    agent(RUN_A, 3, 'ag1', 'ai-sdlc:developer');
    agent(RUN_A, 3, 'ag2', 'ai-sdlc:code-reviewer');
    row(0, 's1', 1); // before the claim, in a session with one run
    row(4, 's2', 10);
    row(5, 's1', 100, 'ag1');
    row(6, 's1', 1000, 'ag2');
    row(7, 's2', 10_000, 'ag3'); // a subagent the record missed follows its session
    row(8, 'other', 100_000);

    const got = await show(RUN_A);
    expect(got.tokens).toEqual(totals(11_111));
    expect(got.tokensByAgentType).toEqual({
      'main-session': totals(11),
      'ai-sdlc:developer': totals(100),
      'ai-sdlc:code-reviewer': totals(1000),
      'subagent-unknown': totals(10_000),
    });
    const text = await cli('show', RUN_A);
    expect(text).toContain('tokens input=11111 cacheWrite5m=22222');
    expect(text).toContain('ai-sdlc:developer  input=100 ');
  });

  it('AC2: splits a shared session at the claim times and counts no row twice', async () => {
    claim(RUN_A, 10, 's1');
    agent(RUN_A, 11, 'ag1', 'ai-sdlc:developer');
    record(19, { event: 'closed', runId: RUN_A, outcome: 'iterate-needed', reason: 'verdict' });
    claim(RUN_B, 20, 's1');
    agent(RUN_B, 21, 'ag1', 'ai-sdlc:developer'); // resumed in the next round
    row(1, 's1', 1);
    row(15, 's1', 10);
    row(15, 's1', 100, 'ag1');
    row(20, 's1', 1000);
    row(25, 's1', 10_000, 'ag1');

    const listed = JSON.parse(await cli('list', '--task', 'AISDLC-1', '--json'));
    expect(listed.runs.map((r: { tokens: unknown }) => r.tokens)).toEqual([
      totals(111),
      totals(11_000),
    ]);
    expect(listed.taskTokens).toEqual({
      total: totals(11_111),
      attempts: 2,
      attemptsNotRecorded: 0,
    });
    // Asking for one run still splits by the other's claim.
    expect((await show(RUN_B)).tokens).toEqual(totals(11_000));
    expect(await cli('list', '--task', 'AISDLC-1')).toContain('all 2 listed attempts  tokens ');
  });

  it('totals the listed attempts only, not other tasks or attempts before --since', async () => {
    claim(RUN_A, 1, 's1'); // before --since
    claim(RUN_B, 20, 's2');
    claim(RUN_C, 30, 's3', 'AISDLC-2');
    row(2, 's1', 1);
    row(21, 's2', 10);
    row(31, 's3', 1000);

    const since = at(10).toISOString();
    const listed = JSON.parse(await cli('list', '--task', 'AISDLC-1', '--since', since, '--json'));
    expect(listed.runs.map((r: { tokens: unknown }) => r.tokens)).toEqual([totals(10)]);
    expect(listed.taskTokens).toEqual({
      total: totals(10),
      attempts: 1,
      attemptsNotRecorded: 0,
    });
    const text = await cli('list', '--task', 'AISDLC-1', '--since', since);
    expect(text).toContain('all 1 listed attempts  tokens input=10 ');
    expect(text).not.toContain('(-'); // no negative "not recorded" count
  });

  it('AC4: a run without ledger rows shows "not recorded", never zero', async () => {
    claim(RUN_A, 1, 's1');
    expect((await show(RUN_A)).tokens).toBe(TOKENS_NOT_RECORDED);
    expect(await cli('show', RUN_A)).toContain('tokens not recorded');
    expect(await cli('list')).toContain('tokens not recorded');
    const listed = JSON.parse(await cli('list', '--task', 'AISDLC-1', '--json'));
    expect(listed.taskTokens).toMatchObject({
      total: TOKENS_NOT_RECORDED,
      attemptsNotRecorded: 1,
    });

    claim(RUN_C, 2, 's3');
    row(3, 's3', 1);
    const text = await cli('list', '--task', 'AISDLC-1');
    expect(text).toContain('(1 not recorded)');
    expect(JSON.parse(await cli('list', '--json'))).not.toHaveProperty('taskTokens');
  });

  it('AC5: prints no amount of money and changes no ledger file', async () => {
    claim(RUN_A, 1, 's1');
    row(2, 's1', 5);
    const snapshot = () =>
      readdirSync(usage).map((n) => [n, readFileSync(path.join(usage, n), 'utf8')]);
    const before = snapshot();
    const output = [
      await cli('list', '--task', 'AISDLC-1'),
      await cli('list', '--json'),
      await cli('show', RUN_A),
      await cli('show', RUN_A, '--json'),
    ].join('\n');
    expect(output).not.toMatch(/\$|usd|cost|price/i);
    expect(snapshot()).toEqual(before);
  });

  it('reads only the months the runs cover', () => {
    claim(RUN_A, 1, 's1');
    const open = [...foldRuns(readRunEvents(env.AI_SDLC_RUNS_DIR)).values()];
    expect(ledgerRange(open)).toEqual({ from: new Date('2026-12-01T00:00:00.000Z') });
    record(2, { event: 'closed', runId: RUN_A, outcome: 'success', reason: 'verdict' });
    const closed = [...foldRuns(readRunEvents(env.AI_SDLC_RUNS_DIR)).values()];
    expect(ledgerRange(closed)).toEqual({
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-31T23:59:59.999Z'),
    });
  });
});
