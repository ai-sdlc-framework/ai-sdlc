/**
 * `scripts/seeded-app.mjs` (AISDLC-1856) starts and stops the seeded app, and reaches neither the
 * real control service nor the tmux server of the person who runs it. The keys typed in its terminal
 * reach the session only, and a stop leaves nothing (AISDLC-1900).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT, SESSION } from '../scripts/typing-sandbox.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

interface Started {
  url: string;
  dir: string;
  servicePort: number;
  tmuxSocket: string;
}

let child: ChildProcess;
let app: Started;

const scratch = mkdtempSync(join(tmpdir(), 'seeded-app-test-'));
const children: ChildProcess[] = [];
let runs = 0;

/**
 * Loaded into the script before it: writes each temporary directory it makes to the file
 * `MADE_DIRS`, so that it can be looked for after a stop, also one before the script said anything.
 */
const RECORD_DIRS = `
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';
  const make = fs.mkdtempSync;
  fs.mkdtempSync = (...args) => {
    const dir = make(...args);
    fs.appendFileSync(process.env.MADE_DIRS, dir + String.fromCharCode(10));
    return dir;
  };
  syncBuiltinESMExports();
`;

/** Starts the script. `dirs` lists the temporary directories it has made so far. */
function launch() {
  const list = join(scratch, `made-${++runs}`);
  const preload = `data:text/javascript,${encodeURIComponent(RECORD_DIRS)}`;
  // A caller's tmux server must not be the one the app uses.
  const proc = spawn(
    process.execPath,
    ['--import', preload, join(ROOT, 'scripts', 'seeded-app.mjs')],
    {
      env: { ...process.env, TMUX: '/nonexistent/socket,1,0', MADE_DIRS: list },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  children.push(proc);
  let out = '';
  proc.stdout!.on('data', (chunk) => (out += chunk));
  const dirs = () =>
    (existsSync(list) ? readFileSync(list, 'utf8').split('\n') : []).filter((d) =>
      /^(seeded-app|dat)-/.test(basename(d)),
    );
  return { proc, dirs, out: () => out };
}

/** Starts the script and waits for the line that says where the app is. */
async function start() {
  const run = launch();
  const line = await new Promise<string>((done, fail) => {
    run.proc.stdout!.on('data', () => run.out().includes('\n') && done(run.out()));
    run.proc.once('exit', (code) => fail(new Error(`seeded app exited ${code}`)));
  });
  return { ...run, app: JSON.parse(line) as Started };
}

/** The processes that name one of the sandbox's directories: its tmux server and clients. */
const processes = (dirs: string[]) =>
  spawnSync('ps', ['-axww', '-o', 'command='], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter((command) => dirs.some((d) => command.includes(basename(d))));

const listening = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => done(false));
  });

/** The stand-in for the Tauri core, asked for as a browser does from a page of `site`. */
const fetchCore = (site?: string) =>
  fetch(`${app.url}__core.js`, { headers: site ? { 'sec-fetch-site': site } : {} });

const tmux = (...args: string[]) =>
  spawnSync('tmux', ['-S', app.tmuxSocket, ...args], { encoding: 'utf8' });

let main: Awaited<ReturnType<typeof start>>;

beforeAll(async () => {
  main = await start();
  ({ proc: child, app } = main);
});

afterAll(() => {
  for (const proc of children) proc.kill('SIGTERM');
  rmSync(scratch, { recursive: true, force: true });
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
    const dirs = main.dirs();
    expect(dirs.map((d) => basename(d).split('-')[0]).sort()).toEqual(['dat', 'seeded']);
    expect(processes(dirs)).not.toEqual([]);
    expect(await listening(app.servicePort)).toBe(true);

    const exited = once(child, 'exit');
    child.kill('SIGINT');
    expect((await exited)[0]).toBe(0);

    for (const dir of [app.dir, ...dirs]) expect(existsSync(dir), dir).toBe(false);
    await expect.poll(() => processes(dirs)).toEqual([]);
    expect(await listening(app.servicePort)).toBe(false);
    await expect(fetch(app.url)).rejects.toThrow();
  });
});

describe('a stop during the start', () => {
  it.each([
    ['while the page is built', 'seeded'],
    ['once the tmux server is up', 'dat'],
  ])('%s leaves nothing', async (_when, made) => {
    const run = launch();
    await expect
      .poll(() => run.dirs().some((d) => basename(d).startsWith(made)), {
        timeout: 60_000,
        interval: 5,
      })
      .toBe(true);
    // Not started yet: the line has not been printed.
    expect(run.out()).toBe('');
    const exited = once(run.proc, 'exit');
    run.proc.kill('SIGTERM');
    expect(await exited).toEqual([0, null]);

    const dirs = run.dirs();
    for (const dir of dirs) expect(existsSync(dir), dir).toBe(false);
    await expect.poll(() => processes(dirs)).toEqual([]);
    expect(run.out()).toBe('');
  });
});

describe("keys typed in the app's terminal", () => {
  let run: Awaited<ReturnType<typeof start>>;
  let browser: Browser;
  let type: (...keys: string[]) => Promise<void>;

  const server = (...args: string[]) =>
    spawnSync('tmux', ['-S', run.app.tmuxSocket, ...args], { encoding: 'utf8' });
  const windows = () => server('list-windows', '-a', '-F', '#{pane_current_command}').stdout;
  const screen = () => server('capture-pane', '-p', '-J', '-t', `=${SESSION}:`).stdout;

  beforeAll(async () => {
    run = await start();
    browser = await webkit.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await page.goto(run.app.url);
    await page
      .getByRole('button', { name: new RegExp(PROJECT) })
      .first()
      .click();
    await page.locator('[data-nav]', { hasText: 'Sessions' }).first().click();
    await page.getByRole('button', { name: `Attach ${SESSION}` }).click();
    await page
      .locator(`section[aria-label="Terminal for ${SESSION}"]`)
      .getByText('attached', { exact: true })
      .waitFor();
    await page.locator('[data-terminal]').click();
    type = async (...keys) => {
      for (const key of keys) await page.keyboard.press(key);
    };
  });

  afterAll(async () => {
    await browser?.close();
  });

  it.each([
    ['c', 'got:c'],
    [':', 'got::'],
  ])('Ctrl-B then %s opens no window, prompt or shell', async (key, got) => {
    const before = windows();
    expect(before.trim().split('\n')).toHaveLength(1);
    await type('Control+b', key, 'Enter');
    // The session read them: tmux took neither key, so no prompt holds them.
    await expect.poll(screen, { timeout: 15_000 }).toContain(got);
    await type('n', 'e', 'w', 'Enter');
    await expect.poll(screen).toContain('got:new');
    expect(windows()).toBe(before);
  });

  it('leave no shell when the session program ends', async () => {
    expect(server('has-session', '-t', `=${SESSION}`).status).toBe(0);
    await type('Control+d');
    await expect.poll(() => server('list-windows', '-a').status, { timeout: 15_000 }).not.toBe(0);
    await expect.poll(() => processes(run.dirs())).toEqual([]);
  });
});
