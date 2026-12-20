import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { writeHold } from './hold.js';
import { HANDOFF_ROWS } from './handoff-table.js';
import { GH_NEGATIVE_TTL_MS } from './gh-read-cache.js';
import { createRepairActuators } from './watchdog-actuators.js';
import { REPAIR_IDS, type RepairActuators } from './watchdog-repairs.js';
import { runWatchdog, openGapLines } from './watchdog.js';
import { settleMessageRequests, writeMessageRequest } from './message-request.js';
import { acquireReconcileLock, releaseReconcileLock } from './reconcile-lock.js';
import type { WatchdogDeps } from './watchdog.js';
import type { HierarchyDeps } from './types.js';

const NOW = new Date('2026-12-09T12:00:00Z');
const OLD = '2026-12-09T10:00:00Z';

function board(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repairs-'));
  for (const d of ['queue', 'inflight', 'done', 'failed']) mkdirSync(path.join(dir, d));
  return dir;
}

function claim(dir: string, id: string, pid: number, retryCount?: number): void {
  writeFileSync(
    path.join(dir, 'inflight', `${id}.dispatch.json`),
    JSON.stringify({
      schemaVersion: 'v1',
      taskId: id,
      dispatchedAt: OLD,
      ...(retryCount ? { retryCount } : {}),
    }),
  );
  writeFileSync(
    path.join(dir, 'inflight', `${id}.state.json`),
    JSON.stringify({ pid, lastHeartbeat: OLD }),
  );
}

const fakes = (over: Partial<RepairActuators> = {}): RepairActuators => ({
  requeueClaim: vi.fn(() => ({ ok: true, detail: 'requeued' })),
  rebuildForwarder: vi.fn(() => ({ ok: true, detail: 'rebuilt' })),
  retryControlLine: vi.fn(() => ({ ok: true, detail: 'sent' })),
  ...over,
});

const run = (dir: string, repairs: RepairActuators, extra: WatchdogDeps = {}) =>
  runWatchdog(dir, {
    now: () => NOW,
    isAlive: () => false,
    repairs,
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 4 }),
    ...extra,
  });

const log = (dir: string): string[] =>
  readFileSync(path.join(dir, 'watchdog.jsonl'), 'utf8').split('\n').filter(Boolean);

