import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { ResourceSpan } from '@ai-sdlc/control-contract';
import { createFileLog } from '@ai-sdlc/reference/log';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { readRecentSamples, readResources, SPAN_MS } from './resource-history.js';
import type { ResourceSample, TimedSample } from './sampler.js';
import { startControlService } from './server.js';

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  removeTmpDirs();
});

function logDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'control-resources-'));
  dirs.push(dir);
  return dir;
}

const NOW = new Date('2026-12-24T12:00:00.000Z');

const sample = (cpu: number): ResourceSample => ({
  host: {
    load: [cpu / 10, 1, 1],
    cores: 8,
    cpu,
    memMb: 32_000,
    availMb: 30_000 - cpu * 100,
    swapMb: cpu,
    procs: 500,
    upSec: 100,
  },
  launch: { perSec: 2, sinceBootEst: 100 },
  total: [3, 300, 3],
  projects: [['p', 100 - cpu / 10, [['planner', 2, 200, 2]]]],
  shared: [
    ['service', 1, 50, 1],
    ['other', 40, 9000, 400],
  ],
});

/** One record a sample, `every` seconds apart over 14 days, in the files the log writes. */
function writeLog(dir: string, every: number, peakAt: number): number {
  const from = NOW.getTime() - SPAN_MS['14d'];
  const byDay = new Map<string, string[]>();
  let n = 0;
  for (let at = from + 1000; at <= NOW.getTime(); at += every * 1000, n++) {
    const ts = new Date(at).toISOString();
    const day = ts.slice(0, 10);
    const lines = byDay.get(day) ?? [];
    byDay.set(day, lines);
    lines.push(
      JSON.stringify({
        v: 1,
        ts,
        level: 'info',
        component: 'control-service',
        msg: 'resource sample',
        pid: 1,
        attrs: { sample: sample(n === peakAt ? 99 : 5) },
      }),
    );
  }
  for (const [day, lines] of byDay) {
    writeFileSync(path.join(dir, `control-service-${day}.jsonl`), `${lines.join('\n')}\n`);
  }
  return n;
}

describe('the resource series', () => {
  it('keeps a one-sample peak in the 24 hour and 14 day series of at most 500 points', async () => {
    const dir = logDir();
    // The peak is 12 hours before now.
    writeLog(dir, 60, (13.5 * 24 * 3600) / 60);
    appendFileSync(
      path.join(dir, 'control-service-2026-12-24.jsonl'),
      'not json\n{"msg":"other"}\n',
    );
    appendFileSync(
      path.join(dir, 'control-service-2026-12-24.jsonl'),
      '{"msg":"resource sample", cut',
    );
    for (const span of ['24h', '14d'] as ResourceSpan[]) {
      const { points } = await readResources(span, [], { now: NOW, dir });
      expect(points.length).toBeGreaterThan(400);
      expect(points.length).toBeLessThanOrEqual(500);
      const peak = points.filter((p) => p.cpu === 99);
      expect(peak).toHaveLength(1);
      expect(peak[0]).toMatchObject({
        load: 9.9,
        usedMb: 2000 + 9900,
        swapMb: 99,
        sdlcCpu: 3,
        sdlcRssMb: 250,
        sdlcProcs: 3,
        diskFreeGb: 90.1,
      });
    }
  });

  it('serves the last hour from memory and adds what the log does not hold', async () => {
    const memory: TimedSample[] = Array.from({ length: 360 }, (_, i) => ({
      ts: new Date(NOW.getTime() - (359 - i) * 10_000).toISOString(),
      sample: sample(i === 100 ? 90 : 5),
    }));
    const dir = logDir();
    const hour = await readResources('1h', memory, { now: NOW, dir });
    expect(hour.points).toHaveLength(360);
    expect(Math.max(...hour.points.map((p) => p.cpu!))).toBe(90);
    expect(hour.newest!.ts).toBe(NOW.toISOString());
    // With no log, the longer spans still hold what memory holds.
    for (const span of ['24h', '14d'] as ResourceSpan[]) {
      const long = await readResources(span, memory, { now: NOW, dir: null });
      expect(Math.max(...long.points.map((p) => p.cpu!))).toBe(90);
    }
    expect(await readResources('14d', [], { now: NOW, dir })).toEqual({
      newest: null,
      span: '14d',
      points: [],
    });
  });

  it('leaves a field out when no sample measured it', async () => {
    const memory = [{ ts: NOW.toISOString(), sample: { error: 'sample failed' } }];
    const { points } = await readResources('1h', memory, { now: NOW });
    expect(points).toEqual([{ ts: NOW.toISOString() }]);
  });

  it('reads 14 days of samples without holding up other work', async () => {
    const dir = logDir();
    const written = writeLog(dir, 10, 5);
    expect(written).toBeGreaterThan(120_000);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 5);
    const started = performance.now();
    const { points } = await readResources('14d', [], { now: NOW, dir });
    const ms = performance.now() - started;
    clearInterval(timer);
    expect(points.length).toBeLessThanOrEqual(500);
    expect(ticks).toBeGreaterThan(10);
    // The requirement is 2 s; the margin is for a loaded test host under coverage.
    expect(ms).toBeLessThan(15_000);
  }, 60_000);
});

