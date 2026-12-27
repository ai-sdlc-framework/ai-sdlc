import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createFileLog, type FileLog } from '@ai-sdlc/reference/log';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { parseCpuTime, programName } from './sample-groups.js';
import {
  parseSwapInfo,
  parseSwapUsage,
  projectLabel,
  SAMPLES_KEPT,
  startSampler,
  systemSampler,
  type GroupRow,
  type HostReading,
  type Listing,
  type ResourceSample,
  type SamplerSystem,
} from './sampler.js';
import { startControlService } from './server.js';

const dirs: string[] = [];
afterAll(() => {
  vi.unstubAllEnvs();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  removeTmpDirs();
});

function logDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'control-sample-'));
  dirs.push(dir);
  vi.stubEnv('AI_SDLC_LOG_DIR', dir);
  return dir;
}

const written = (dir: string): string[] =>
  readdirSync(dir)
    .filter((n) => n.startsWith('control-service-'))
    .flatMap((n) => readFileSync(path.join(dir, n), 'utf8').trim().split('\n'))
    .filter((l) => l.includes('"resource sample"'));

const silent: FileLog = { debug() {}, info() {}, warn() {}, error() {} };

const HOST: HostReading = {
  load: [1.234, 2, 3],
  cores: 8,
  busy: 100,
  total: 1000,
  memBytes: 32 * 1024 ** 3,
  availBytes: 8 * 1024 ** 3,
  swapBytes: 1024 ** 3,
  upSec: 5000,
};

/** A system the test drives: each sample reads the current values. */
function fake(over: Partial<SamplerSystem> = {}) {
  const state = { listing: { pid: 500, stdout: '' } as Listing, host: { ...HOST }, at: 0 };
  const system: SamplerSystem = {
    platform: 'darwin',
    list: async () => state.listing,
    host: async () => state.host,
    diskFree: async () => 100 * 1024 ** 3,
    ...over,
  };
  const now = () => new Date(Date.UTC(2026, 11, 24) + state.at);
  return { state, system, now };
}

const line = (pid: number, ppid: number, rssMb: number, time: string, command: string) =>
  `${String(pid).padStart(6)} ${ppid} ${rssMb * 1024} ${time} ${command}`;

async function started(
  projects: Array<{ id: string; root: string }>,
  f: ReturnType<typeof fake>,
  log: FileLog = silent,
) {
  const sampler = startSampler(log, () => projects, {
    system: f.system,
    now: f.now,
    selfPid: 900,
    intervalMs: 3_600_000,
  });
  await vi.waitFor(() => expect(sampler.samples()).toHaveLength(1));
  const next = async (seconds = 10): Promise<ResourceSample> => {
    f.state.at += seconds * 1000;
    await sampler.tick();
    return sampler.samples().at(-1)!.sample;
  };
  return { sampler, next };
}

const session = (role: string, name: string, pid: number, extra: Record<string, unknown> = {}) => ({
  role,
  name,
  tmuxSession: name,
  tmuxWindow: name,
  paneId: '%1',
  pid,
  model: 'sonnet',
  permissionMode: 'default',
  startedAt: '2026-12-24T00:00:00.000Z',
  status: 'running',
  ...extra,
});

