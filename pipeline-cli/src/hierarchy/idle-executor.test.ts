import { describe, expect, it } from 'vitest';
import { executorLooksBusy } from './idle-executor.js';

const now = () => new Date('2026-12-13T12:00:00Z');
const none = () => false;

describe('executorLooksBusy (AISDLC-1592)', () => {
  it('a live next-step keeps the executor out of the idle list', () => {
    expect(executorLooksBusy('e1', [], { hasLiveNextStep: () => true, now })).toBe(true);
  });

  it('a fresh heartbeat keeps the executor out of the idle list', () => {
    const inflight = [{ taskId: 'T-1', workerId: 'e1', lastHeartbeat: '2026-12-13T11:59:30Z' }];
    expect(executorLooksBusy('e1', inflight, { hasLiveNextStep: none, now })).toBe(true);
  });

  it('a stale heartbeat, another worker, a terminal phase or a throwing probe is idle', () => {
    const stale = { taskId: 'T-1', workerId: 'e1', lastHeartbeat: '2026-12-13T11:00:00Z' };
    const probes = { hasLiveNextStep: none, now };
    expect(executorLooksBusy('e1', [stale], probes)).toBe(false);
    const other = { taskId: 'T-2', workerId: 'e2', lastHeartbeat: '2026-12-13T11:59:59Z' };
    expect(executorLooksBusy('e1', [other], probes)).toBe(false);
    const done = { ...other, workerId: 'e1', phase: 'done' };
    expect(executorLooksBusy('e1', [done], probes)).toBe(false);
    const bad = {
      hasLiveNextStep: () => {
        throw new Error('ps');
      },
      now,
    };
    expect(executorLooksBusy('e1', [], bad)).toBe(false);
    expect(executorLooksBusy('e1', [{ taskId: 'T', workerId: 'e1' }], probes)).toBe(false);
  });
});
