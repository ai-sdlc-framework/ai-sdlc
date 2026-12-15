import { spawnSync } from 'node:child_process';
import type { z } from 'zod';
import type { calls, TerminalCallName, TerminalFrame } from '@ai-sdlc/control-contract';
import { readRoster } from '@ai-sdlc/pipeline-cli/hierarchy';
import { isLaunchableSessionName } from './launch.js';
import { findEntry } from './writes.js';

/** The part of a pseudo-terminal the service uses. */
export interface Pty {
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
 * The size rule: the app's client must not change the size of the window the agent runs in.
 * `ignore-size` keeps the client out of the sizing while another client is attached, but tmux
 * falls back to it when it is the only one, so the service also sets the window's `window-size`
 * to `manual` (the window keeps its current size) for as long as a terminal is attached to it, and
 * unsets it after the last one ends. Both are options of tmux, not keys sent to the agent.
 */
export const TMUX_PROGRAM = 'tmux';
export function attachArgs(tmuxSession: string): string[] {
  return ['attach-session', '-f', 'ignore-size', '-t', `=${tmuxSession}`];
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
  /** Reads one tmux answer (tests); the default runs tmux and returns its output. */
  tmuxRead?: (args: string[], env: Record<string, string>) => string;
}

/** Runs tmux with `args` and returns what it printed; empty when it fails. */
function readTmux(args: string[], env: Record<string, string>): string {
  const r = spawnSync(TMUX_PROGRAM, args, { env, encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout : '';
}

/** Parses the `<cols> <rows>` line `display-message` printed; undefined when it is not one. */
export function parseWindowSize(out: string): { cols: number; rows: number } | undefined {
  const m = /^(\d+) (\d+)\s*$/.exec(out);
  if (!m) return undefined;
  const cols = Number(m[1]);
  const rows = Number(m[2]);
  return cols >= 1 && rows >= 1 ? { cols, rows } : undefined;
}

/** Runs tmux with `args`; a failure leaves the attach to proceed with `ignore-size` alone. */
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
  /** The terminals attached per tmux session, for the size rule. */
  const attached = new Map<string, number>();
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
    unpin(held.tmuxSession);
    try {
      held.pty.kill();
    } catch {
      // already gone
    }
  }

  const target = (tmuxSession: string) => ['-t', `=${tmuxSession}:`];

  /** Pins the window at its size while a terminal of the app is attached to it. */
  function pin(tmuxSession: string): void {
    const n = attached.get(tmuxSession) ?? 0;
    attached.set(tmuxSession, n + 1);
    if (n === 0)
      runSizeCommand(
        ['set-option', '-w', ...target(tmuxSession), 'window-size', 'manual'],
        childEnv(),
      );
  }

  function unpin(tmuxSession: string): void {
    const n = (attached.get(tmuxSession) ?? 0) - 1;
    if (n > 0) return void attached.set(tmuxSession, n);
    attached.delete(tmuxSession);
    runSizeCommand(['set-option', '-w', '-u', ...target(tmuxSession), 'window-size'], childEnv());
  }

  async function open(
    connection: object,
    sink: TerminalSink,
    p: Params<'terminal.open'>,
    projectRoot: string,
  ) {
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
    pin(entry.tmuxSession);
    try {
      pty = lib.spawn(TMUX_PROGRAM, attachArgs(entry.tmuxSession), {
        cols: p.cols,
        rows: p.rows,
        cwd: projectRoot,
        env: childEnv(),
      });
    } catch (err) {
      unpin(entry.tmuxSession);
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
      unpin(entry.tmuxSession);
      sink.send({ kind: 'terminal', terminal: id, exited: true });
    });
    const size = parseWindowSize(
      readTmuxAnswer(
        ['display-message', '-p', ...target(entry.tmuxSession), '#{window_width} #{window_height}'],
        childEnv(),
      ),
    );
    return size ? { ok: true as const, terminal: id, size } : { ok: true as const, terminal: id };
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