describe('the groups of a sample', () => {
  it('places processes in project, session and task; groups and other add up to the total', async () => {
    const fx = createFixture();
    const board = path.join(fx.root, '.ai-sdlc', 'dispatch');
    writeFileSync(
      path.join(board, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [
          session('planner', 'planner', 100),
          session('operator-dispatch', 'operator-dispatch', 200),
          session('executor', 'executor-alpha', 300),
          session('executor', 'ai-sdlc-executor-aisdlc-7', 310, { taskId: 'AISDLC-7' }),
          session('executor', 'executor-beta', 0),
        ],
      }),
    );
    writeFileSync(path.join(board, 'webhook.json'), JSON.stringify({ pid: 610, port: 8765 }));
    const secret = 'SECRETVALUE123';
    const listing = (cpu: string) =>
      [
        line(1, 0, 10, '0:01.00', '/sbin/launchd'),
        line(50, 1, 5, '0:00.00', `tmux new-session -c ${fx.root}/.worktrees/aisdlc-9`),
        line(100, 50, 100, cpu, 'claude'),
        line(101, 100, 20, '0:00.00', `node x.js --token ${secret}`),
        line(200, 50, 30, '0:00.00', 'claude'),
        line(300, 50, 40, '0:00.00', 'claude'),
        line(310, 50, 50, '0:00.00', 'claude'),
        line(311, 310, 60, '0:00.00', `API_KEY=${secret} node build.js`),
        line(400, 1, 70, '0:00.00', `node ${fx.root}/.worktrees/aisdlc-8/node_modules/vitest`),
        line(401, 400, 5, '0:00.00', 'node worker.js'),
        line(500, 50, 3, '0:00.00', `sh -c ${fx.root}/.worktrees/aisdlc-6/run.sh`),
        line(600, 1, 7, '0:00.00', `node cli-dispatch.mjs reconcile --watch --board-dir ${board}`),
        line(610, 1, 8, '0:00.00', `node cli-hierarchy.mjs webhook serve --board-dir ${board}`),
        line(620, 1, 9, '0:00.00', `node cli-hierarchy.mjs watchdog run --board-dir ${board}`),
        line(
          630,
          1,
          4,
          '0:00.00',
          `gh webhook forward --url http://127.0.0.1:8765/x --secret ${secret}`,
        ),
        line(700, 1, 11, '0:00.00', '/Applications/AI-SDLC.app/Contents/MacOS/ai-sdlc-desktop'),
        line(900, 1, 80, '0:00.00', 'node dist/main.js'),
        line(901, 900, 1, '0:00.00', '/bin/ps -axww'),
        line(950, 1, 12, '0:00.00', `node /elsewhere/.worktrees/aisdlc-5/x.js`),
      ].join('\n');

    const dir = logDir();
    const f = fake();
    f.state.listing = { pid: 500, stdout: listing('0:10.00') };
    const { sampler, next } = await started(
      [{ id: 'proj', root: fx.root }],
      f,
      createFileLog('control-service', { projectRoot: null }),
    );
    // 8 s of CPU in 10 s on 8 cores is 10 % of the host.
    f.state.listing = { pid: 600, stdout: listing('0:18.00') };
    f.state.host = { ...HOST, busy: 150, total: 1100 };
    const sample = await next();
    sampler.stop();

    const [name, disk, rows] = sample.projects![0]!;
    expect([name, disk]).toEqual(['proj', 100]);
    const by = (list: GroupRow[]) =>
      Object.fromEntries(list.map(([label, cpu, rss, n]) => [label, [cpu, rss, n]]));
    expect(by(rows)).toEqual({
      planner: [10, 120, 2],
      dispatch: [0, 30, 1],
      'executor:alpha': [0, 40, 1],
      'executor:AISDLC-7': [0, 110, 2],
      'executor:AISDLC-8': [0, 75, 2],
      'executor:AISDLC-6': [0, 3, 1],
      scheduler: [0, 7, 1],
      webhook: [0, 12, 2],
      watchdog: [0, 9, 1],
    });
    expect(by(sample.shared!)).toEqual({
      other: [0, 27, 3],
      desktop: [0, 11, 1],
      service: [0, 81, 2],
    });
    const all = [...rows, ...sample.shared!];
    expect(sample.total).toEqual([1, 2, 3].map((i) => all.reduce((n, r) => n + Number(r[i]), 0)));
    expect(sample.total![2]).toBe(sample.host!.procs);
    expect(sample.host).toEqual({
      load: [1.23, 2, 3],
      cores: 8,
      cpu: 50,
      memMb: 32768,
      availMb: 8192,
      swapMb: 1024,
      procs: 19,
      upSec: 5000,
    });
    expect(sample.launch).toEqual({ perSec: 10, sinceBootEst: 600 });
    expect(sample.top![0]).toEqual(['proj:planner', 'claude', 100, 10, 100]);

    // AC5: what is written and what is kept holds no command line and no environment value.
    const records = written(dir);
    expect(records).toHaveLength(2);
    for (const text of [...records, JSON.stringify(sampler.samples())]) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain(fx.root);
      expect(text).not.toContain('--');
    }
    expect(JSON.parse(records[1]!).attrs.sample.projects[0][2]).toHaveLength(9);
    expect(records.reduce((n, r) => n + Buffer.byteLength(r), 0) / records.length).toBeLessThan(
      1536,
    );
  });
});

describe('the launch rate', () => {
  it('is right across a wrap of the process id counter and resets when the host restarts', async () => {
    const f = fake();
    f.state.listing = { pid: 99_900, stdout: line(2, 1, 1, '0:00.00', 'a') };
    const { sampler, next } = await started([], f);
    f.state.listing = { ...f.state.listing, pid: 200 };
    // 99900 -> 99998 is 98 ids, 100 -> 200 is another 101 (the counter skips the low ids).
    expect((await next()).launch).toEqual({ perSec: 19.9, sinceBootEst: 99_900 + 199 });

    f.state.host = { ...HOST, upSec: 20 };
    f.state.listing = { ...f.state.listing, pid: 700 };
    expect((await next()).launch).toEqual({ perSec: null, sinceBootEst: 700 });
    f.state.host = { ...HOST, upSec: 30 };
    f.state.listing = { ...f.state.listing, pid: 800 };
    expect((await next()).launch).toEqual({ perSec: 10, sinceBootEst: 800 });
    sampler.stop();
  });

  it('reads the Linux counter', async () => {
    const f = fake({ platform: 'linux' });
    f.state.host = { ...HOST, forks: 1000 };
    const { sampler, next } = await started([], f);
    f.state.host = { ...HOST, upSec: 5010, forks: 1050 };
    expect((await next()).launch).toEqual({ perSec: 5, sinceBootEst: 1050 });
    sampler.stop();
  });
});

