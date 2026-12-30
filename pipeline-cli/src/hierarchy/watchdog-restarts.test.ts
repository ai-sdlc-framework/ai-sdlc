import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const restartMocks = vi.hoisted(() => ({
  hierarchyRestart: vi.fn(async () => ({})),
  isBusy: vi.fn(() => false),
  restartScheduler: vi.fn(),
  restartWebhookReceiver: vi.fn(),
}));
vi.mock('./restart.js', () => restartMocks);

import { defaultHierarchyDeps } from '../cli/hierarchy.js';
import { buildIdOf } from './code-build.js';
import { LOOP_STATE_FILENAME } from './dispatch-loop.js';
import { writeHold } from './hold.js';
import { runWatchdog, openGapLines } from './watchdog.js';
import {
  MAX_COMPONENT_RESTARTS,
  RESTART_COOLDOWN_MS,
  createComponentActuators,
  detectBadComponents,
  runComponentRestarts,
  type ComponentActuators,
  type ComponentReaders,
} from './watchdog-restarts.js';
import type { HierarchyDeps } from './types.js';
import type { WebhookHealth } from './webhook.js';

const T0 = new Date('2026-12-09T12:00:00Z');
const ROOT = '/work/project';

function setup(): { dir: string; clock: { t: Date }; deps: HierarchyDeps } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wd-restarts-'));
  const clock = { t: T0 };
  const deps = {
    boardDir: dir,
    cwd: ROOT,
    env: {},
    now: () => clock.t,
    isAlive: () => true,
    run: () => ({ status: 1, stdout: '', stderr: '' }),
    log: () => undefined,
  } as unknown as HierarchyDeps;
  return { dir, clock, deps };
}

function tick(dir: string, at: Date, by: 'host' | 'scheduler' = 'host'): void {
  writeFileSync(
    path.join(dir, LOOP_STATE_FILENAME),
    JSON.stringify({
      schemaVersion: 'v1',
      ingested: {},
      rejected: {},
      handled: [],
      lastTickAt: at.toISOString(),
      lastTickBy: by,
    }),
  );
}

const good: ComponentReaders = {
  hostName: () => 'dispatch',
  hostCwd: () => ROOT,
  projectRoot: () => ROOT,
  webhook: () => undefined,
  judgmentDown: () => undefined,
};

function fakes(): ComponentActuators & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    hostBusy: () => false,
    restartHost: async (n) => void calls.push(`host:${n}`),
    restartScheduler: () => void calls.push('scheduler'),
    restartWebhook: () => void calls.push('webhook'),
  };
}

const silentWebhook = (): WebhookHealth =>
  ({
    class: 'degraded',
    signals: {
      receiver: true,
      forwarder: 'alive',
      prActivityWithoutEvent: true,
    },
    since: T0.toISOString(),
    reasons: [],
  }) as unknown as WebhookHealth;

function log(dir: string): string {
  return readFileSync(path.join(dir, 'watchdog.jsonl'), 'utf8');
}

beforeEach(() => vi.clearAllMocks());

describe('detectBadComponents', () => {
  it('finds nothing when every row is good', () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    expect(detectBadComponents(deps, good)).toEqual([]);
  });

  it('finds a stale host tick, and a tick made by the scheduler', () => {
    const { dir, deps } = setup();
    tick(dir, new Date(T0.getTime() - 200_000));
    expect(detectBadComponents(deps, good).map((b) => b.component)).toEqual(['host']);
    tick(dir, T0, 'scheduler');
    expect(detectBadComponents(deps, good).map((b) => b.component)).toEqual(['host']);
  });

  it('finds a host working directory that is not the project root', () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const bad = detectBadComponents(deps, { ...good, hostCwd: () => '/elsewhere' });
    expect(bad).toHaveLength(1);
    expect(bad[0]!.evidence).toContain('not the project root');
  });

  it('finds a dead scheduler pid', () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    writeFileSync(path.join(dir, 'reconcile-scheduler.json'), JSON.stringify({ pid: 4242 }));
    const dead = { ...deps, isAlive: () => false } as HierarchyDeps;
    expect(detectBadComponents(dead, good)[0]!.evidence).toContain('is dead');
  });

  it('finds a silent webhook receiver while the forwarder is alive', () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    expect(detectBadComponents(deps, { ...good, webhook: silentWebhook })[0]!.component).toBe(
      'webhook',
    );
  });

  it('tolerates unreadable machine reads', () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const bad = detectBadComponents(deps, {
      ...good,
      hostCwd: () => {
        throw new Error('no roster');
      },
      webhook: () => {
        throw new Error('no webhook');
      },
    });
    expect(bad).toEqual([]);
  });
});

