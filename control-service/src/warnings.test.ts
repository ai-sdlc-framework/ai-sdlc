import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { HOST_WARNINGS_FILE, readHostWarningsFile } from '@ai-sdlc/pipeline-cli/hierarchy';
import type { FileLog } from '@ai-sdlc/reference/log';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import type { ResourceSample, SamplerSystem } from './sampler.js';
import { startControlService } from './server.js';
import {
  createWarningMonitor,
  parseLaunchctlList,
  systemWarnings,
  type LaunchJob,
  type WarningSystem,
} from './warnings.js';

const dirs: string[] = [];
afterAll(() => {
  vi.unstubAllEnvs();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  removeTmpDirs();
});

function tmp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'control-warn-'));
  dirs.push(dir);
  return dir;
}

const silent: FileLog = { debug() {}, info() {}, warn() {}, error() {} };
const START = Date.UTC(2026, 11, 24);
const MIN = 60_000;

const host = (over: Partial<NonNullable<ResourceSample['host']>> = {}): ResourceSample => ({
  host: {
    load: [1, 1, 1],
    cores: 8,
    cpu: 5,
    memMb: 32768,
    availMb: 8192,
    swapMb: 0,
    procs: 100,
    upSec: 100_000,
    ...over,
  },
  launch: { perSec: 1, sinceBootEst: 1000 },
});

function setup() {
  const state = {
    at: 0,
    free: 50 as number | null,
    jobs: [] as LaunchJob[] | null,
    lastRun: undefined as { label: string; at: number } | undefined,
    changes: 0,
  };
  const system: WarningSystem = {
    platform: 'darwin',
    diskFreePercent: async () => state.free,
    launchJobs: async () => state.jobs,
    lastRun: () => state.lastRun,
  };
  const file = path.join(tmp(), HOST_WARNINGS_FILE);
  const make = () =>
    createWarningMonitor({
      file,
      log: silent,
      projects: () => [{ id: 'proj', root: '/proj' }],
      system,
      now: () => new Date(START + state.at),
      onChange: () => (state.changes += 1),
    });
  const monitor = make();
  /** Checks the sample every 10 s for the given time. */
  const run = async (ms: number, sample: ResourceSample = host(), target = monitor) => {
    for (const end = state.at + ms; state.at < end;) {
      state.at += 10_000;
      await target.check(sample);
    }
  };
  const ids = () => monitor.open().map((w) => w.id);
  return { state, monitor, run, ids, file, make };
}

