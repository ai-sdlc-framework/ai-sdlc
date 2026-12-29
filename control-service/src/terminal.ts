import { spawnSync } from 'node:child_process';
import type { z } from 'zod';
import type { calls, TerminalCallName, TerminalFrame } from '@ai-sdlc/control-contract';
import { readRoster } from '@ai-sdlc/pipeline-cli/hierarchy';
import { isLaunchableSessionName } from './launch.js';
import { findEntry } from './writes.js';

/** The part of a pseudo-terminal the service uses. */
export interface Pty {
  /** The process id of the tmux client, when the library gives one. */
  pid?: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: () => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export interface PtySpawnOptions {
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
}

export type SpawnPty = (file: string, args: string[], opts: PtySpawnOptions) => Pty;

/** The pseudo-terminal library, or why it could not be loaded. */
export type PtyLoad = { spawn: SpawnPty } | { reason: string };

/**
 * The program every terminal runs, with exactly this argument list (never a shell). The session
 * name is an entry of the project's roster; `=` makes tmux match it exactly.
 *
 * The size rule (AISDLC-1635): while a terminal of the app is attached to a session, the session's
 * window takes the size of the most recently resized app terminal (`resize-window`, which also sets
 * the window's `window-size` to `manual`, so the agent's own client, still attached, does not take
 * it back). With several app terminals on one session the last one resized wins and the others show
 * tmux's dotted fill for the overflow. After the last one ends the service detaches its client,
 * restores the size the window had, and unsets `window-size`, so tmux sizes the window from the
 * clients that remain. These are commands to tmux, not keys sent to the agent.
 */
export const TMUX_PROGRAM = 'tmux';
export function attachArgs(tmuxSession: string): string[] {
  return ['attach-session', '-t', `=${tmuxSession}`];
}

/**
 * Loads `node-pty`, an optional dependency of this package. A failure is the answer of the open
 * call (`unavailable`), never a crash of the service.
 */
export async function loadNodePty(specifier = 'node-pty'): Promise<PtyLoad> {
  try {
    const mod = (await import(specifier)) as {
      spawn?: (f: string, a: string[], o: Record<string, unknown>) => Pty;
      default?: { spawn?: unknown };
    };
    const spawn = (mod.spawn ?? mod.default?.spawn) as
      ((f: string, a: string[], o: Record<string, unknown>) => Pty) | undefined;
    if (typeof spawn !== 'function') return { reason: `${specifier} has no spawn function` };
    return {
      spawn: (file, args, opts) =>
        spawn(file, args, {
          name: 'xterm-256color',
          cols: opts.cols,
          rows: opts.rows,
          cwd: opts.cwd,
          env: opts.env,
        }),
    };
  } catch (err) {
    return { reason: `the terminal library could not be loaded: ${(err as Error).message}` };
  }
}

/** Where a terminal's output goes: one connection. */
export interface TerminalSink {
  send(frame: TerminalFrame): void;
  /** Bytes the connection has accepted but not yet sent. */
  buffered(): number;
}

export interface TerminalOptions {
  /** Replaces the loader of the pseudo-terminal library (tests). */
  loadPty?: () => Promise<PtyLoad>;
  /** The most terminals one connection may hold. Default 4. */
  maxPerConnection?: number;
  /** A terminal whose connection holds more unsent bytes than this is ended. Default 1 MiB. */
  maxBufferedBytes?: number;
  /** The environment the terminal's tmux client starts with. Default: this process's. */
  env?: NodeJS.ProcessEnv;
  /** Runs one tmux command for the size rule (tests); it must reach the server the client uses. */
  tmux?: (args: string[], env: Record<string, string>) => void;
  /** The platform the service runs on (tests). */
  platform?: NodeJS.Platform;
  /** Whether tmux can be started; asked on Windows only, where it is normally missing. */
  hasTmux?: () => boolean;
  /** Reads one tmux answer (tests); the default runs tmux and returns its output. */
  tmuxRead?: (args: string[], env: Record<string, string>) => string;
}

/** Runs tmux with `args` and returns what it printed; empty when it fails. */
function readTmux(args: string[], env: Record<string, string>): string {
  const r = spawnSync(TMUX_PROGRAM, args, { env, encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout : '';
}

const NO_TMUX = 'the terminal is not available on this platform: tmux is not installed.';

const tmuxStarts = (): boolean => !spawnSync(TMUX_PROGRAM, ['-V'], { timeout: 5000 }).error;

export interface WindowState {
  cols: number;
  rows: number;
  /** The rows a client gives to the status line, which the window cannot use. */
  statusRows: number;
}

/** Parses the `<cols> <rows> <status>` line `display-message` printed; undefined when not one. */
export function parseWindowState(out: string): WindowState | undefined {
  const m = /^(\d+) (\d+) (on|off|\d+)\s*$/.exec(out);
  if (!m) return undefined;
  const cols = Number(m[1]);
  const rows = Number(m[2]);
  const statusRows = m[3] === 'on' ? 1 : m[3] === 'off' ? 0 : Number(m[3]);
  return cols >= 1 && rows >= 1 ? { cols, rows, statusRows } : undefined;
}

/** Runs tmux with `args`; a failure leaves the terminal attached at the window's own size. */
function runTmux(args: string[], env: Record<string, string>): void {
  spawnSync(TMUX_PROGRAM, args, { env, stdio: 'ignore', timeout: 5000 });
}

type Params<N extends TerminalCallName> = z.output<(typeof calls)[N]['request']>;
type Refusal = { ok: false; reason: string };
const refuse = (reason: string): Refusal => ({ ok: false, reason });

interface Held {
  pty: Pty;
  sink: TerminalSink;
  tmuxSession: string;
}

/**
 * The terminals of every connection. A terminal belongs to the connection that opened it: its
 * output goes to that connection's sink only, and input, resize and close look it up in that
 * connection's own map, so no other connection can reach it. The only bytes written to the
 * pseudo-terminal are the input the owner sent; the service originates none (RFC-0058). Output is
 * handed to the sink and not stored, logged or put in an event.
 */
export function createTerminals(opts: TerminalOptions = {}) {
  const loadPty = opts.loadPty ?? (() => loadNodePty());
  const maxPer = opts.maxPerConnection ?? 4;
  const maxBuffered = opts.maxBufferedBytes ?? 1024 * 1024;
  const byConnection = new Map<object, Map<string, Held>>();
  const runSizeCommand = opts.tmux ?? runTmux;
  const readTmuxAnswer = opts.tmuxRead ?? readTmux;
  /** Per tmux session: the terminals attached and what the window was before the first one. */
  const attached = new Map<string, { count: number; before: WindowState | undefined }>();
  let counter = 0;
  let loaded: Promise<PtyLoad> | undefined;

  function childEnv(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.env ?? process.env)) {
      // A client started inside another tmux client would refuse to nest.
      if (v !== undefined && k !== 'TMUX') env[k] = v;
    }
    env.TERM = 'xterm-256color';
    return env;
  }

  function end(connection: object, id: string): void {
    const held = byConnection.get(connection)?.get(id);
    if (!held) return;
    byConnection.get(connection)!.delete(id);
    release(held.tmuxSession, held.pty.pid);
    try {
      held.pty.kill();
    } catch {
      // already gone
    }
  }

  const target = (tmuxSession: string) => ['-t', `=${tmuxSession}:`];

  /** Counts a terminal in; the first one remembers the window as it was. */
  function hold(tmuxSession: string): void {
    const held = attached.get(tmuxSession);
    if (held) return void (held.count += 1);
    const before = parseWindowState(
      readTmuxAnswer(
        [
          'display-message',
          '-p',
          ...target(tmuxSession),
          '#{window_width} #{window_height} #{status}',
        ],
        childEnv(),
      ),
    );
    attached.set(tmuxSession, { count: 1, before });
  }

  /** Sizes the window so that a client of `cols` x `rows` shows all of it and nothing else. */
  function fitWindow(tmuxSession: string, cols: number, rows: number): void {
    const height = Math.max(1, rows - (attached.get(tmuxSession)?.before?.statusRows ?? 0));
    runSizeCommand(
      ['resize-window', ...target(tmuxSession), '-x', String(cols), '-y', String(height)],
      childEnv(),
    );
  }

  /**
   * Detaches the app's own client now: killing its process is asynchronous, and a client still
   * attached when `window-size` is unset would give the window its size for good.
   */
  function detachClient(tmuxSession: string, pid: number): void {
    const clients = readTmuxAnswer(
      ['list-clients', '-t', `=${tmuxSession}`, '-F', '#{client_pid} #{client_name}'],
      childEnv(),
    );
    const own = clients.split('\n').find((line) => line.startsWith(`${pid} `));
    if (own) runSizeCommand(['detach-client', '-t', own.slice(`${pid} `.length)], childEnv());
  }

  /** Counts a terminal out; after the last one the window goes back to its remaining clients. */
  function release(tmuxSession: string, pid: number | undefined): void {
    const held = attached.get(tmuxSession);
    if (!held) return;
    held.count -= 1;
    if (held.count > 0) return;
    attached.delete(tmuxSession);
    if (pid !== undefined) detachClient(tmuxSession, pid);
    // With no client left tmux keeps the current size, so put the earlier one back first.
    const { before } = held;
    if (before) {
      runSizeCommand(
        [
          'resize-window',
          ...target(tmuxSession),
          '-x',
          String(before.cols),
          '-y',
          String(before.rows),
        ],
        childEnv(),
      );
    }
    runSizeCommand(['set-option', '-w', '-u', ...target(tmuxSession), 'window-size'], childEnv());
  }

  async function open(
    connection: object,
    sink: TerminalSink,
    p: Params<'terminal.open'>,
    projectRoot: string,
  ) {
    if ((opts.platform ?? process.platform) === 'win32' && !(opts.hasTmux ?? tmuxStarts)()) {
      return { ok: false as const, unavailable: true as const, reason: NO_TMUX };
    }
    if (!isLaunchableSessionName(p.session)) return refuse('not-a-roster-session');
    const entry = findEntry(
      (cursor) => readRoster({ projectRoot }, { cursor, limit: 200 }),
      (e) => e.name === p.session,
    );
    if (!entry || !isLaunchableSessionName(entry.tmuxSession)) {
      return refuse('not-a-roster-session');
    }
    const mine = byConnection.get(connection) ?? new Map<string, Held>();
    if (mine.size >= maxPer) return refuse('too-many-terminals');
    loaded ??= loadPty();
    const lib = await loaded;
    if ('reason' in lib)
      return { ok: false as const, unavailable: true as const, reason: lib.reason };
    let pty: Pty;
    hold(entry.tmuxSession);
    try {
      pty = lib.spawn(TMUX_PROGRAM, attachArgs(entry.tmuxSession), {
        cols: p.cols,
        rows: p.rows,
        cwd: projectRoot,
        env: childEnv(),
      });
    } catch (err) {
      release(entry.tmuxSession, undefined);
      return refuse(`could not attach: ${err instanceof Error ? err.message : String(err)}`);
    }
    counter += 1;
    const id = `t${counter}`;
    mine.set(id, { pty, sink, tmuxSession: entry.tmuxSession });
    byConnection.set(connection, mine);
    pty.onData((data) => {
      if (!mine.has(id)) return;
      if (sink.buffered() > maxBuffered) {
        // A reader that cannot keep up would see a torn screen: end the terminal instead.
        end(connection, id);
        sink.send({ kind: 'terminal', terminal: id, exited: true });
        return;
      }
      sink.send({ kind: 'terminal', terminal: id, data });
    });
    pty.onExit(() => {
      if (!mine.delete(id)) return;
      release(entry.tmuxSession, pty.pid);
      sink.send({ kind: 'terminal', terminal: id, exited: true });
    });
    fitWindow(entry.tmuxSession, p.cols, p.rows);
    return { ok: true as const, terminal: id };
  }

  function lookup(connection: object, id: string): Held | undefined {
    return byConnection.get(connection)?.get(id);
  }

  return {
    /** Answers one terminal call of `connection`. */
    async handle(
      connection: object,
      sink: TerminalSink,
      call: TerminalCallName,
      params: unknown,
      projectRoot: string,
    ): Promise<unknown> {
      switch (call) {
        case 'terminal.open':
          return open(connection, sink, params as Params<'terminal.open'>, projectRoot);
        case 'terminal.input': {
          const p = params as Params<'terminal.input'>;
          const held = lookup(connection, p.terminal);
          if (!held) return refuse('not-a-terminal-of-this-connection');
          held.pty.write(p.data);
          return { ok: true as const };
        }
        case 'terminal.resize': {
          const p = params as Params<'terminal.resize'>;
          const held = lookup(connection, p.terminal);
          if (!held) return refuse('not-a-terminal-of-this-connection');
          held.pty.resize(p.cols, p.rows);
          fitWindow(held.tmuxSession, p.cols, p.rows);
          return { ok: true as const };
        }
        case 'terminal.close': {
          const p = params as Params<'terminal.close'>;
          if (!lookup(connection, p.terminal)) return refuse('not-a-terminal-of-this-connection');
          end(connection, p.terminal);
          return { ok: true as const };
        }
      }
    },
    /** Ends every terminal of a connection that closed; the tmux sessions keep running. */
    release(connection: object): void {
      for (const id of [...(byConnection.get(connection)?.keys() ?? [])]) end(connection, id);
      byConnection.delete(connection);
    },
    /** The number of terminals held now (tests). */
    count(): number {
      let n = 0;
      for (const m of byConnection.values()) n += m.size;
      return n;
    },
  };
}

export type Terminals = ReturnType<typeof createTerminals>;
