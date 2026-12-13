import { request } from 'node:http';
import { statSync, readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { SUBPROTOCOL } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, type Fixture } from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';
import { generateToken, tokenMatches } from './token.js';

let fx: Fixture;
const started: ControlService[] = [];

beforeAll(() => {
  fx = createFixture();
  return () => removeTmpDirs();
});
afterEach(async () => {
  while (started.length) await started.pop()!.close();
});

async function start(): Promise<ControlService> {
  const s = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
  });
  started.push(s);
  return s;
}

/** The raw upgrade, to read the status line the service answers with. */
function upgradeStatus(
  service: ControlService,
  headers: Record<string, string>,
): Promise<number | 'upgraded'> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port: service.address.port,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        ...headers,
      },
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve('upgraded');
    });
    req.on('error', reject);
    req.end();
  });
}

describe('access rules (AC4)', () => {
  it('refuses a connection that presents no token, before any call is served', async () => {
    const s = await start();
    await expect(open(s, { token: null })).rejects.toThrow(/HTTP 401/);
  });

  it('refuses a wrong token, also when it differs only in its last character', async () => {
    const s = await start();
    await expect(open(s, { token: generateToken() })).rejects.toThrow(/HTTP 401/);
    await expect(open(s, { token: `${s.token.slice(0, -1)}x` })).rejects.toThrow(/HTTP 401/);
    await expect(open(s, { token: '' })).rejects.toThrow(/HTTP 401/);
  });

  it('refuses a Host header that is not the loopback address, with a valid token', async () => {
    const s = await start();
    const auth = { Authorization: `Bearer ${s.token}` };
    expect(await upgradeStatus(s, { ...auth, Host: `localhost:${s.address.port}` })).toBe(403);
    expect(await upgradeStatus(s, { ...auth, Host: 'evil.example:80' })).toBe(403);
    expect(await upgradeStatus(s, { ...auth, Host: '127.0.0.1' })).toBe(403);
    expect(await upgradeStatus(s, { ...auth, Host: `127.0.0.1:${s.address.port + 1}` })).toBe(403);
    expect(await upgradeStatus(s, { ...auth, Host: `127.0.0.1:${s.address.port}` })).toBe(
      'upgraded',
    );
  });

  it('accepts the token as a Bearer header and as a subprotocol entry, and never echoes the token', async () => {
    const s = await start();
    const a = await open(s);
    expect((await a.client.connect()).project).toBe(s.projectId);
    a.ws.close();
    const b = await open(s, { viaSubprotocol: true });
    expect(b.ws.protocol).toBe(SUBPROTOCOL);
    expect((await b.client.connect()).project).toBe(s.projectId);
    b.ws.close();
  });

  it('refuses a token that is only a prefix match and a malformed Authorization header', async () => {
    const s = await start();
    expect(await upgradeStatus(s, { Authorization: `Bearer ${s.token}extra` })).toBe(401);
    expect(await upgradeStatus(s, { Authorization: `Basic ${s.token}` })).toBe(401);
    expect(await upgradeStatus(s, { Authorization: `Bearer ${s.token} ${s.token}` })).toBe(401);
  });

  it('has no route that needs no token: every plain request is refused or told to upgrade', async () => {
    const s = await start();
    const status = (headers: Record<string, string>, path = '/') =>
      new Promise<number>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: s.address.port, path, headers }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
    expect(await status({})).toBe(401);
    expect(await status({}, '/health')).toBe(401);
    expect(await status({ Authorization: 'Bearer nope' }, '/token')).toBe(401);
    expect(await status({ Authorization: `Bearer ${s.token}`, Host: 'evil.example' })).toBe(403);
    expect(await status({ Authorization: `Bearer ${s.token}` }, '/anything')).toBe(426);
  });

  it('binds to the loopback address only', async () => {
    const s = await start();
    expect(s.address.address).toBe('127.0.0.1');
    const net = await import('node:net');
    const probe = await new Promise<string>((resolve) => {
      const sock = net.connect({ host: '::1', port: s.address.port });
      sock.once('connect', () => {
        sock.destroy();
        resolve('connected');
      });
      sock.once('error', () => resolve('refused'));
    });
    expect(probe).toBe('refused');
  });

  it('compares tokens without reading their length or content from the result', () => {
    const t = generateToken();
    expect(tokenMatches(t, t)).toBe(true);
    expect(tokenMatches(`${t}x`, t)).toBe(false);
    expect(tokenMatches(t.slice(1), t)).toBe(false);
    expect(tokenMatches(undefined, t)).toBe(false);
    expect(tokenMatches('', t)).toBe(false);
  });
});

describe('token file (AC5)', () => {
  it('is created with mode 0600 in a 0700 directory and holds a different token after a restart', async () => {
    const first = await start();
    const mode = (p: string) => statSync(p).mode & 0o777;
    expect(mode(first.tokenFile)).toBe(0o600);
    expect(mode(fx.tokenFile.replace(/\/token$/, ''))).toBe(0o700);
    const t1 = readFileSync(first.tokenFile, 'utf8').trim();
    expect(t1).toBe(first.token);
    await first.close();
    started.length = 0;

    const second = await start();
    const t2 = readFileSync(second.tokenFile, 'utf8').trim();
    expect(t2).toBe(second.token);
    expect(t2).not.toBe(t1);
    expect(mode(second.tokenFile)).toBe(0o600);
    // The old token no longer opens a connection.
    await expect(open(second, { token: t1 })).rejects.toThrow(/HTTP 401/);
  });

  it('narrows a token file that was left readable by others', async () => {
    const { chmodSync, writeFileSync } = await import('node:fs');
    writeFileSync(fx.tokenFile, 'old\n');
    chmodSync(fx.tokenFile, 0o644);
    const s = await start();
    expect(statSync(s.tokenFile).mode & 0o777).toBe(0o600);
  });
});

describe('protocol hygiene', () => {
  it('answers a malformed, binary, unknown and invalid frame with an error, not a crash', async () => {
    const s = await start();
    const { ws } = await open(s);
    const next = () =>
      new Promise<{ ok: boolean; error?: { code: string } }>((resolve) =>
        ws.once('message', (d) => resolve(JSON.parse(d.toString()))),
      );
    ws.send('not json');
    expect((await next()).error?.code).toBe('bad-request');
    ws.send(JSON.stringify({ kind: 'request', id: 1 }));
    expect((await next()).error?.code).toBe('bad-request');
    ws.send(JSON.stringify({ kind: 'request', id: 1, call: 'decisions.answer', params: {} }));
    expect((await next()).error?.code).toBe('unknown-call');
    ws.send(JSON.stringify({ kind: 'request', id: 2, call: 'rfcs.show', params: {} }));
    expect((await next()).error?.code).toBe('invalid-params');
    ws.send(Buffer.from([1, 2, 3]));
    expect((await next()).error?.code).toBe('bad-request');
    ws.close();
  });

  it('closes a connection that sends a frame over the request limit', async () => {
    const s = await start();
    const { ws } = await open(s);
    const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
    ws.send('x'.repeat(70 * 1024));
    expect(await closed).toBe(1009);
  });

  it('does not offer the token subprotocol back', async () => {
    const s = await start();
    const ws = new WebSocket(`ws://127.0.0.1:${s.address.port}`, [`token.${s.token}`]);
    const outcome = await new Promise<string>((resolve) => {
      ws.once('open', () => resolve('open'));
      ws.once('error', () => resolve('error'));
    });
    // Offered only the token entry, the server selects no subprotocol and the client refuses.
    expect(ws.protocol).toBe('');
    expect(['open', 'error']).toContain(outcome);
    ws.terminate();
  });
});