describe('host warnings (AISDLC-1739)', () => {
  it('raises one disk warning after 5 minutes and closes it', async () => {
    const t = setup();
    t.state.free = 7;
    await t.run(5 * MIN);
    expect(t.ids()).toEqual([]);
    await t.run(5 * MIN);
    expect(t.ids()).toEqual(['disk']);
    expect(t.state.changes).toBe(1);
    expect(t.monitor.open()[0]).toMatchObject({ value: '7% free', limit: '10% free' });
    expect(readHostWarningsFile(t.file)?.warnings).toHaveLength(1);
    t.state.free = 30;
    await t.run(MIN);
    expect(t.ids()).toEqual([]);
    expect(t.state.changes).toBe(2);
  });

  it('raises one memory warning only with swap in use, and closes it', async () => {
    const t = setup();
    await t.run(10 * MIN, host({ availMb: 1000, swapMb: 0 }));
    expect(t.ids()).toEqual([]);
    await t.run(6 * MIN, host({ availMb: 1000, swapMb: 2048 }));
    expect(t.ids()).toEqual(['memory']);
    await t.run(MIN);
    expect(t.ids()).toEqual([]);
    expect(t.state.changes).toBe(2);
  });

  it('raises one load warning after 15 minutes and closes it', async () => {
    const t = setup();
    const busy = host({ load: [17, 1, 1] });
    await t.run(14 * MIN, busy);
    expect(t.ids()).toEqual([]);
    await t.run(2 * MIN, busy);
    expect(t.ids()).toEqual(['load']);
    // A sample that failed says nothing.
    await t.run(MIN, { error: 'sample failed: EAGAIN' });
    expect(t.ids()).toEqual(['load']);
    await t.run(MIN);
    expect(t.ids()).toEqual([]);
    expect(t.state.changes).toBe(2);
  });

  it('raises the launch warning at once and closes it only when the host restarted', async () => {
    const t = setup();
    const many = { ...host(), launch: { perSec: 1, sinceBootEst: 1_600_000_000 } };
    await t.run(10_000, many);
    expect(t.ids()).toEqual(['launches']);
    expect(t.monitor.open()[0]!.next).toContain('suspected, not proven');
    // A restarted service estimates from the pid again: the warning stays.
    const restarted = t.make();
    await t.run(MIN, host(), restarted);
    expect(restarted.open().map((w) => w.id)).toEqual(['launches']);
    await t.run(10_000, host({ upSec: 20 }), restarted);
    expect(restarted.open()).toEqual([]);
  });

  it('raises one warning with the exit code when launchd jobs exit 78, and closes it', async () => {
    const t = setup();
    t.state.jobs = [1, 2, 3, 4].map((n) => ({ label: `com.ai-sdlc.watchdog.${n}`, exitCode: 78 }));
    await t.run(5 * MIN);
    expect(t.ids()).toEqual(['launchd']);
    expect(t.state.changes).toBe(1);
    const [w] = t.monitor.open();
    expect(w!.value).toContain('watchdog.1 exit code 78');
    expect(w!.value).toContain('and 1 more');
    expect(w!.next).toContain('may be failing on the whole host');
    // Unlisted jobs say nothing.
    t.state.jobs = null;
    await t.run(MIN);
    expect(t.ids()).toEqual(['launchd']);
    t.state.jobs = [];
    await t.run(10_000);
    expect(t.ids()).toEqual([]);
  });

  it('raises one warning for a job with no completed run for 5 minutes, and closes it', async () => {
    const t = setup();
    t.state.jobs = [{ label: 'com.ai-sdlc.watchdog.x', exitCode: 1 }];
    t.state.lastRun = { label: 'com.ai-sdlc.watchdog.x', at: START };
    await t.run(4 * MIN);
    expect(t.ids()).toEqual([]);
    await t.run(2 * MIN);
    expect(t.ids()).toEqual(['launchd']);
    expect(t.monitor.open()[0]!.value).toMatch(/no completed run for \d+ min, exit code 1/);
    t.state.lastRun = { label: 'com.ai-sdlc.watchdog.x', at: START + t.state.at };
    await t.run(10_000);
    expect(t.ids()).toEqual([]);
  });

  it('raises nothing for a short peak, and starts again after a pause of the host', async () => {
    const t = setup();
    t.state.free = 2;
    await t.run(3 * MIN, host({ load: [40, 1, 1], availMb: 100, swapMb: 10 }));
    t.state.free = 50;
    await t.run(20 * MIN);
    t.state.free = 2;
    await t.run(3 * MIN);
    t.state.at += 60 * MIN;
    await t.run(3 * MIN);
    expect(t.ids()).toEqual([]);
    expect(t.state.changes).toBe(0);
  });

  it('keeps running when the file cannot be written', async () => {
    const warn = vi.fn();
    const monitor = createWarningMonitor({
      file: '/dev/null/x/y',
      log: { ...silent, warn },
      projects: () => [],
      system: { ...systemWarnings, launchJobs: async () => null },
    });
    await monitor.check(host());
    expect(warn).toHaveBeenCalledWith('host warning check failed', expect.anything());
  });

  it('reads launchctl and the disk of the system', async () => {
    expect(
      parseLaunchctlList('PID\tStatus\tLabel\n-\t78\tcom.ai-sdlc.watchdog.a\n1\t0\tcom.apple.x\n'),
    ).toEqual([{ label: 'com.ai-sdlc.watchdog.a', exitCode: 78 }]);
    expect(await systemWarnings.diskFreePercent(tmp())).toBeGreaterThanOrEqual(0);
    expect(await systemWarnings.diskFreePercent('/no/such/dir')).toBeNull();
    const jobs = await systemWarnings.launchJobs();
    expect(jobs === null || Array.isArray(jobs)).toBe(true);
    expect(systemWarnings.lastRun(tmp())).toBeUndefined();
  });

  it('is raised by the running service when every launchd job exits 78', async () => {
    const fx = createFixture();
    vi.stubEnv('AI_SDLC_LOG_DIR', tmp());
    const config = tmp();
    const system: SamplerSystem = {
      platform: 'darwin',
      list: async () => ({ stdout: '', error: 'ps failed: EAGAIN' }),
      host: async () => {
        throw new Error('spawn failed');
      },
      diskFree: async () => null,
    };
    const service = await startControlService({
      projectRoot: fx.root,
      projectId: 'proj',
      port: 0,
      tokenFile: path.join(config, 'control-service.token'),
      home: fx.home,
      sampler: { system, intervalMs: 20 },
      warnings: {
        platform: 'darwin',
        diskFreePercent: async () => null,
        launchJobs: async () => [{ label: 'com.ai-sdlc.watchdog.a', exitCode: 78 }],
        lastRun: () => undefined,
      },
    });
    try {
      await vi.waitFor(() =>
        expect(
          readHostWarningsFile(path.join(config, HOST_WARNINGS_FILE))?.warnings.map((w) => w.id),
        ).toEqual(['launchd']),
      );
    } finally {
      await service.close();
    }
  });
});