describe('scheduler on another build (AISDLC-1967)', () => {
  // The default dependencies of the CLI: no `binPath`, no `buildId`, no injected build reader.
  function cliDeps(build: string | undefined): { dir: string; deps: HierarchyDeps } {
    const { dir, deps } = setup();
    tick(dir, T0);
    const cli = defaultHierarchyDeps({ 'board-dir': dir });
    expect(cli.binPath).toBeUndefined();
    writeFileSync(path.join(dir, 'reconcile-scheduler.json'), JSON.stringify({ pid: 1, build }));
    return { dir, deps: { ...cli, now: deps.now, isAlive: () => true } };
  }

  it('restarts a live scheduler once two runs saw the same build on disk', async () => {
    const { deps } = cliDeps('0000000000000000');
    const a = fakes();
    expect(await runComponentRestarts(deps, a, good)).toEqual([]);
    const out = await runComponentRestarts(deps, a, good);
    expect(out).toEqual([
      expect.objectContaining({ component: 'scheduler', outcome: 'restarted' }),
    ]);
    expect(out[0]!.evidence).toContain(`the build on disk is ${buildIdOf()}`);
    expect(a.calls).toEqual(['scheduler']);
  });

  it('leaves a scheduler on the same build, however new the files are', async () => {
    // A content hash: the modification times of the files play no part.
    const { deps } = cliDeps(buildIdOf());
    const a = fakes();
    await runComponentRestarts(deps, a, good);
    await runComponentRestarts(deps, a, good);
    expect(a.calls).toEqual([]);
  });

  it('leaves a scheduler with no recorded build', async () => {
    const { deps } = cliDeps(undefined);
    const a = fakes();
    await runComponentRestarts(deps, a, good);
    await runComponentRestarts(deps, a, good);
    expect(a.calls).toEqual([]);
  });

  it('waits while the build on disk differs between consecutive runs', async () => {
    const { deps } = cliDeps('old');
    const a = fakes();
    for (const build of ['b1', 'b2', undefined, 'b2', 'b3']) {
      await runComponentRestarts({ ...deps, buildId: () => build }, a, good);
    }
    expect(a.calls).toEqual([]);
    await runComponentRestarts({ ...deps, buildId: () => 'b3' }, a, good);
    expect(a.calls).toEqual(['scheduler']);
  });

  it('restarts a dead scheduler on the first run', async () => {
    const { deps } = cliDeps(buildIdOf());
    const a = fakes();
    await runComponentRestarts({ ...deps, isAlive: () => false }, a, good);
    expect(a.calls).toEqual(['scheduler']);
  });
});

