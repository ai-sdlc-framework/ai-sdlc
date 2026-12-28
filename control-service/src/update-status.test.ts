import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { readServiceState } from '@ai-sdlc/pipeline-cli/control-registry';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { startControlService } from './server.js';
import { defaultSeam, type WriteSeam } from './writes.js';

afterAll(removeTmpDirs);

describe('the running build and the restart for a new one (AISDLC-1768)', () => {
  it('records and reports the running commit', async () => {
    const fx = createFixture();
    const infoFile = path.join(fx.home, 'build-info.json');
    writeFileSync(infoFile, JSON.stringify({ commit: 'abc', builtAt: 'now' }));
    const service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      build: { infoFile, checkout: fx.root },
    });
    const { client, ws } = await open(service);
    await client.connect();
    expect(await client.call('update.status', {})).toMatchObject({
      running: 'abc',
      behind: false,
      build: { status: 'none' },
    });
    const state = path.join(path.dirname(fx.tokenFile), 'control-service.json');
    expect(readServiceState(state)).toMatchObject({ commit: 'abc', builtAt: 'now' });
    ws.close();
    await service.close();
  });

  it('answers a write in progress before the drain ends, and refuses a new one', async () => {
    const fx = createFixture();
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    const launch = vi.fn(async () => {
      await held;
      return { ok: true as const };
    });
    const seam: WriteSeam = defaultSeam;
    const service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      seam,
      launch,
      platform: 'darwin',
      tmuxSocket: null,
    });
    const { client, ws } = await open(service);
    await client.connect();
    let answered = false;
    const write = client
      .call('worktrees.openInEditor', { worktree: fx.worktree })
      .then((r) => ((answered = true), r));
    // A read is answered after the write was taken, so the write is in progress.
    await client.call('meta', {});
    let drained = false;
    const drain = service.drain().then(() => (drained = true));
    await expect(client.call('worktrees.openInEditor', { worktree: fx.worktree })).rejects.toThrow(
      'restarting',
    );
    await client.call('meta', {});
    expect(drained).toBe(false);
    release();
    await drain;
    await write;
    expect(answered).toBe(true);
    ws.close();
    await service.close();
  });
});

describe('a service from a release archive (AISDLC-1848)', () => {
  it('follows nothing and reports no records a checkout left behind', async () => {
    const fx = createFixture();
    const configDir = path.dirname(fx.tokenFile);
    mkdirSync(path.join(configDir, 'update'), { recursive: true });
    writeFileSync(
      path.join(configDir, 'update', 'state.json'),
      JSON.stringify({
        root: '/gone',
        built: {},
        lastBuild: { status: 'failed', commit: 'abc', at: 'now' },
      }),
    );
    const service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      // No build record and no `.git`: what an unpacked archive looks like.
      build: { infoFile: path.join(fx.home, 'build-info.json'), checkout: fx.home },
    });
    const { client, ws } = await open(service);
    await client.connect();
    expect(await client.call('update.status', {})).toEqual({
      behind: false,
      autoUpdate: true,
      build: { status: 'none' },
      newerBuildWaiting: false,
    });
    ws.close();
    await service.close();
  });
});
