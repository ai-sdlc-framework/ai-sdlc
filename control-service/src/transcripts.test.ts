import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { HOST_WARNINGS_FILE, type TranscriptStatus } from '@ai-sdlc/pipeline-cli/hierarchy';
import type { FileLog } from '@ai-sdlc/reference/log';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, type Fixture } from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';
import { createWarningMonitor, type WarningSystem } from './warnings.js';

const GB = 1024 ** 3;
const toClose: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (toClose.length) await toClose.pop()!();
});
afterAll(() => removeTmpDirs());

const settingsFile = (fx: Fixture) => path.join(fx.home, '.claude', 'settings.json');
const sizeFile = (fx: Fixture) => path.join(fx.home, '.ai-sdlc', 'transcripts', 'size.json');

function withTranscripts(settings: string): Fixture {
  const fx = createFixture();
  mkdirSync(path.join(fx.home, '.claude', 'projects', 'proj'), { recursive: true });
  writeFileSync(path.join(fx.home, '.claude', 'projects', 'proj', 'a.jsonl'), 'x'.repeat(5000));
  writeFileSync(settingsFile(fx), settings);
  return fx;
}

async function start(fx: Fixture): Promise<{ service: ControlService; client: Client }> {
  const service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    operator: 'operator:t',
    sampler: { intervalMs: 50 },
  });
  const o = await open(service);
  await o.client.connect();
  toClose.push(async () => {
    o.ws.close();
    await service.close();
  });
  return { service, client: o.client };
}
type Client = Awaited<ReturnType<typeof open>>['client'];

describe('transcripts calls (AISDLC-1815)', () => {
  it('measures away from the request and reads the stored figures', async () => {
    const fx = withTranscripts('{"model":"opus"}');
    const { client } = await start(fx);
    await expect.poll(() => existsSync(sizeFile(fx)), { timeout: 30_000 }).toBe(true);
    expect(await client.call('transcripts.read', {})).toMatchObject({
      days: 30,
      daysIsDefault: true,
      limitGb: 60,
      files: 1,
    });
  });

  it('does not measure again within the hour', async () => {
    const fx = withTranscripts('{}');
    mkdirSync(path.dirname(sizeFile(fx)), { recursive: true });
    const stored = {
      measuredAt: new Date().toISOString(),
      bytes: 7,
      files: 9,
      growthBytesPerDay: 1,
      ages: [],
    };
    writeFileSync(sizeFile(fx), JSON.stringify(stored));
    const { client, service } = await start(fx);
    await expect.poll(() => service.samples().length, { timeout: 30_000 }).toBeGreaterThan(1);
    expect(await client.call('transcripts.read', {})).toMatchObject({ bytes: 7, files: 9 });
  });

  it('saves the one key, confirms a lower number and refuses bad values', async () => {
    const fx = withTranscripts('{"model":"opus","cleanupPeriodDays":90}');
    const { client } = await start(fx);
    await expect.poll(() => existsSync(sizeFile(fx)), { timeout: 30_000 }).toBe(true);

    for (const bad of [0, -1, 1.5, 366, 'ninety']) {
      await expect(
        client.call('transcripts.set', { cleanupPeriodDays: bad as number }),
      ).rejects.toMatchObject({ code: 'invalid-params' });
    }
    expect(await client.call('transcripts.set', { cleanupPeriodDays: 7 })).toMatchObject({
      ok: false,
      confirm: { files: 0, bytes: 0 },
    });
    expect(readFileSync(settingsFile(fx), 'utf8')).toContain('"cleanupPeriodDays":90');
    expect(
      await client.call('transcripts.set', { cleanupPeriodDays: 7, confirmLower: true }),
    ).toEqual({ ok: true });
    expect(await client.call('transcripts.set', { limitGb: 80 })).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(settingsFile(fx), 'utf8'))).toEqual({
      model: 'opus',
      cleanupPeriodDays: 7,
    });
    expect(await client.call('transcripts.read', {})).toMatchObject({ days: 7, limitGb: 80 });

    writeFileSync(settingsFile(fx), '{ broken');
    expect(await client.call('transcripts.set', { cleanupPeriodDays: 90 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('not valid JSON'),
    });
    expect(readFileSync(settingsFile(fx), 'utf8')).toBe('{ broken');
  });

  // The hook rule `control-service-access` keeps an executor from the token and the connection.
  it('refuses a caller without the token, so the write is not reached', async () => {
    const fx = withTranscripts('{}');
    const { service } = await start(fx);
    const status = await new Promise<number | undefined>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${service.address.port}`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      ws.on('open', () => resolve(101));
      ws.on('error', () => undefined);
    });
    expect(status).toBe(401);
    expect(readFileSync(settingsFile(fx), 'utf8')).toBe('{}');
  });
});

describe('transcript warning (AISDLC-1815)', () => {
  const silent: FileLog = { debug() {}, info() {}, warn() {}, error() {} };
  const system: WarningSystem = {
    platform: 'linux',
    diskFreePercent: async () => null,
    launchJobs: async () => null,
    lastRun: () => undefined,
  };

  it('is open at 80 percent or when the expected size is over, and closes when neither is', async () => {
    const fx = createFixture();
    let figures: Partial<TranscriptStatus> = {};
    const monitor = createWarningMonitor({
      file: path.join(path.dirname(fx.tokenFile), HOST_WARNINGS_FILE),
      log: silent,
      projects: () => [],
      system,
      transcripts: () => ({ limitGb: 10, days: 180, ...figures }) as TranscriptStatus,
    });
    const check = async (bytes: number | null, expected: number | null) => {
      figures = {
        bytes: bytes === null ? null : bytes * GB,
        expectedBytes: expected === null ? null : expected * GB,
      };
      await monitor.check({});
      return monitor.open().find((w) => w.id === 'transcripts');
    };
    expect(await check(7.9, 9)).toBeUndefined();
    expect((await check(8, 9))?.what).toContain('near their size limit');
    // Not measured: nothing changes.
    expect(await check(null, null)).toBeDefined();
    expect(await check(1, 10)).toBeUndefined();
    const over = await check(1, 11);
    expect(over?.what).toContain('expected to pass');
    expect(over?.value).toBe('1.0 GB now, 11.0 GB expected at 180 days');
    expect(await check(1, null)).toBeUndefined();
  });
});