describe('runComponentRestarts', () => {
  it('restarts exactly the one bad component and records it', async () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const a = fakes();
    const out = await runComponentRestarts(deps, a, { ...good, hostCwd: () => '/elsewhere' });
    expect(a.calls).toEqual(['host:dispatch']);
    expect(out.map((o) => o.outcome)).toEqual(['restarted']);
    expect(log(dir)).toContain('"componentRestart"');
    expect(log(dir)).toContain('"component":"host"');
  });

  it('restarts the scheduler and the webhook receiver', async () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    writeFileSync(path.join(dir, 'reconcile-scheduler.json'), JSON.stringify({ pid: 1 }));
    const a = fakes();
    await runComponentRestarts({ ...deps, isAlive: () => false } as HierarchyDeps, a, {
      ...good,
      webhook: silentWebhook,
    });
    expect(a.calls).toEqual(['scheduler', 'webhook']);
  });

  it('never restarts a busy session; the gap is reported', async () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const a = { ...fakes(), hostBusy: () => true };
    const out = await runComponentRestarts(deps, a, { ...good, hostCwd: () => '/elsewhere' });
    expect(a.calls).toEqual([]);
    expect(out[0]!.outcome).toBe('busy');
    expect(existsSync(path.join(dir, 'watchdog.jsonl'))).toBe(false);
  });

  it('reports a refusal of the restart path as busy, and a failure as failed', async () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const a = fakes();
    a.restartHost = async () => {
      throw new Error('refusing to restart dispatch: it is busy');
    };
    const bad = { ...good, hostCwd: () => '/elsewhere' };
    expect((await runComponentRestarts(deps, a, bad))[0]!.outcome).toBe('busy');
    a.restartHost = async () => {
      throw new Error('launch failed');
    };
    const out = await runComponentRestarts(deps, a, bad);
    expect(out[0]).toMatchObject({ outcome: 'failed', detail: 'launch failed' });
    expect(log(dir)).toContain('"result":"failed"');
  });

  it('restarts a component at most once per 30 minutes, then escalates after two restarts', async () => {
    const { dir, clock, deps } = setup();
    const a = fakes();
    const bad = { ...good, hostCwd: () => '/elsewhere' };
    tick(dir, T0);
    expect((await runComponentRestarts(deps, a, bad))[0]!.outcome).toBe('restarted');
    clock.t = new Date(T0.getTime() + 60_000);
    expect((await runComponentRestarts(deps, a, bad))[0]!.outcome).toBe('cooldown');
    clock.t = new Date(T0.getTime() + RESTART_COOLDOWN_MS + 1);
    tick(dir, clock.t);
    expect((await runComponentRestarts(deps, a, bad))[0]!.outcome).toBe('restarted');
    expect(a.calls).toHaveLength(MAX_COMPONENT_RESTARTS);
    clock.t = new Date(T0.getTime() + 2 * RESTART_COOLDOWN_MS + 2);
    const esc = await runComponentRestarts(deps, a, bad);
    expect(esc[0]!.outcome).toBe('escalated');
    await runComponentRestarts(deps, a, bad);
    expect(a.calls).toHaveLength(MAX_COMPONENT_RESTARTS);
    expect(log(dir).match(/"result":"escalated"/g)).toHaveLength(1);
  });

  it('counts restarts for the same evidence across recoveries, then escalates once (AISDLC-1552)', async () => {
    const { dir, clock, deps } = setup();
    const a = fakes();
    const bad = { ...good, hostCwd: () => '/' };
    const outcomes: string[] = [];
    for (let i = 0; i < 6; i++) {
      clock.t = new Date(T0.getTime() + i * (RESTART_COOLDOWN_MS + 1));
      tick(dir, clock.t);
      outcomes.push((await runComponentRestarts(deps, a, bad))[0]!.outcome);
      // The relaunched session is not in the registry yet: the row reads good in between.
      clock.t = new Date(clock.t.getTime() + 1000);
      await runComponentRestarts(deps, a, good);
    }
    expect(outcomes.slice(0, 3)).toEqual(['restarted', 'restarted', 'escalated']);
    expect(a.calls).toHaveLength(MAX_COMPONENT_RESTARTS);
    expect(log(dir).match(/"result":"escalated"/g)).toHaveLength(1);
  });

  it('resets the escalation count once the component is good again', async () => {
    const { dir, clock, deps } = setup();
    const a = fakes();
    const bad = { ...good, hostCwd: () => '/elsewhere' };
    tick(dir, T0);
    await runComponentRestarts(deps, a, bad);
    clock.t = new Date(T0.getTime() + 60_000);
    await runComponentRestarts(deps, a, good);
    expect(log(dir)).toContain('"result":"recovered"');
    clock.t = new Date(T0.getTime() + RESTART_COOLDOWN_MS + 1);
    tick(dir, clock.t);
    expect((await runComponentRestarts(deps, a, bad))[0]!.outcome).toBe('restarted');
    clock.t = new Date(clock.t.getTime() + 60_000);
    await runComponentRestarts(deps, a, good);
    clock.t = new Date(clock.t.getTime() + RESTART_COOLDOWN_MS + 1);
    tick(dir, clock.t);
    // Two restarts in the history, but a recovery between them and this one, and other evidence: not escalated.
    const other = { ...good, hostCwd: () => '/other' };
    expect((await runComponentRestarts(deps, a, other))[0]!.outcome).toBe('restarted');
  });

  it('keeps the cooldown across a recovery: a flapping row waits 30 minutes', async () => {
    const { dir, clock, deps } = setup();
    const a = fakes();
    const bad = { ...good, hostCwd: () => '/elsewhere' };
    tick(dir, T0);
    await runComponentRestarts(deps, a, bad);
    clock.t = new Date(T0.getTime() + 60_000);
    await runComponentRestarts(deps, a, good);
    clock.t = new Date(T0.getTime() + 120_000);
    tick(dir, clock.t);
    const out = await runComponentRestarts(deps, a, bad);
    expect(out[0]!.outcome).toBe('cooldown');
    expect(a.calls).toHaveLength(1);
  });

  it('does not record a webhook restart that left the receiver alone', async () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const a = { ...fakes(), restartWebhook: () => false };
    const out = await runComponentRestarts(deps, a, { ...good, webhook: silentWebhook });
    expect(out[0]).toMatchObject({ component: 'webhook', outcome: 'skipped' });
    expect(existsSync(path.join(dir, 'watchdog.jsonl'))).toBe(false);
  });

  it('restarts while the board is held', async () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    writeHold(dir, { reason: 'canary', since: T0.toISOString(), by: 'canary' });
    const a = fakes();
    const out = await runComponentRestarts(deps, a, { ...good, hostCwd: () => '/elsewhere' });
    expect(out[0]!.outcome).toBe('restarted');
  });

  it('reports judgment DOWN and restarts nothing', async () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const a = fakes();
    const out = await runComponentRestarts(deps, a, { ...good, judgmentDown: () => 'no calls' });
    expect(a.calls).toEqual([]);
    expect(out).toEqual([expect.objectContaining({ component: 'judgment', outcome: 'reported' })]);
  });

  it('reports no judgment item for a provider call then a config record and a cache hit (AISDLC-1553)', () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const artifacts = path.join(dir, 'artifacts');
    mkdirSync(path.join(artifacts, '_judgment'), { recursive: true });
    const base = { judgmentId: 'review.routing', version: 1, provider: 'jev' };
    const rows = [
      ...['41.671', '41.831', '42.010'].map((ms, i) => ({
        ...base,
        ts: `2026-12-09T11:12:${ms}Z`,
        latencyMs: 154 + i,
        cacheHit: false,
        outcome: { kind: 'abstain', reason: 'shadow' },
      })),
      {
        ...base,
        ts: '2026-12-09T11:12:43.104Z',
        latencyMs: 3,
        cacheHit: false,
        outcome: { kind: 'act', decision: { decidedBy: 'config:explicit-staged' } },
      },
      {
        ...base,
        ts: '2026-12-09T11:12:43.122Z',
        latencyMs: 0,
        cacheHit: true,
        outcome: { kind: 'abstain', reason: 'shadow' },
      },
    ];
    writeFileSync(
      path.join(artifacts, '_judgment', 'log-2026-12-09.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
    );
    deps.env['ARTIFACTS_DIR'] = artifacts;
    const { judgmentDown: _unused, ...readers } = good;
    expect(detectBadComponents(deps, readers).map((b) => b.component)).toEqual([]);
  });

  it('raises no judgment item for a log of only definition-circuit-open records (AISDLC-1605)', () => {
    const { dir, deps } = setup();
    tick(dir, T0);
    const artifacts = path.join(dir, 'artifacts');
    mkdirSync(path.join(artifacts, '_judgment'), { recursive: true });
    const rows = [0, 1, 2].map((i) => ({
      judgmentId: 'review.hunk-risk',
      version: 1,
      provider: 'jev',
      ts: `2026-12-09T11:12:4${i}.000Z`,
      latencyMs: null,
      cacheHit: false,
      outcome: { kind: 'abstain', reason: 'definition-circuit-open' },
    }));
    writeFileSync(
      path.join(artifacts, '_judgment', 'log-2026-12-09.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
    );
    deps.env['ARTIFACTS_DIR'] = artifacts;
    const { judgmentDown: _unused, ...readers } = good;
    expect(detectBadComponents(deps, readers).map((b) => b.component)).toEqual([]);
  });

  it('returns nothing when detection throws', async () => {
    const { deps } = setup();
    const out = await runComponentRestarts(deps, fakes(), {
      ...good,
      hostName: () => {
        throw new Error('x');
      },
    });
    expect(out).toEqual([]);
  });
});

