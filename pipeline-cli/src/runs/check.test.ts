import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runRuns } from '../cli/runs.js';
import { checkRuns } from './check.js';
import { appendRunEvent } from './record.js';

let root: string;
let board: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'run-check-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  for (const sub of ['done', 'failed']) mkdirSync(path.join(board, sub), { recursive: true });
  vi.stubEnv('AI_SDLC_RUNS_DIR', path.join(root, 'runs'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const NOW = new Date('2026-03-10T00:00:00.000Z');
const at = (day: string): { now: Date } => ({ now: new Date(`2026-03-${day}T00:00:00.000Z`) });
const id = (c: string): string => c.repeat(32);

function put(sub: string, name: string, body: unknown): void {
  writeFileSync(path.join(board, sub, name), JSON.stringify(body));
}

function seed(): void {
  const transcript = path.join(root, 't.jsonl');
  writeFileSync(transcript, '');
  const open = (runId: string, taskId: string) =>
    appendRunEvent({ event: 'opened', runId, taskId }, at('05'));
  const end = (runId: string) =>
    appendRunEvent({ event: 'closed', runId, outcome: 'success', reason: 'verdict' }, at('06'));
  open(id('a'), 'AISDLC-1');
  appendRunEvent(
    {
      event: 'session',
      runId: id('a'),
      sessionId: 's',
      harness: 'claude-code',
      transcript,
      reason: 'claim',
    },
    at('05'),
  );
  end(id('a'));
  open(id('b'), 'AISDLC-2');
  end(id('b'));
  const v = (taskId: string, day: string, extra = {}) => ({
    taskId,
    outcome: 'success',
    completedAt: `2026-03-${day}T00:00:00.000Z`,
    ...extra,
  });
  put('done', 'AISDLC-1.verdict.json', v('AISDLC-1', '06', { runId: id('a') }));
  put('done', 'AISDLC-2.verdict.json', v('AISDLC-2', '06'));
  put('done', 'AISDLC-3.verdict.json', v('AISDLC-3', '06'));
  put('failed', 'AISDLC-4.diagnostic.json', v('AISDLC-4', '06', { runId: id('f') }));
  // Not counted: from before the record, still iterating, a canary, unreadable.
  put('done', 'AISDLC-5.verdict.json', v('AISDLC-5', '04'));
  put('done', 'AISDLC-6.verdict.json', v('AISDLC-6', '06', { outcome: 'iterate-needed' }));
  put('done', 'CANARY-1.verdict.json', v('CANARY-1', '06'));
  writeFileSync(path.join(board, 'done', 'AISDLC-7.verdict.json'), '{');
}

describe('cli-runs check', () => {
  it('counts verdicts with no run and runs with no session', () => {
    seed();
    const result = checkRuns({ boardDir: board, projectRoot: root, sinceMs: 0 });
    expect(result.verdicts).toBe(4);
    expect(result.verdictsWithoutRun.map((v) => v.taskId).sort()).toEqual(['AISDLC-3', 'AISDLC-4']);
    expect(result.runs).toBe(2);
    expect(result.runsWithoutSession).toEqual([{ runId: id('b'), taskId: 'AISDLC-2' }]);
    expect(result.finishedRuns).toBe(2);
    expect(result.finishedWithTranscript).toBe(1);
  });

  it('matches a verdict with no run id only to an open run or one closed at its time', () => {
    seed();
    appendRunEvent({ event: 'opened', runId: id('c'), taskId: 'AISDLC-8' }, at('05'));
    const verdictAt = (taskId: string, day: string) =>
      put('done', `${taskId}.verdict.json`, {
        taskId,
        outcome: 'success',
        completedAt: `2026-03-${day}T00:00:00.000Z`,
      });
    verdictAt('AISDLC-8', '07'); // still open
    verdictAt('AISDLC-2', '08'); // its only run closed two days before
    const result = checkRuns({ boardDir: board, projectRoot: root, sinceMs: 0 });
    expect(result.verdictsWithoutRun.map((v) => v.taskId).sort()).toEqual([
      'AISDLC-2',
      'AISDLC-3',
      'AISDLC-4',
    ]);
  });

  it('prints text or JSON, and refuses bad arguments', async () => {
    seed();
    const lines: string[] = [];
    const deps = {
      cwd: root,
      env: {},
      now: () => NOW,
      out: (l: string) => lines.push(l),
      err: (l: string) => lines.push(l),
    };
    expect(await runRuns(['check'], deps)).toBe(0);
    expect(lines.join('\n')).toContain('finished verdicts with no run: 2 of 4');
    expect(lines.join('\n')).toContain('runs with no session: 1 of 2');
    expect(lines.join('\n')).toContain('1 of 2 (50%)');
    lines.length = 0;
    expect(await runRuns(['check', '--since', '1d', '--board-dir', board, '--json'], deps)).toBe(0);
    expect(JSON.parse(lines[0]!)).toMatchObject({ verdicts: 0, runs: 0 });
    for (const argv of [
      [],
      ['nope'],
      ['check', '--x'],
      ['check', '--since'],
      ['check', '--since', 'z'],
    ]) {
      expect(await runRuns(argv, deps)).toBe(1);
    }
  });

  it('says so when nothing is recorded', () => {
    const lines: string[] = [];
    runRuns(['check'], { cwd: root, env: {}, out: (l) => lines.push(l) });
    expect(lines).toContain('no run recorded yet');
    expect(lines.join('\n')).toContain('(n/a)');
  });
});