describe('the repair catalogue', () => {
  it('has exactly four ids; adding or removing one needs a decision record and this list', () => {
    expect([...REPAIR_IDS]).toEqual([
      'fallback-tick',
      'requeue-claim',
      'rebuild-forwarder',
      'retry-control-line',
    ]);
    const used = new Set(HANDOFF_ROWS.map((r) => r.repairId).filter(Boolean));
    expect([...used].sort()).toEqual([...REPAIR_IDS].sort());
  });

  it('requeues a claim whose executor is gone once, and not again on the second run', () => {
    const dir = board();
    claim(dir, 'AISDLC-5', 999999);
    const act = createRepairActuators(dir, undefined, { now: () => NOW });
    const first = run(dir, act);
    expect(first.repairs?.[0]).toMatchObject({ repair: 'requeue-claim', result: 'done' });
    expect(existsSync(path.join(dir, 'queue', 'AISDLC-5.dispatch.json'))).toBe(true);
    expect(existsSync(path.join(dir, 'inflight', 'AISDLC-5.dispatch.json'))).toBe(false);
    const second = run(dir, act);
    expect(second.repairs).toBeUndefined();
    expect(log(dir).filter((l) => l.includes('"repairAttempt"'))).toHaveLength(1);
  });

  it('does not requeue past the retry limit and turns the item into a report after three failed runs', () => {
    const dir = board();
    claim(dir, 'AISDLC-6', 999999, 2);
    const act = createRepairActuators(dir, undefined, { now: () => NOW });
    for (let i = 0; i < 3; i++) run(dir, act);
    const r = run(dir, act);
    const item = r.rows.find((x) => x.id === 'claim-to-verdict')!.pending[0]!;
    expect(item.repairReport).toMatch(/failed 3 runs in a row/);
    expect(openGapLines(r).join('\n')).toMatch(/needs a person/);
    expect(log(dir).filter((l) => l.includes('"result":"failed"'))).toHaveLength(3);
    expect(r.repairs).toBeUndefined();
  });

  it.each(['cli-hierarchy hold', 'pipeline-canary', 'budget-pacer'])(
    'skips the requeue under a hold set by %s and records the reason; the other repairs run',
    (by) => {
      const dir = board();
      claim(dir, 'AISDLC-7', 999999);
      writeHold(dir, { reason: `held by ${by}`, since: OLD, by });
      mkdirSync(path.join(dir, 'message-requests'));
      writeFileSync(
        path.join(dir, 'message-requests', '1-a.json'),
        JSON.stringify({ id: '1-a', to: 'planner', text: 'reenter 5', at: OLD }),
      );
      writeFileSync(
        path.join(dir, 'webhook-health.json'),
        JSON.stringify({ class: 'down', since: OLD }),
      );
      const act = fakes();
      const r = run(dir, act);
      expect(act.requeueClaim).not.toHaveBeenCalled();
      expect(act.retryControlLine).toHaveBeenCalledWith('1-a');
      expect(act.rebuildForwarder).toHaveBeenCalledTimes(1);
      const skip = r.repairs!.find((a) => a.repair === 'requeue-claim')!;
      expect(skip).toMatchObject({ result: 'skipped', holdReason: `held by ${by}` });
      expect(existsSync(path.join(dir, 'inflight', 'AISDLC-7.dispatch.json'))).toBe(true);
    },
  );

  it('rebuilds a bad forwarder through the webhook repair', () => {
    const dir = board();
    writeFileSync(
      path.join(dir, 'webhook-health.json'),
      JSON.stringify({ class: 'degraded', since: OLD }),
    );
    const runRepair = vi.fn(() => ({ at: '', action: 'kickstart' as const, ok: true }));
    const act = createRepairActuators(dir, undefined, {
      now: () => NOW,
      webhook: {
        repair: { eligible: () => true, run: runRepair, logTail: () => '' },
        health: () => ({}) as never,
      },
    });
    const r = run(dir, act);
    expect(runRepair).toHaveBeenCalledTimes(1);
    expect(r.repairs![0]).toMatchObject({ repair: 'rebuild-forwarder', result: 'done' });
  });

  it('sends a refused control line again once the reconcile lock is free, and only once', () => {
    const dir = board();
    mkdirSync(path.join(dir, 'planner'), { recursive: true });
    const act = createRepairActuators(dir, undefined, { now: () => NOW });
    const reqDir = path.join(dir, 'message-requests');
    mkdirSync(reqDir);
    writeFileSync(
      path.join(reqDir, '1-a.json'),
      JSON.stringify({ id: '1-a', to: 'executor-alpha', text: 'cli-dispatch reenter 12', at: OLD }),
    );
    expect(acquireReconcileLock(dir, NOW)).toBe(true);
    const held = run(dir, act);
    expect(held.repairs![0]).toMatchObject({
      result: 'failed',
      detail: expect.stringMatching(/lock/),
    });
    releaseReconcileLock(dir);
    // no roster: the send is refused, never faked, and nothing is marked
    expect(() => act.retryControlLine('1-a')).toThrow();
    expect(readdirSync(reqDir).sort()).toEqual(['1-a.json']);

    writeFileSync(
      path.join(dir, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [
          {
            role: 'executor',
            name: 'executor-alpha',
            tmuxSession: 'executor-alpha',
            tmuxWindow: 'executor-alpha',
            model: 'sonnet',
            permissionMode: 'default',
            startedAt: '2026-11-01T00:00:00Z',
            status: 'running',
            paneId: '',
            pid: 1,
            project: 'p',
          },
        ],
      }),
    );
    const sent = run(dir, act);
    expect(sent.repairs![0]).toMatchObject({ repair: 'retry-control-line', result: 'done' });
    const files = readdirSync(reqDir).sort();
    expect(files).toHaveLength(3);
    expect(files).toContain('1-a.retried');
    const newId = readFileSync(path.join(reqDir, '1-a.retried'), 'utf8');
    const fresh = JSON.parse(readFileSync(path.join(reqDir, `${newId}.json`), 'utf8'));
    expect(fresh).toMatchObject({ to: 'executor-alpha' });
    expect(fresh.text).toContain('reenter');
    // the retried request is no longer pending, and a second run sends nothing more
    run(dir, act);
    expect(readdirSync(reqDir).sort()).toEqual(files);
    expect(settleMessageRequests(dir).map((m) => m.id)).toEqual([newId]);
    expect(writeMessageRequest).toBeTypeOf('function');
  });

  it('a retried line is marked and no longer pending', () => {
    const dir = board();
    const reqDir = path.join(dir, 'message-requests');
    mkdirSync(reqDir);
    writeFileSync(
      path.join(reqDir, '1-a.json'),
      JSON.stringify({ id: '1-a', to: 'dispatch', text: 'plain', at: OLD }),
    );
    const act = createRepairActuators(dir, undefined, { now: () => NOW });
    expect(act.retryControlLine('1-a')).toMatchObject({ ok: true });
    expect(act.retryControlLine('nope')).toMatchObject({ ok: true });
    writeFileSync(path.join(reqDir, '2-b.delivered'), '');
    writeFileSync(path.join(reqDir, '2-b.json'), JSON.stringify({ to: 'x', text: 'reenter' }));
    expect(act.retryControlLine('2-b').detail).toBe('delivered');
    expect(act.rebuildForwarder()).toMatchObject({ ok: false });
  });

  describe('a claim that already delivered (AISDLC-1642)', () => {
    const BRANCH = 'ai-sdlc/aisdlc-9-x';
    const silent = (dir: string, extra: Record<string, unknown> = {}): void => {
      writeFileSync(
        path.join(dir, 'inflight', 'AISDLC-9.dispatch.json'),
        JSON.stringify({
          schemaVersion: 'v1',
          taskId: 'AISDLC-9',
          branch: BRANCH,
          dispatchedAt: OLD,
          ...extra,
        }),
      );
      writeFileSync(
        path.join(dir, 'inflight', 'AISDLC-9.state.json'),
        JSON.stringify({ lastHeartbeat: OLD }),
      );
    };
    const landing = (dir: string, extra: Record<string, unknown>): void => {
      mkdirSync(path.join(dir, 'landing'), { recursive: true });
      writeFileSync(
        path.join(dir, 'landing', '42.json'),
        JSON.stringify({ pr: 42, headBranch: BRANCH, history: [], ...extra }),
      );
    };
    const gh = (stdout: string, status = 0) => vi.fn(() => ({ status, stdout, stderr: '' }));
    const actuators = (dir: string, runner: ReturnType<typeof gh>) =>
      createRepairActuators(dir, { run: runner, cwd: dir } as unknown as HierarchyDeps, {
        now: () => NOW,
      });
    const verdict = (dir: string) =>
      JSON.parse(readFileSync(path.join(dir, 'done', 'AISDLC-9.verdict.json'), 'utf8'));
    const queued = (dir: string): boolean =>
      existsSync(path.join(dir, 'queue', 'AISDLC-9.dispatch.json'));

    it.each([
      ['an open', { state: 'pending' }],
      ['a merged', { state: 'merged', landed: OLD }],
    ])('retires a claim with %s PR as a success, with no gh call', (_name, record) => {
      const dir = board();
      silent(dir);
      landing(dir, record);
      const runner = gh('[]');
      const r = run(dir, actuators(dir, runner));
      expect(r.repairs![0]).toMatchObject({ repair: 'requeue-claim', result: 'done' });
      expect(verdict(dir)).toMatchObject({ taskId: 'AISDLC-9', outcome: 'success', prNumber: 42 });
      expect(queued(dir)).toBe(false);
      expect(existsSync(path.join(dir, 'inflight', 'AISDLC-9.dispatch.json'))).toBe(false);
      expect(runner).not.toHaveBeenCalled();
    });

    it('reads the stored PR snapshot with no gh call', () => {
      const dir = board();
      silent(dir);
      writeFileSync(
        path.join(dir, 'pr-snapshot.json'),
        JSON.stringify({ fetchedAt: OLD, prs: [{ number: 43, headRefName: BRANCH }] }),
      );
      const runner = gh('[]');
      run(dir, actuators(dir, runner));
      expect(verdict(dir).prNumber).toBe(43);
      expect(runner).not.toHaveBeenCalled();
    });

    it.each(['OPEN', 'MERGED'])('asks gh for a PR no record names yet (%s)', (state) => {
      const dir = board();
      silent(dir);
      const runner = gh(JSON.stringify([{ number: 44, state }]));
      run(dir, actuators(dir, runner));
      expect(verdict(dir).prNumber).toBe(44);
      expect(queued(dir)).toBe(false);
      expect(runner).toHaveBeenCalledTimes(1);
    });

    it('requeues a claim with no PR, asking gh once, and keeps the retry limit', () => {
      const dir = board();
      silent(dir);
      const runner = gh(JSON.stringify([{ number: 45, state: 'CLOSED' }]));
      const act = actuators(dir, runner);
      run(dir, act);
      expect(queued(dir)).toBe(true);
      run(dir, act);
      expect(runner).toHaveBeenCalledTimes(1);

      const limited = board();
      silent(limited, { retryCount: 2 });
      const other = gh('[]');
      const again = actuators(limited, other);
      for (let i = 0; i < 3; i++) run(limited, again);
      expect(queued(limited)).toBe(false);
      // three failed attempts on one claim share one cached read
      expect(other).toHaveBeenCalledTimes(1);
    });

    it.each([{ resume: { prNumber: 42 } }, { fixesPr: 42 }])(
      'requeues a fix round whose PR was open before the claim (%o)',
      (extra) => {
        const dir = board();
        silent(dir, extra);
        landing(dir, { state: 'real-failure' });
        run(dir, actuators(dir, gh(JSON.stringify([{ number: 42, state: 'OPEN' }]))));
        expect(queued(dir)).toBe(true);
      },
    );

    it.each([
      ['fails', '', 1],
      ['is unreadable', 'not json', 0],
    ])('does not requeue when the PR read %s', (_name, stdout, status) => {
      const dir = board();
      silent(dir);
      const r = run(dir, actuators(dir, gh(stdout, status)));
      expect(r.repairs![0]).toMatchObject({
        result: 'skipped',
        detail: expect.stringMatching(/PR lookup failed/),
      });
      expect(queued(dir)).toBe(false);
    });

    it('requeues once gh recovers, however many runs the lookup failed', () => {
      const dir = board();
      silent(dir);
      let clock = Date.now();
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
      try {
        const runner = gh('', 1);
        const act = actuators(dir, runner);
        for (let i = 0; i < 5; i++) {
          expect(run(dir, act).repairs![0]).toMatchObject({ result: 'skipped' });
        }
        // the failed read is replayed from the cache, not asked again on every run
        expect(runner).toHaveBeenCalledTimes(1);
        runner.mockImplementation(() => ({ status: 0, stdout: '[]', stderr: '' }));
        clock += GH_NEGATIVE_TTL_MS;
        expect(run(dir, act).repairs![0]).toMatchObject({ result: 'done' });
        expect(queued(dir)).toBe(true);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('a silent claim with a live executor (AISDLC-1666)', () => {
    const silentClaim = (dir: string, state: Record<string, unknown> = {}): void => {
      writeFileSync(
        path.join(dir, 'inflight', 'AISDLC-20.dispatch.json'),
        JSON.stringify({ schemaVersion: 'v1', taskId: 'AISDLC-20', dispatchedAt: OLD }),
      );
      writeFileSync(
        path.join(dir, 'inflight', 'AISDLC-20.state.json'),
        JSON.stringify({ workerId: 'executor-alpha', lastHeartbeat: OLD, ...state }),
      );
    };
    const roster = (dir: string, pid: number): void =>
      writeFileSync(
        path.join(dir, 'hierarchy.json'),
        JSON.stringify({
          schemaVersion: 'v1',
          sessions: [
            {
              role: 'executor',
              name: 'executor-alpha',
              tmuxSession: 'executor-alpha',
              tmuxWindow: 'executor-alpha',
              model: 'sonnet',
              permissionMode: 'default',
              startedAt: OLD,
              status: 'running',
              paneId: '',
              pid,
              project: 'p',
            },
          ],
        }),
      );
    const queued = (dir: string): boolean =>
      existsSync(path.join(dir, 'queue', 'AISDLC-20.dispatch.json'));
    const inflight = (dir: string): boolean =>
      existsSync(path.join(dir, 'inflight', 'AISDLC-20.dispatch.json'));
    const real = (dir: string) => createRepairActuators(dir, undefined, { now: () => NOW });
    const alive = { isAlive: () => true };

    it.each([
      ['the roster pid is alive', {}, 4242],
      ['the roster pid is a placeholder', {}, 0],
      ['the heartbeat pid is alive', { pid: 4242 }, undefined],
    ])('reports and does not requeue when %s', (_name, state, rosterPid) => {
      const dir = board();
      silentClaim(dir, state);
      if (rosterPid !== undefined) roster(dir, rosterPid);
      const r = run(dir, real(dir), alive);
      expect(r.repairs).toBeUndefined();
      expect(inflight(dir)).toBe(true);
      expect(queued(dir)).toBe(false);
      expect(openGapLines(r).join('\n')).toMatch(/AISDLC-20 .*no heartbeat, executor alive/);
    });

    it('reports and does not requeue when the roster is unreadable', () => {
      const dir = board();
      silentClaim(dir);
      writeFileSync(path.join(dir, 'hierarchy.json'), 'not json');
      const r = run(dir, real(dir));
      expect(r.repairs).toBeUndefined();
      expect(openGapLines(r).join('\n')).toMatch(/executor unknown/);
    });

    it.each([
      ['the roster session pid is dead', 4242],
      ['the roster has no session of that name', undefined],
    ])('requeues when %s', (_name, rosterPid) => {
      const dir = board();
      silentClaim(dir);
      if (rosterPid !== undefined) roster(dir, rosterPid);
      const r = run(dir, real(dir));
      expect(r.repairs![0]).toMatchObject({ repair: 'requeue-claim', result: 'done' });
      expect(queued(dir)).toBe(true);
    });

    it.each([
      ['a completion marker', 'completed', {}],
      ['a success verdict', 'verdict', { outcome: 'success' }],
    ])('drops a claim with %s in done/, queuing nothing', (_name, kind, body) => {
      const dir = board();
      silentClaim(dir);
      writeFileSync(path.join(dir, 'done', `AISDLC-20.${kind}.json`), JSON.stringify(body));
      expect(real(dir).requeueClaim('AISDLC-20')).toMatchObject({ ok: true });
      expect(inflight(dir)).toBe(false);
      expect(queued(dir)).toBe(false);
    });

    it.each(['a landing record', 'gh'])(
      'does not requeue a fix round whose PR has merged, per %s',
      (source) => {
        const dir = board();
        silentClaim(dir);
        writeFileSync(
          path.join(dir, 'inflight', 'AISDLC-20.dispatch.json'),
          JSON.stringify({ taskId: 'AISDLC-20', branch: 'b', dispatchedAt: OLD, fixesPr: 7 }),
        );
        if (source === 'a landing record') {
          mkdirSync(path.join(dir, 'landing'));
          writeFileSync(
            path.join(dir, 'landing', '7.json'),
            JSON.stringify({ pr: 7, headBranch: 'b', history: [], landed: OLD }),
          );
        }
        const runner = () => ({
          status: 0,
          stdout: JSON.stringify([{ number: 7, state: 'MERGED' }]),
          stderr: '',
        });
        createRepairActuators(dir, { run: runner, cwd: dir } as unknown as HierarchyDeps, {
          now: () => NOW,
        }).requeueClaim('AISDLC-20');
        expect(inflight(dir)).toBe(false);
        expect(queued(dir)).toBe(false);
      },
    );
  });

  it('never stops a session or removes a file that is not its own marker', () => {
    const dir = board();
    claim(dir, 'AISDLC-8', 999999);
    const kill = vi.spyOn(process, 'kill');
    const act = createRepairActuators(dir, undefined, { now: () => NOW });
    run(dir, act);
    // the only change under inflight/ is the claim moving to queue/; other board files stay
    expect(kill).not.toHaveBeenCalled();
    expect(readdirSync(path.join(dir, 'inflight'))).toEqual([]);
    expect(existsSync(path.join(dir, 'queue', 'AISDLC-8.dispatch.json'))).toBe(true);
    kill.mockRestore();
  });
});