describe('real actuators', () => {
  it('go through restart for one component, never with force and never down', async () => {
    const { deps } = setup();
    const a = createComponentActuators(deps);
    await a.restartHost('dispatch');
    expect(restartMocks.hierarchyRestart).toHaveBeenCalledWith(
      { session: 'dispatch', lockHolder: 'watchdog' },
      deps,
    );
    a.restartScheduler();
    a.restartWebhook();
    expect(restartMocks.restartScheduler).toHaveBeenCalledWith(deps);
    expect(restartMocks.restartWebhookReceiver).toHaveBeenCalledWith(deps);
  });
});

describe('host restart directory (AISDLC-1552)', () => {
  it('launches the session in the project root when the job runs in /', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'wd-root-'));
    mkdirSync(path.join(root, 'backlog'));
    mkdirSync(path.join(root, '.ai-sdlc', 'dispatch'), { recursive: true });
    const { deps } = setup();
    const a = createComponentActuators({
      ...deps,
      cwd: '/',
      boardDir: path.join(root, '.ai-sdlc', 'dispatch'),
    });
    await a.restartHost('dispatch');
    const passed = restartMocks.hierarchyRestart.mock.calls[0] as unknown as [
      unknown,
      HierarchyDeps,
    ];
    expect(passed[1].cwd).toBe(root);
  });
});

describe('report', () => {
  it('carries the outcomes, counts an escalation as an open gap and lists it', () => {
    const { dir } = setup();
    const report = runWatchdog(dir, {
      now: () => T0,
      rows: [],
      sendToPlanner: () => 'm1',
      resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
      componentRestarts: [
        { component: 'host', evidence: 'stale', outcome: 'escalated', detail: 'needs a person' },
        { component: 'judgment', evidence: 'down', outcome: 'reported' },
      ],
    });
    expect(report.openGaps).toBe(1);
    expect(report.componentRestarts).toHaveLength(2);
    expect(openGapLines(report).join('\n')).toContain('watchdog component escalated: host');
  });
});
