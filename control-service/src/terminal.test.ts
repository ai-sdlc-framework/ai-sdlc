import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TerminalFrame } from '@ai-sdlc/control-contract';
import { open, type Opened } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';
import {
  TMUX_PROGRAM,
  attachArgs,
  loadNodePty,
  parseWindowState,
  type Pty,
  type PtyLoad,
} from './terminal.js';

const NAME = 'ai-sdlc-executor-aisdlc-1';

afterAll(() => removeTmpDirs());

const toClose: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (toClose.length) await toClose.pop()!();
});

interface Started {
  service: ControlService;
  a: Opened;
  framesA: TerminalFrame[];
  root: string;
}

async function start(terminal: Parameters<typeof startControlService>[0]['terminal']) {
  const fx = createFixture();
  const service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    operator: 'operator:dom',
    // A stand-in pseudo-terminal must not reach a real tmux server through the size rule.
    terminal: { tmux: () => {}, tmuxRead: () => '', ...terminal },
  });
  const framesA: TerminalFrame[] = [];
  const a = await open(service, { onTerminal: (f) => framesA.push(f) });
  await a.client.connect();
  toClose.push(async () => {
    a.ws.close();
    await service.close();
  });
  return { service, a, framesA, root: fx.root } satisfies Started;
}

/** A pseudo-terminal that records what the service does to it. */
function fakePty() {
  const written: string[] = [];
  const sizes: Array<[number, number]> = [];
  let data: (d: string) => void = () => {};
  let exit: () => void = () => {};
  let killed = 0;
  const pty: Pty = {
    onData: (cb) => (data = cb),
    onExit: (cb) => (exit = cb),
    write: (d) => void written.push(d),
    resize: (c, r) => void sizes.push([c, r]),
    kill: () => void (killed += 1),
  };
  return {
    pty,
    written,
    sizes,
    emit: (d: string) => data(d),
    exit: () => exit(),
    killed: () => killed,
  };
}

function fakeLoad() {
  const spawned: Array<{ file: string; args: string[]; cols: number; rows: number }> = [];
  const ptys: ReturnType<typeof fakePty>[] = [];
  const load = async (): Promise<PtyLoad> => ({
    spawn: (file, args, o) => {
      spawned.push({ file, args, cols: o.cols, rows: o.rows });
      const f = fakePty();
      ptys.push(f);
      return f.pty;
    },
  });
  return { load, spawned, ptys };
}

