import { spawn } from 'node:child_process';

/** The outcome of starting a program. */
export type LaunchResult = { ok: true } | { ok: false; reason: string };

/** Starts `program` with exactly `args`, detached; never a shell. */
export type Launch = (program: string, args: readonly string[]) => Promise<LaunchResult>;

/** A program and its argument list, or why this machine has none for the action. */
export type Command = { program: string; args: string[] } | { reason: string };

/** A roster session or tmux session name as `up` creates it; anything else is not launched. */
const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** True for a name `up` could have created; the terminal checks it too before it starts tmux. */
export function isLaunchableSessionName(name: string): boolean {
  return SESSION_NAME.test(name);
}

/** The editor the first version opens a worktree in. */
const MAC_EDITOR = 'Visual Studio Code';

/**
 * The command that opens `worktreePath` in the editor. The path is an entry of the worktree list,
 * an absolute path the service itself listed; nothing else the client sent reaches the arguments.
 */
export function editorCommand(worktreePath: string, platform: NodeJS.Platform): Command {
  if (!worktreePath.startsWith('/')) return { reason: 'the worktree path is not absolute' };
  if (platform === 'darwin') return { program: 'open', args: ['-a', MAC_EDITOR, worktreePath] };
  if (platform === 'linux') return { program: 'code', args: [worktreePath] };
  return { reason: `opening an editor is not supported on ${platform}` };
}

/**
 * The socket of the tmux server the roster sessions run on, when it is not the default one: the
 * socket of the server the service was started inside (`TMUX`), else the one under `TMUX_TMPDIR`.
 * Undefined means the default server, which a new Terminal window reaches by itself.
 */
export function tmuxSocket(env: NodeJS.ProcessEnv, uid: number | undefined): string | undefined {
  const inside = env.TMUX?.split(',')[0];
  if (inside && inside.startsWith('/')) return inside;
  const dir = env.TMUX_TMPDIR;
  if (dir && dir.startsWith('/') && uid !== undefined) return `${dir}/tmux-${uid}/default`;
  return undefined;
}

/**
 * The command that opens a terminal outside the app attached to a roster session's tmux session.
 * The target is one quoted word, `'=<name>'`: zsh expands an unquoted word that starts with `=` as
 * a command lookup. `socket` names the server's socket (`-S`) when the roster uses a private one,
 * because a new Terminal window does not inherit the service's environment. On macOS the
 * AppleScript is fixed text and the session name and socket are its arguments (`argv`), quoted by
 * AppleScript itself; on Linux they are elements of a fixed argument list.
 */
export function terminalCommand(
  tmuxSession: string,
  platform: NodeJS.Platform,
  socket?: string,
): Command {
  if (!SESSION_NAME.test(tmuxSession)) return { reason: 'the session name is not launchable' };
  if (socket !== undefined && !/^\/[A-Za-z0-9._/-]{1,512}$/.test(socket)) {
    return { reason: 'the tmux socket path is not launchable' };
  }
  if (platform === 'darwin') {
    const server = socket === undefined ? '"tmux"' : '"tmux -S " & quoted form of item 2 of argv';
    return {
      program: 'osascript',
      args: [
        '-e',
        'on run argv',
        '-e',
        'tell application "Terminal"',
        '-e',
        'activate',
        '-e',
        `do script (${server} & " attach-session -t " & quoted form of ("=" & item 1 of argv))`,
        '-e',
        'end tell',
        '-e',
        'end run',
        tmuxSession,
        ...(socket === undefined ? [] : [socket]),
      ],
    };
  }
  if (platform === 'linux') {
    return {
      program: 'x-terminal-emulator',
      args: [
        '-e',
        'tmux',
        ...(socket === undefined ? [] : ['-S', socket]),
        'attach-session',
        '-t',
        `=${tmuxSession}`,
      ],
    };
  }
  return { reason: `opening a terminal is not supported on ${platform}` };
}

/** Starts the program and reports whether the operating system could start it. */
export const spawnDetached: Launch = (program, args) =>
  new Promise((resolve) => {
    try {
      const child = spawn(program, [...args], { detached: true, stdio: 'ignore' });
      child.once('error', (err) =>
        resolve({ ok: false, reason: `could not start ${program}: ${err.message}` }),
      );
      child.once('spawn', () => {
        child.unref();
        resolve({ ok: true });
      });
    } catch (err) {
      resolve({ ok: false, reason: `could not start ${program}: ${(err as Error).message}` });
    }
  });
