/**
 * `scripts/seeded-app.mjs` (AISDLC-1856) starts and stops the seeded app, and reaches neither the
 * real control service nor the tmux server of the person who runs it.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION } from '../scripts/typing-sandbox.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

interface Started {
  url: string;
  dir: string;
  servicePort: number;
  tmuxSocket: string;
}

let child: ChildProcess;
let app: Started;

/** The stand-in for the Tauri core, asked for as a browser does from a page of `site`. */
const fetchCore = (site?: string) =>
  fetch(`${app.url}__core.js`, { headers: site ? { 'sec-fetch-site': site } : {} });

const tmux = (...args: string[]) =>
  spawnSync('tmux', ['-S', app.tmuxSocket, ...args], { encoding: 'utf8' });

beforeAll(async () => {
  // A caller's tmux server must not be the one the app uses.
  child = spawn(process.execPath, [join(ROOT, 'scripts', 'seeded-app.mjs')], {
    env: { ...process.env, TMUX: '/nonexistent/socket,1,0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  app = await new Promise<Started>((done, fail) => {
    let out = '';
    child.stdout!.on('data', (chunk) => {
      out += chunk;
      if (out.includes('\n')) done(JSON.parse(out) as Started);
    });
    child.once('exit', (code) => fail(new Error(`seeded app exited ${code}`)));
  });
});

afterAll(() => {
  child?.kill('SIGTERM');
});

describe('the seeded app', () => {
  it('serves the built page with the stand-in for the Tauri core', async () => {
    const page = await (await fetch(app.url)).text();
    expect(page).toContain('<script src="/__core.js"></script>');
  });

  it('gives the token to no other site', async () => {
    for (const site of ['cross-site', 'same-site', 'none', undefined]) {
      const res = await fetchCore(site);
      expect(res.status, String(site)).toBe(403);
      expect(await res.text()).toBe('');
    }
    const own = await fetchCore('same-origin');
    expect(own.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect((await fetch(app.url)).headers.get('x-frame-options')).toBe('DENY');
  });

  it('uses a private control service', async () => {
    const core = await (await fetchCore('same-origin')).text();
    const token = readFileSync(
      join(app.dir, 'config', 'ai-sdlc', 'control-service.token'),
      'utf8',
    ).trim();
    expect(core).toContain(JSON.stringify(token));
    expect(core).toContain(`to.port = '${app.servicePort}'`);
    const { DEFAULT_PORT } = await import('@ai-sdlc/control-contract');
    expect(app.servicePort).not.toBe(DEFAULT_PORT);
  });

  it('uses a private tmux socket with the seeded session', () => {
    expect(app.tmuxSocket.startsWith(`${app.dir}/`)).toBe(true);
    expect(tmux('has-session', '-t', `=${SESSION}`).status).toBe(0);
  });

  it('gives its programs a HOME of its own and a stub for each program that starts an agent', () => {
    const value = (name: string) =>
      tmux('show-environment', '-g', name)
        .stdout.trim()
        .slice(name.length + 1);
    const home = value('HOME');
    expect(home).not.toBe(process.env.HOME);
    expect(value('PATH').split(delimiter)[0]).toBe(join(home, 'bin'));
    expect(spawnSync(join(home, 'bin', 'claude')).status).toBe(1);
  });

  it('removes everything when stopped', async () => {
    const exited = once(child, 'exit');
    child.kill('SIGINT');
    expect((await exited)[0]).toBe(0);
    expect(existsSync(app.dir)).toBe(false);
    expect(tmux('has-session', '-t', `=${SESSION}`).status).not.toBe(0);
    await expect(fetch(app.url)).rejects.toThrow();
  });
});