const until = async (cond: () => boolean, what: string, ms = 8000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

describe('terminal calls with a stand-in pseudo-terminal', () => {
  it('starts exactly the fixed program and argument list for a roster session (AC3)', async () => {
    const f = fakeLoad();
    const { a } = await start({ loadPty: f.load });
    const r = await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 });
    expect(r).toEqual({ ok: true, terminal: 't1' });
    expect(f.spawned).toEqual([
      {
        file: 'tmux',
        args: ['attach-session', '-t', `=${NAME}`],
        cols: 80,
        rows: 24,
      },
    ]);
    expect(TMUX_PROGRAM).toBe('tmux');
    expect(attachArgs('x')).toEqual(['attach-session', '-t', '=x']);
  });

  const size = (cols: number, rows: number) => [
    'resize-window',
    '-t',
    `=${NAME}:`,
    '-x',
    String(cols),
    '-y',
    String(rows),
  ];
  const unset = ['set-option', '-w', '-u', '-t', `=${NAME}:`, 'window-size'];

  async function sizing(window = '132 41 off\n') {
    const f = fakeLoad();
    const ran: string[][] = [];
    const started = await start({
      loadPty: f.load,
      tmux: (args) => void ran.push(args),
      tmuxRead: (args) => (args[0] === 'display-message' ? window : ''),
    });
    const attach = async (cols: number, rows: number) =>
      (
        (await started.a.client.call('terminal.open', { session: NAME, cols, rows })) as {
          terminal: string;
        }
      ).terminal;
    return { ...started, f, ran, attach };
  }

  it('sets the window to the requested size on attach and on resize (size rule)', async () => {
    const { a, ran, attach } = await sizing();
    const terminal = await attach(80, 24);
    expect(ran).toEqual([size(80, 24)]);
    await a.client.call('terminal.resize', { terminal, cols: 100, rows: 30 });
    expect(ran).toEqual([size(80, 24), size(100, 30)]);
  });

  it('leaves the status line out of the window height', async () => {
    const { ran, attach } = await sizing('132 41 on\n');
    await attach(80, 24);
    expect(ran).toEqual([size(80, 23)]);
  });

  it('keeps the option until the last terminal detaches, then gives the size back', async () => {
    const { a, ran, attach } = await sizing();
    const one = await attach(40, 10);
    const two = await attach(50, 12);
    await a.client.call('terminal.close', { terminal: one });
    expect(ran).toEqual([size(40, 10), size(50, 12)]);
    await a.client.call('terminal.close', { terminal: two });
    expect(ran.slice(2)).toEqual([size(132, 41), unset]);
  });

  it('unsets the option when the connection drops, and when the client ends itself', async () => {
    const { a, f, ran, attach, service } = await sizing();
    await attach(40, 10);
    a.ws.close();
    await until(() => ran.length === 3, 'release on close');
    expect(ran.slice(1)).toEqual([size(132, 41), unset]);
    const b = await open(service);
    await b.client.connect();
    toClose.push(() => void b.ws.close());
    await b.client.call('terminal.open', { session: NAME, cols: 40, rows: 10 });
    f.ptys[1]!.exit();
    expect(ran.slice(4)).toEqual([size(132, 41), unset]);
  });

  it('detaches its own client before the option is unset', async () => {
    const f = fakeLoad();
    const ran: string[][] = [];
    const { a } = await start({
      loadPty: async () => {
        const lib = await f.load();
        if ('reason' in lib) return lib;
        return { spawn: (...args) => Object.assign(lib.spawn(...args), { pid: 42 }) };
      },
      tmux: (args) => void ran.push(args),
      tmuxRead: (args) => (args[0] === 'list-clients' ? '7 /dev/a\n42 /dev/b\n' : ''),
    });
    const r = (await a.client.call('terminal.open', { session: NAME, cols: 40, rows: 10 })) as {
      terminal: string;
    };
    await a.client.call('terminal.close', { terminal: r.terminal });
    expect(ran.slice(1)).toEqual([['detach-client', '-t', '/dev/b'], unset]);
  });

  it('reads the window state tmux answers with', () => {
    expect(parseWindowState('')).toBeUndefined();
    expect(parseWindowState('0 0 on\n')).toBeUndefined();
    expect(parseWindowState('80 24 off')).toEqual({ cols: 80, rows: 24, statusRows: 0 });
    expect(parseWindowState('80 24 2\n')).toEqual({ cols: 80, rows: 24, statusRows: 2 });
  });

  it('refuses a name that is not in the roster and starts no process (AC3)', async () => {
    const f = fakeLoad();
    const { a } = await start({ loadPty: f.load });
    for (const session of ['nope', `${NAME}; rm -rf ~`, '-t', '--help', '$(x)', 'x'.repeat(300)]) {
      expect(await a.client.call('terminal.open', { session, cols: 80, rows: 24 })).toEqual({
        ok: false,
        reason: 'not-a-roster-session',
      });
    }
    expect(f.spawned).toEqual([]);
  });

  it('writes only the received input, resizes and closes; nothing else reaches the terminal', async () => {
    const f = fakeLoad();
    const { a } = await start({ loadPty: f.load });
    const { terminal } = (await a.client.call('terminal.open', {
      session: NAME,
      cols: 80,
      rows: 24,
    })) as { terminal: string };
    expect(await a.client.call('terminal.input', { terminal, data: 'ls\r' })).toEqual({ ok: true });
    expect(await a.client.call('terminal.resize', { terminal, cols: 100, rows: 30 })).toEqual({
      ok: true,
    });
    expect(f.ptys[0]!.written).toEqual(['ls\r']);
    expect(f.ptys[0]!.sizes).toEqual([[100, 30]]);
    expect(await a.client.call('terminal.close', { terminal })).toEqual({ ok: true });
    expect(f.ptys[0]!.killed()).toBe(1);
    for (const call of ['terminal.input', 'terminal.resize', 'terminal.close'] as const) {
      const r = await a.client.call(call, { terminal, data: 'x', cols: 1, rows: 1 } as never);
      expect(r).toEqual({ ok: false, reason: 'not-a-terminal-of-this-connection' });
    }
    expect(f.ptys[0]!.written).toEqual(['ls\r']);
  });

  it('sends output and the end of the terminal to its connection only (AC2)', async () => {
    const f = fakeLoad();
    const { service, a, framesA } = await start({ loadPty: f.load });
    const framesB: TerminalFrame[] = [];
    const events: unknown[] = [];
    const b = await open(service, {
      onTerminal: (x) => framesB.push(x),
      onEvent: (e) => events.push(e),
    });
    await b.client.connect();
    toClose.push(() => void b.ws.close());
    const { terminal } = (await a.client.call('terminal.open', {
      session: NAME,
      cols: 80,
      rows: 24,
    })) as { terminal: string };
    f.ptys[0]!.emit('secret-output');
    await until(() => framesA.length === 1, 'output');
    expect(framesA[0]).toEqual({ kind: 'terminal', terminal, data: 'secret-output' });
    // B cannot drive or close A's terminal.
    expect(await b.client.call('terminal.input', { terminal, data: 'x' })).toEqual({
      ok: false,
      reason: 'not-a-terminal-of-this-connection',
    });
    expect(await b.client.call('terminal.close', { terminal })).toMatchObject({ ok: false });
    expect(f.ptys[0]!.written).toEqual([]);
    f.ptys[0]!.exit();
    await until(() => framesA.length === 2, 'exit');
    expect(framesA[1]).toEqual({ kind: 'terminal', terminal, exited: true });
    expect(framesB).toEqual([]);
    expect(JSON.stringify(events)).not.toContain('secret-output');
  });

  it('writes no terminal bytes to the log (AC2)', async () => {
    const f = fakeLoad();
    const spies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'info'),
      vi.spyOn(process.stdout, 'write'),
      vi.spyOn(process.stderr, 'write'),
    ];
    try {
      const { a, framesA } = await start({ loadPty: f.load });
      await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 });
      await a.client.call('terminal.input', { terminal: 't1', data: 'typed-marker' });
      f.ptys[0]!.emit('output-marker');
      await until(() => framesA.length === 1, 'output');
      const seen = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0])));
      expect(seen.join('')).not.toMatch(/output-marker|typed-marker/);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it('limits the terminals of one connection', async () => {
    const f = fakeLoad();
    const { a } = await start({ loadPty: f.load, maxPerConnection: 1 });
    expect(
      await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 }),
    ).toMatchObject({
      ok: true,
    });
    expect(await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 })).toEqual({
      ok: false,
      reason: 'too-many-terminals',
    });
  });

  it('ends a terminal whose connection cannot keep up', async () => {
    const f = fakeLoad();
    const { a, framesA } = await start({ loadPty: f.load, maxBufferedBytes: -1 });
    const { terminal } = (await a.client.call('terminal.open', {
      session: NAME,
      cols: 80,
      rows: 24,
    })) as { terminal: string };
    f.ptys[0]!.emit('x');
    await until(() => framesA.length === 1, 'end');
    expect(framesA[0]).toEqual({ kind: 'terminal', terminal, exited: true });
    expect(f.ptys[0]!.killed()).toBe(1);
  });

  it('answers a refusal when the pseudo-terminal cannot start', async () => {
    const { a } = await start({
      loadPty: async () => ({
        spawn: () => {
          throw new Error('no tmux');
        },
      }),
    });
    expect(await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 })).toEqual({
      ok: false,
      reason: 'could not attach: no tmux',
    });
  });

  it('ends the terminals of a connection when it closes, and when the service stops (AC6)', async () => {
    const f = fakeLoad();
    const { service, a } = await start({ loadPty: f.load });
    await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 });
    a.ws.close();
    await until(() => f.ptys[0]!.killed() === 1, 'kill on close');
    const b = await open(service);
    await b.client.connect();
    await b.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 });
    await service.close();
    expect(f.ptys[1]!.killed()).toBe(1);
  });
});

