import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { callNames, createControlClient } from '@ai-sdlc/control-contract';
import { transportOf } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, snapshot, type Fixture } from './__test-helpers/fixture.js';
import { requestsFor } from './__test-helpers/requests.js';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

let fx: Fixture;
beforeAll(() => {
  fx = createFixture();
});
afterAll(() => removeTmpDirs());

describe('the service process changes no file under the project (AC8)', () => {
  it('serves every read call once from a separate process and leaves the tree as it was', async () => {
    expect(
      existsSync(MAIN),
      'run the build first: pnpm --filter @ai-sdlc/control-service build',
    ).toBe(true);
    const before = {
      project: snapshot(fx.root),
      home: snapshot(fx.home),
      worktree: snapshot(path.dirname(fx.worktree)),
    };

    const child = spawn(
      process.execPath,
      [MAIN, '--project', fx.root, '--port', '0', '--token-file', fx.tokenFile],
      { env: { PATH: process.env.PATH, HOME: fx.home }, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const exited = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
    const first = await new Promise<string>((resolve, reject) => {
      child.stdout.once('data', (d) => resolve(d.toString()));
      child.once('error', reject);
    });
    const { listening } = JSON.parse(first) as { listening: { port: number; address: string } };
    expect(listening.address).toBe('127.0.0.1');
    const token = readFileSync(fx.tokenFile, 'utf8').trim();

    const ws = new WebSocket(`ws://127.0.0.1:${listening.port}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    const client = createControlClient(transportOf(ws));
    await client.connect();
    const requests = requestsFor(fx);
    for (const name of callNames) {
      await client.call(name, requests[name] as never);
    }
    ws.close();
    child.kill('SIGTERM');
    expect(await exited).toBe(0);

    expect(snapshot(fx.root)).toEqual(before.project);
    expect(snapshot(fx.home)).toEqual(before.home);
    expect(snapshot(path.dirname(fx.worktree))).toEqual(before.worktree);
  });

  it('prints usage and exits 2 without a project', async () => {
    const child = spawn(process.execPath, [MAIN], { stdio: ['ignore', 'pipe', 'pipe'] });
    const code = await new Promise<number | null>((resolve) =>
      child.once('exit', (c) => resolve(c)),
    );
    expect(code).toBe(2);
  });
});
