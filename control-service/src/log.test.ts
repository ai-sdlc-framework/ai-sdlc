import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { startControlService } from './server.js';

const dir = mkdtempSync(path.join(tmpdir(), 'control-log-'));
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
  removeTmpDirs();
});

interface Line {
  msg: string;
  component: string;
  project?: string;
}

const lines = (): Line[] =>
  // The same folder takes the records of any pipeline-cli command the service runs.
  readdirSync(dir)
    .filter((n) => n.startsWith('control-service-'))
    .flatMap((n) =>
      readFileSync(path.join(dir, n), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Line),
    );

const settle = (ws: WebSocket): Promise<void> =>
  new Promise((resolve) => {
    ws.once('open', () => resolve());
    ws.once('error', () => resolve());
  });

describe('the control service log', () => {
  it('records start, connections, refusals, requests and shutdown, never the token', async () => {
    vi.stubEnv('AI_SDLC_LOG_DIR', dir);
    vi.stubEnv('AI_SDLC_LOG_LEVEL', 'debug');
    const fx = createFixture();
    const service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
    });
    const url = `ws://127.0.0.1:${service.address.port}`;
    await settle(new WebSocket(url, { headers: { Authorization: 'Bearer wrong' } }));
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${service.token}` } });
    await settle(ws);
    const answered = new Promise((resolve) => ws.once('message', resolve));
    ws.send(JSON.stringify({ kind: 'request', id: 1, call: 'meta', params: {} }));
    await answered;
    ws.close();
    await vi.waitFor(() => expect(lines().map((l) => l.msg)).toContain('client disconnected'));
    await service.close();

    const all = lines();
    expect(all.map((l) => l.msg)).toEqual(
      expect.arrayContaining([
        'service started',
        'connection refused',
        'client connected',
        'request',
        'service stopping',
      ]),
    );
    expect(all.every((l) => l.component === 'control-service')).toBe(true);
    expect(all.find((l) => l.msg === 'request')!.project).toBeDefined();
    expect(all.find((l) => l.msg === 'client connected')!.project).toBeUndefined();
    expect(JSON.stringify(all)).not.toContain(service.token);
  });
});