describe('the unavailable terminal (AC4)', () => {
  it('answers unavailable with the reason and every other call works', async () => {
    const { a } = await start({ loadPty: async () => ({ reason: 'node-pty is not installed' }) });
    expect(await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 })).toEqual({
      ok: false,
      unavailable: true,
      reason: 'node-pty is not installed',
    });
    const roster = await a.client.call('hierarchy.roster', {});
    expect(roster.items.length).toBeGreaterThan(0);
    expect(await a.client.call('meta', {})).toMatchObject({ operator: 'operator:dom' });
  });

  it('reports a library that cannot be loaded, and one without spawn', async () => {
    const missing = await loadNodePty('node-pty-that-is-not-installed');
    expect(missing).toMatchObject({ reason: expect.stringContaining('could not be loaded') });
    const noSpawn = await loadNodePty('node:path');
    expect('reason' in noSpawn && noSpawn.reason).toContain('no spawn function');
  });

  it('keeps node-pty out of pipeline-cli', () => {
    const pkg = readFileSync(new URL('../../pipeline-cli/package.json', import.meta.url), 'utf8');
    expect(pkg).not.toContain('node-pty');
    const own = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    expect(JSON.parse(own).optionalDependencies).toHaveProperty('node-pty');
  });
});

// ── Real tmux on a private socket ────────────────────────────────────────────

const tmuxHere = spawnSync('tmux', ['-V']).status === 0;
let pty: PtyLoad = { reason: 'not loaded' };
let tmuxDir = '';
let tmuxEnv: NodeJS.ProcessEnv = {};

function tmux(...args: string[]) {
  return spawnSync('tmux', args, { env: tmuxEnv, encoding: 'utf8' });
}