describe('a listing that fails or is slow', () => {
  it('is recorded with its error, and is marked when slow', async () => {
    const f = fake();
    f.state.listing = { pid: 1, stdout: '', error: 'ps timed out' };
    const dir = logDir();
    const { sampler, next } = await started(
      [{ id: 'p', root: '/nowhere' }],
      f,
      createFileLog('control-service', { projectRoot: null }),
    );
    const failed = await next();
    expect(failed.error).toBe('ps timed out');
    expect(failed.host!.procs).toBeNull();
    expect(failed.total).toBeUndefined();
    expect(failed.projects).toEqual([['p', 100, []]]);
    const last = JSON.parse(written(dir).at(-1)!);
    expect([last.level, last.attrs.sample.error]).toEqual(['warn', 'ps timed out']);

    f.system.list = async () => {
      f.state.at += 3000;
      return { pid: 2, stdout: line(2, 1, 1, '0:00.00', 'a') };
    };
    expect((await next()).ps).toEqual({ ms: 3000, slow: true });
    f.system.list = async () => ({ pid: 3, stdout: '' });
    expect((await next()).error).toBe('ps listed no process');
    f.system.host = async () => {
      throw Object.assign(new Error('no'), { code: 'EPERM' });
    };
    expect((await next()).error).toBe('sample failed: EPERM');
    sampler.stop();
    await sampler.tick();
    expect(sampler.samples()).toHaveLength(5);
  });

  it('is never overlapped', async () => {
    let calls = 0;
    let release!: () => void;
    const f = fake({
      list: () => {
        calls++;
        return new Promise((resolve) => {
          release = () => resolve({ pid: 2, stdout: line(2, 1, 1, '0:00.00', 'a') });
        });
      },
    });
    const sampler = startSampler(silent, () => [], { system: f.system, intervalMs: 5 });
    await vi.waitFor(() => expect(sampler.samples().length).toBeGreaterThan(2));
    expect(calls).toBe(1);
    expect(sampler.samples()[0]!.sample.error).toBe('the previous sample still runs');
    release();
    sampler.stop();
  });

  it('keeps one hour', async () => {
    const f = fake();
    const { sampler, next } = await started([], f);
    for (let i = 0; i < SAMPLES_KEPT + 5; i++) await next();
    expect(sampler.samples()).toHaveLength(SAMPLES_KEPT);
    sampler.stop();
  });
});

describe('the running service', () => {
  it('writes samples with every field while no client is connected', async () => {
    const dir = logDir();
    const fx = createFixture();
    const service = await startControlService({
      projectRoot: fx.root,
      projectId: 'proj',
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      sampler: { intervalMs: 300 },
    });
    await vi.waitFor(() => expect(written(dir).length).toBeGreaterThanOrEqual(3), {
      timeout: 20_000,
    });
    const sample = service.samples().at(-1)!.sample;
    await service.close();
    expect(sample.error).toBeUndefined();
    const { host } = sample;
    expect(host!.load).toHaveLength(3);
    for (const n of [host!.cores, host!.memMb, host!.availMb, host!.procs, host!.upSec]) {
      expect(n).toBeGreaterThan(0);
    }
    expect(host!.cpu).not.toBeNull();
    expect(host!.swapMb).not.toBeNull();
    expect(sample.launch!.sinceBootEst).toBeGreaterThan(0);
    expect(sample.projects![0]![1]).toBeGreaterThan(0);
    expect(sample.shared!.map((r) => r[0])).toContain('service');
    expect(sample.total![2]).toBe(host!.procs);
    const record = JSON.parse(written(dir).at(-1)!);
    expect(record.attrs.sample.total).toHaveLength(3);
  });
});

describe('the readers', () => {
  it('read times, names, swap and labels', () => {
    expect(parseCpuTime('2-01:02:03')).toBe(2 * 86_400 + 3723);
    expect(parseCpuTime('1:02.50')).toBe(62.5);
    expect(programName('-zsh')).toBe('zsh');
    expect(programName('PASSWORD=abc run')).toBe('?');
    expect(programName('')).toBe('?');
    expect(projectLabel('_my/proj')).toBe('my-proj');
    expect(projectLabel('__')).toBe('project');
    expect(parseSwapUsage('total = 2.00G  used = 1.50G  free = 1M')).toBe(1.5 * 1024 ** 3);
    expect(parseSwapUsage('')).toBeNull();
    expect(parseSwapInfo('SwapTotal:  10 kB\nSwapFree:   4 kB\n')).toBe(6 * 1024);
    expect(parseSwapInfo('')).toBeNull();
  });

  it('reports a volume it cannot read as unknown', async () => {
    expect(await systemSampler.diskFree('/no/such/folder')).toBeNull();
  });
});