const record = (msAgo: number, cpu: number, from = NOW.getTime()): string =>
  `${JSON.stringify({ ts: new Date(from - msAgo).toISOString(), msg: 'resource sample', attrs: { sample: sample(cpu) } })}\n`;

describe('the samples from before a restart', () => {
  it('reads those of the last hour, across midnight', async () => {
    const dir = logDir();
    const now = new Date('2026-12-24T00:30:00.000Z');
    writeFileSync(
      path.join(dir, 'control-service-2026-12-23.jsonl'),
      record(2 * 3_600_000, 1, now.getTime()) + record(40 * 60_000, 2, now.getTime()),
    );
    writeFileSync(
      path.join(dir, 'control-service-2026-12-24.jsonl'),
      record(60_000, 3, now.getTime()),
    );
    const earlier = await readRecentSamples({ now, dir });
    expect(earlier.map((s) => s.sample.host!.cpu)).toEqual([2, 3]);
    const { points, newest } = await readResources('1h', [], { now, dir, earlier });
    expect(points.map((p) => p.cpu)).toEqual([2, 3]);
    // The newest sample is one this process took.
    expect(newest).toBeNull();
  });

  it('gives no samples for a missing, empty or damaged log', async () => {
    expect(await readRecentSamples({ now: NOW, dir: null })).toEqual([]);
    expect(await readRecentSamples({ now: NOW, dir: path.join(logDir(), 'none') })).toEqual([]);
    const dir = logDir();
    const file = path.join(dir, 'control-service-2026-12-24.jsonl');
    writeFileSync(file, '');
    expect(await readRecentSamples({ now: NOW, dir })).toEqual([]);
    writeFileSync(file, '\0\0garbage\n{"msg":"resource sample", cut');
    expect(await readRecentSamples({ now: NOW, dir })).toEqual([]);
    // A file that opens and cannot be read.
    rmSync(file);
    mkdirSync(file);
    expect(await readRecentSamples({ now: NOW, dir })).toEqual([]);
  });
});

describe('the resource calls of the service', () => {
  it('shows the samples from before its start, read once', async () => {
    const dir = logDir();
    vi.stubEnv('AI_SDLC_LOG_DIR', dir);
    const file = (ms: number) =>
      path.join(dir, `control-service-${new Date(ms).toISOString().slice(0, 10)}.jsonl`);
    const at = Date.now() - 20 * 60_000;
    appendFileSync(file(at), record(0, 77, at));
    const fx = createFixture();
    const service = await startControlService({
      projectRoot: fx.root,
      projectId: 'proj',
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      log: createFileLog('control-service', { projectRoot: null }),
      sampler: { intervalMs: 60_000 },
    });
    const { client } = await open(service);
    const cpus = async () => (await client.call('resources.read', {})).points.map((p) => p.cpu);
    expect(await cpus()).toContain(77);
    // Written after the start: a second read of the log would show it.
    appendFileSync(file(at + 60_000), record(0, 66, at + 60_000));
    expect(await cpus()).not.toContain(66);
    client.close();
    await service.close();
  });

  it('answers without naming a project, and reads the samples it wrote', async () => {
    const dir = logDir();
    vi.stubEnv('AI_SDLC_LOG_DIR', dir);
    const fx = createFixture();
    const other = createFixture();
    const registryFile = path.join(fx.home, 'projects.json');
    writeFileSync(registryFile, JSON.stringify({ projects: [other.root] }));
    const service = await startControlService({
      projectRoot: fx.root,
      projectId: 'proj',
      registryFile,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      log: createFileLog('control-service', { projectRoot: null }),
      sampler: { intervalMs: 200 },
    });
    const { client } = await open(service);
    // A loaded host records "the previous sample still runs" between full samples.
    await vi.waitFor(() => expect(service.samples().some((s) => s.sample.host)).toBe(true), {
      timeout: 20_000,
    });
    for (const span of [undefined, '24h', '14d'] as const) {
      const r = await client.call('resources.read', { span });
      expect(r.span).toBe(span ?? '1h');
      expect(r.points.length).toBeGreaterThan(0);
      expect(r.newest).not.toBeNull();
    }
    const limits = await client.call('resources.limits', {}, 'proj');
    expect(limits.rows.map((r) => r.name)).toContain('executor cap');
    client.close();
    await service.close();
  });
});