beforeAll(async () => {
  pty = await loadNodePty();
  if (!tmuxHere) return;
  tmuxDir = realpathSync(mkdtempSync('/tmp/cs-tmux-'));
  tmuxEnv = { ...process.env, TMUX_TMPDIR: tmuxDir, TMUX: '' };
  delete tmuxEnv.TMUX;
});
afterAll(() => {
  if (!tmuxDir) return;
  tmux('kill-server');
  if (tmuxDir.startsWith('/tmp/cs-tmux-')) rmSync(tmuxDir, { recursive: true, force: true });
});

const live = tmuxHere ? describe : describe.skip;

live('a terminal attached to a real tmux session on a private socket', () => {
  /**
   * Each test gets its own tmux server, on its own socket: a client that an earlier test's
   * pseudo-terminal is still ending can then not attach here and give the window its size.
   */
  function session(w = 120, h = 40, command = 'cat'): void {
    tmux('kill-server');
    tmuxEnv.TMUX_TMPDIR = mkdtempSync(`${tmuxDir}/s`);
    const r = tmux('new-session', '-d', '-s', NAME, '-x', String(w), '-y', String(h), command);
    expect(r.status, r.stderr).toBe(0);
  }

  async function startReal() {
    return start({ env: tmuxEnv, tmux: undefined, tmuxRead: undefined });
  }

  it('sends input and reads the echoed output on the same connection (AC1)', async () => {
    if ('reason' in pty) return expect.fail(pty.reason);
    session();
    const { a, framesA } = await startReal();
    const r = await a.client.call('terminal.open', { session: NAME, cols: 60, rows: 12 });
    expect(r).toMatchObject({ ok: true });
    const { terminal } = r as { terminal: string };
    await a.client.call('terminal.input', { terminal, data: 'echo-me-123\r' });
    const text = () => framesA.map((f) => ('data' in f ? f.data : '')).join('');
    await until(() => text().includes('echo-me-123'), 'echoed output');
    await a.client.call('terminal.close', { terminal });
  });

  const dims = () =>
    tmux(
      'display-message',
      '-p',
      '-t',
      `=${NAME}:`,
      '#{window_width}x#{window_height}',
    ).stdout.trim();
  const option = () => tmux('show-options', '-w', '-t', `=${NAME}:`, 'window-size').stdout.trim();
  const clients = () => tmux('list-clients', '-t', `=${NAME}`).stdout.trim();

  /** The agent's own terminal: a client of a second, private tmux server. */
  async function ownTerminal(cols: number, rows: number): Promise<void> {
    const outer = ['-L', 'outer', '-f', '/dev/null'];
    tmux(
      ...outer,
      'new-session',
      '-d',
      '-x',
      String(cols),
      '-y',
      String(rows),
      `env -u TMUX tmux attach-session -t '=${NAME}'`,
    );
    toClose.push(() => void tmux(...outer, 'kill-server'));
    await until(() => clients() !== '', "the agent's own client");
  }

  for (const own of [false, true]) {
    it(`sizes the window to the app terminal and gives it back (own client: ${own})`, async () => {
      if ('reason' in pty) return expect.fail(pty.reason);
      session(120, 40);
      tmux('set-option', '-t', `=${NAME}:`, 'status', 'on');
      if (own) await ownTerminal(110, 35);
      const before = dims();
      const { a, framesA } = await startReal();
      const r = (await a.client.call('terminal.open', { session: NAME, cols: 60, rows: 20 })) as {
        terminal: string;
      };
      await until(() => framesA.length > 0, 'the attach to draw');
      expect(dims()).toBe('60x19');
      await a.client.call('terminal.resize', { terminal: r.terminal, cols: 150, rows: 45 });
      expect(dims()).toBe('150x44');
      await a.client.call('terminal.close', { terminal: r.terminal });
      await until(() => dims() === before, `the size to return to ${before}, not ${dims()}`);
      await new Promise((res) => setTimeout(res, 300));
      expect(dims()).toBe(before);
      expect(option()).toBe('');
    });
  }

  it('ends the pseudo-terminal when the connection closes and leaves the session running (AC6)', async () => {
    if ('reason' in pty) return expect.fail(pty.reason);
    session();
    const { a, framesA } = await startReal();
    await a.client.call('terminal.open', { session: NAME, cols: 80, rows: 24 });
    await until(() => framesA.length > 0, 'the attach to draw');
    await until(() => tmux('list-clients', '-t', `=${NAME}`).stdout.trim() !== '', 'a client');
    a.ws.close();
    await until(
      () => tmux('list-clients', '-t', `=${NAME}`).stdout.trim() === '',
      'the client to go',
    );
    expect(tmux('list-sessions', '-F', '#{session_name}').stdout.split('\n')).toContain(NAME);
  });
});
