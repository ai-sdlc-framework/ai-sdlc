import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from '../__test-helpers/next-step-fixtures.js';
import { checkCancelSignal, refreshClaimHeartbeat } from './session.js';

let h: Harness;
let sessions: string;
beforeEach(() => {
  h = makeHarness();
  sessions = join(h.root, '.ai-sdlc', 'dispatch', 'sessions');
  mkdirSync(sessions, { recursive: true });
});
afterEach(() => h.cleanup());

describe('claim heartbeat (AISDLC-1226)', () => {
  it('refreshes the step marker, a fresh lastHeartbeat and the phase at each step boundary', () => {
    const inflight = join(h.root, '.ai-sdlc', 'dispatch', 'inflight');
    mkdirSync(inflight, { recursive: true });
    const file = join(inflight, 'AISDLC-900.state.json');
    writeFileSync(
      file,
      JSON.stringify({
        taskId: 'AISDLC-900',
        workerId: 'alpha',
        lastHeartbeat: '2000-01-01T00:00:00.000Z',
      }),
    );
    const expected: [string, string | undefined][] = [
      ['05-dev-running', 'awaiting-developer'],
      ['06-dev-done', 'awaiting-developer'],
      ['07-reviewers-running', 'awaiting-reviewers'],
    ];
    for (const [step, phase] of expected) {
      refreshClaimHeartbeat(h.ctx, 'aisdlc-900', step);
      const hb = JSON.parse(readFileSync(file, 'utf8'));
      expect(hb).toMatchObject({ currentStep: step, workerId: 'alpha', phase });
      expect(hb.lastHeartbeat).toBe(h.ctx.now().toISOString());
    }
    refreshClaimHeartbeat(h.ctx, 'aisdlc-900', 'aborted', 'aborted');
    expect(JSON.parse(readFileSync(file, 'utf8')).phase).toBe('aborted');
  });

  it('is a no-op without a claim heartbeat', () => {
    refreshClaimHeartbeat(h.ctx, 'aisdlc-900', '05-dev-running');
    expect(existsSync(join(h.root, '.ai-sdlc', 'dispatch', 'inflight'))).toBe(false);
  });
});

describe('checkCancelSignal (AISDLC-481)', () => {
  it('returns false and touches nothing without a signal', () => {
    expect(checkCancelSignal(h.ctx, 'aisdlc-900', 'AISDLC-900')).toBe(false);
  });

  it('removes the signal and writes a board diagnostic', () => {
    const cancel = join(sessions, 'aisdlc-900.cancel.json');
    writeFileSync(cancel, JSON.stringify({ reason: 'operator said stop', decisionId: 'DEC-1' }));
    expect(checkCancelSignal(h.ctx, 'aisdlc-900', 'AISDLC-900')).toBe(true);
    expect(existsSync(cancel)).toBe(false);
    const diag = JSON.parse(
      readFileSync(
        join(h.root, '.ai-sdlc', 'dispatch', 'failed', 'AISDLC-900.diagnostic.json'),
        'utf8',
      ),
    );
    expect(diag).toMatchObject({
      cause: 'operator-cancel',
      outcome: 'failed',
      taskId: 'AISDLC-900',
    });
    expect(diag.notes).toContain('operator said stop');
    expect(diag.notes).toContain('decision-id: DEC-1');
  });

  it('still cancels with an unreadable signal', () => {
    writeFileSync(join(sessions, 'aisdlc-900.cancel.json'), 'not json');
    expect(checkCancelSignal(h.ctx, 'aisdlc-900', 'AISDLC-900')).toBe(true);
  });
});

describe('startHeartbeat (AISDLC-1592)', () => {
  it('refreshes lastHeartbeat while a step runs and stops when told to', async () => {
    const { vi } = await import('vitest');
    const { startHeartbeat } = await import('./session.js');
    vi.useFakeTimers();
    try {
      const inflight = join(h.root, '.ai-sdlc', 'dispatch', 'inflight');
      mkdirSync(inflight, { recursive: true });
      const file = join(inflight, 'AISDLC-900.state.json');
      writeFileSync(file, JSON.stringify({ lastHeartbeat: 'old' }));
      let n = 0;
      h.ctx.now = () => new Date(Date.UTC(2026, 11, 13, 0, 0, ++n));
      const stop = startHeartbeat(h.ctx, () => 'aisdlc-900', 1000);
      const beat = () =>
        (JSON.parse(readFileSync(file, 'utf8')) as { lastHeartbeat: string }).lastHeartbeat;
      expect(beat()).toBe('old');
      vi.advanceTimersByTime(1000);
      const first = beat();
      expect(first).not.toBe('old');
      vi.advanceTimersByTime(1000);
      const second = beat();
      expect(second).not.toBe(first);
      stop();
      vi.advanceTimersByTime(5000);
      expect(beat()).toBe(second);
    } finally {
      vi.useRealTimers();
    }
  });
});
