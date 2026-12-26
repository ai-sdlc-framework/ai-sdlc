import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTraceId } from '@ai-sdlc/reference/log';
import { claimNext, ensureBoardDirs, writeManifest } from '../dispatch/board.js';
import type { DispatchManifest } from '../dispatch/types.js';
import { unlandTask } from '../dispatch/unland.js';
import { appendGhCall, ghCallsPath, installGhShim, readGhCalls } from '../hierarchy/gh-calls.js';
import { readRecentEvents, writeEvent } from '../orchestrator/events.js';
import { composeBody } from '../steps/11-push-and-pr.js';
import { applyClaimTrace, claimedTraceId } from './claim-trace.js';
import { appendSpan, readSpans, startSpan } from './timings.js';
import { CAN_EXEC_TMP } from '../__test-helpers/can-exec-tmp.js';

const hook = createRequire(import.meta.url)('../../../ai-sdlc-plugin/hooks/lib/trace-env.js') as {
  applyTraceEnv(env: NodeJS.ProcessEnv, cwd: string): void;
};

const ID = 'c'.repeat(32);
let root: string;
let board: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'trace-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  ensureBoardDirs(board);
  vi.stubEnv('AI_SDLC_TRACE_ID', '');
  vi.stubEnv('TRACEPARENT', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function enqueue(taskId: string): void {
  const manifest: DispatchManifest = {
    schemaVersion: 'v1',
    taskId,
    branch: `ai-sdlc/${taskId.toLowerCase()}`,
    worktree: `.worktrees/${taskId.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-05-20T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'x.md', verifyCommands: [] },
  };
  writeManifest(board, manifest);
}

const claim = (taskId: string): DispatchManifest =>
  claimNext(board, 'in-session-agent', undefined, { workerId: 'ex1', onlyTaskId: taskId })
    .manifest!;

const session = (): NodeJS.ProcessEnv => ({ AI_SDLC_HIERARCHY_SESSION: 'ex1' });

describe('one trace id per claim', () => {
  it('gives the commands and hooks of the run the same id', () => {
    enqueue('AISDLC-1');
    const { traceId, previousTraceId } = claim('AISDLC-1');
    expect(isTraceId(traceId)).toBe(true);
    expect(previousTraceId).toBeUndefined();
    const cli = session();
    applyClaimTrace(cli, root);
    const fromHook = session();
    hook.applyTraceEnv(fromHook, root);
    // A worktree alone names the task, without any session variable.
    const fromWorktree: NodeJS.ProcessEnv = {};
    applyClaimTrace(fromWorktree, path.join(root, '.worktrees', 'aisdlc-1', 'src'));
    for (const env of [cli, fromHook, fromWorktree]) {
      expect(env.AI_SDLC_TRACE_ID).toBe(traceId);
      expect(env.TRACEPARENT).toContain(traceId);
    }
  });

  it('gives the next task of the same executor another id, and a re-claim names the previous', () => {
    enqueue('AISDLC-1');
    const first = claim('AISDLC-1').traceId!;
    const inflight = path.join(board, 'inflight', 'AISDLC-1.dispatch.json');
    const done = path.join(board, 'done', 'AISDLC-1.manifest.json');
    renameSync(inflight, done);
    enqueue('AISDLC-2');
    const second = claim('AISDLC-2').traceId!;
    expect(second).not.toBe(first);
    // Even an inherited value of the first run is replaced.
    const env = { ...session(), AI_SDLC_TRACE_ID: first, TRACEPARENT: `00-${first}-1-01` };
    applyClaimTrace(env, root);
    expect(env.AI_SDLC_TRACE_ID).toBe(second);
    expect(env.TRACEPARENT).not.toContain(first);

    renameSync(
      path.join(board, 'inflight', 'AISDLC-2.dispatch.json'),
      path.join(board, 'done', 'AISDLC-2.manifest.json'),
    );
    renameSync(done, path.join(board, 'queue', 'AISDLC-1.dispatch.json'));
    const again = claim('AISDLC-1');
    expect(again.previousTraceId).toBe(first);
    expect(again.traceId).not.toBe(first);
  });

  it('ignores malformed values and an unreadable claim', () => {
    writeFileSync(path.join(board, 'inflight', 'AISDLC-9.dispatch.json'), 'torn');
    expect(claimedTraceId(session(), root)).toBeUndefined();
    for (const apply of [applyClaimTrace, hook.applyTraceEnv]) {
      const env: NodeJS.ProcessEnv = { AI_SDLC_TRACE_ID: 'nope', TRACEPARENT: 'junk' };
      apply(env, path.join(root, 'nowhere'));
      expect(env).toEqual({ AI_SDLC_TRACE_ID: 'nope', TRACEPARENT: 'junk' });
      const parentOnly: NodeJS.ProcessEnv = { TRACEPARENT: `00-${ID}-${'1'.repeat(16)}-01` };
      apply(parentOnly, root);
      expect(parentOnly.AI_SDLC_TRACE_ID).toBe(ID);
    }
  });
});

describe('records', () => {
  const run = () => ({ status: 0, stdout: '[]', stderr: '' });

  /** One record of each file, as written now; returns the parsed lines through their readers. */
  function writeAll(dir: string): Array<Record<string, unknown>> {
    mkdirSync(path.join(dir, 'done'), { recursive: true });
    const timings = path.join(dir, 'timings.jsonl');
    startSpan('gate', 'typecheck', { file: timings, env: process.env }).end(0);
    appendGhCall(ghCallsPath(dir), {
      at: new Date().toISOString(),
      session: 's',
      argv: [],
      exit: 0,
    });
    writeEvent({ ts: '', type: 'OrchestratorTick' }, { artifactsDir: dir, isEnabled: () => true });
    unlandTask(dir, 'A-1', 'r', { run, cwd: dir });
    return [
      readSpans([timings])[0],
      readGhCalls(ghCallsPath(dir))[0],
      readRecentEvents({ artifactsDir: dir })[0],
      JSON.parse(readFileSync(path.join(dir, 'board-events.jsonl'), 'utf8')),
    ] as Array<Record<string, unknown>>;
  }

  it('carry traceId when it is set and are unchanged when it is not', () => {
    for (const record of writeAll(path.join(root, 'without'))) {
      expect(record).toBeDefined();
      expect(record).not.toHaveProperty('traceId');
    }
    vi.stubEnv('AI_SDLC_TRACE_ID', ID);
    for (const record of writeAll(path.join(root, 'with'))) expect(record.traceId).toBe(ID);
  });

  it('drops a malformed id from a span', () => {
    const file = path.join(root, 't.jsonl');
    appendSpan({ kind: 'gate', name: 'x', startedAt: 0, traceId: 'bad' }, file);
    expect(readSpans([file])[0]).not.toHaveProperty('traceId');
  });

  it.skipIf(!CAN_EXEC_TMP)('reach the gh shim from the session claim', () => {
    enqueue('AISDLC-1');
    const { traceId } = claim('AISDLC-1');
    const real = path.join(root, 'real');
    mkdirSync(real);
    writeFileSync(path.join(real, 'gh'), '#!/bin/sh\nexit 0\n');
    chmodSync(path.join(real, 'gh'), 0o755);
    const log = ghCallsPath(board);
    const shim = installGhShim(board);
    const call = (name: string) =>
      execFileSync('gh', ['pr', 'view'], {
        env: {
          ...process.env,
          PATH: `${shim}:${real}:${process.env.PATH}`,
          AI_SDLC_GH_CALL_LOG: log,
          AI_SDLC_GH_CALL_LOGGED: '',
          AI_SDLC_HIERARCHY_SESSION: name,
        },
      });
    call('ex1');
    call('other');
    const calls = readGhCalls(log).filter((c) => c.argv[0] === 'pr');
    expect(calls[0].traceId).toBe(traceId);
    expect(calls[1]).not.toHaveProperty('traceId');
  });

  it('put the id in the PR body footer only when set', () => {
    const opts = {
      taskId: 'AISDLC-1',
      workDir: root,
      worktreePath: root,
      branch: 'b',
      task: { acceptanceCriteria: [] },
      developerReturn: { summary: 's', filesChanged: [], verifications: {} },
      verdict: { verdicts: [] },
    } as unknown as Parameters<typeof composeBody>[0];
    expect(composeBody(opts)).not.toContain('Trace id');
    vi.stubEnv('AI_SDLC_TRACE_ID', ID);
    expect(composeBody(opts)).toContain(`Trace id: ${ID}\nReferences AISDLC-1\n`);
  });
});
