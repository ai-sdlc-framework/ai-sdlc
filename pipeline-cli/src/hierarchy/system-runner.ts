/**
 * The real command runner: spawns the program directly (no shell) and
 * captures its output. The bootstrap uses this in production; tests inject a
 * recording runner instead.
 */

import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';

import { stripGitRedirects } from './git-env.js';
import type { AsyncCommandRunner, CommandResult, CommandRunner } from './types.js';

/**
 * Maximum bytes of output captured from one command. A failed CI log runs to several MiB and
 * its failing line is near the end (AISDLC-1964).
 */
const MAX_BUFFER = 64 * 1024 * 1024;

/** What a runner says when output passed the limit: what it holds is only the beginning. */
function cutOffNote(stderr: string, limit: number): string {
  return `${stderr}\noutput was cut off at the ${limit} byte limit`.trim();
}

/** Options of {@link createSystemRunner} and {@link createSystemAsyncRunner}. For tests. */
export interface SystemRunnerOptions {
  /** Bytes of output captured before the command is stopped. */
  maxBuffer?: number;
}

/**
 * Create a runner backed by `child_process.spawnSync`. A command whose output was cut off has
 * `status: null`, even when it exited 0.
 */
export function createSystemRunner(runnerOptions: SystemRunnerOptions = {}): CommandRunner {
  const maxBuffer = runnerOptions.maxBuffer ?? MAX_BUFFER;
  return (file, args, options): CommandResult => {
    const result = spawnSync(file, [...args], {
      cwd: options?.cwd,
      encoding: 'utf-8',
      maxBuffer,
      ...(options?.timeoutMs !== undefined
        ? { timeout: options.timeoutMs, killSignal: 'SIGKILL' as const }
        : {}),
    });
    const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
    const timedOut = errorCode === 'ETIMEDOUT';
    // Past the limit the command is stopped, but one that already exited still reports 0.
    const cutOff = errorCode === 'ENOBUFS';
    const stderr = result.stderr ?? (result.error ? result.error.message : '');
    return {
      status: timedOut ? 124 : cutOff ? null : result.status,
      stdout: result.stdout ?? '',
      stderr: cutOff ? cutOffNote(stderr, maxBuffer) : stderr,
      ...(timedOut ? { timedOut: true } : {}),
    };
  };
}

/** After the kill of a timed-out command, how long its pipes may still be read before they are cut. */
const DRAIN_MS = 200;

/**
 * {@link createSystemRunner} without blocking: the command runs while the caller works.
 *
 * The timeout is our own, not `execFile`'s: that one drops the output when its timer fires late
 * (a busy event loop) for a command that already exited, and reports success with empty output,
 * which reads as "tmux has no such window" (AISDLC-1838.1). Here such a command keeps its output,
 * and a command is `timedOut` only when the timer's kill or pipe cut ended it.
 */
export function createSystemAsyncRunner(
  runnerOptions: SystemRunnerOptions = {},
): AsyncCommandRunner {
  const maxBuffer = runnerOptions.maxBuffer ?? MAX_BUFFER;
  return (file, args, options) =>
    new Promise<CommandResult>((resolve) => {
      let expired = false;
      let cut = false;
      let drain: NodeJS.Timeout | undefined;
      const child = execFile(
        file,
        [...args],
        { cwd: options?.cwd, encoding: 'utf-8', maxBuffer },
        (error, stdout, stderr) => {
          clearTimeout(timer);
          clearTimeout(drain);
          const timedOut = cut || (expired && error?.signal === 'SIGKILL');
          const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
          const cutOff = error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
          resolve({
            status: timedOut ? 124 : code,
            stdout,
            stderr: cutOff ? cutOffNote(stderr, maxBuffer) : stderr || (error?.message ?? ''),
            ...(timedOut ? { timedOut: true } : {}),
          });
        },
      );
      const timeoutMs = options?.timeoutMs;
      // The callback above runs later, so it sees this binding.
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              expired = true;
              child.kill('SIGKILL');
              // A child of the command can hold the pipes open after the kill.
              drain = setTimeout(() => {
                cut = true;
                child.stdout?.destroy();
                child.stderr?.destroy();
              }, DRAIN_MS);
            }, timeoutMs);
    });
}

/** Default time allowed for one git command, a push or rebase included. */
export const DEFAULT_GIT_TIMEOUT_MS = 120_000;

/**
 * The environment a playbook git command runs with: `base` without any variable
 * that redirects git (see {@link stripGitRedirects}) and with credential prompts
 * turned off. Pure.
 */
export function buildGitEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = stripGitRedirects(base);
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

/**
 * Default time allowed for `git push`: the repository's pre-push hooks run inside
 * it and include the coverage gate.
 */
export const DEFAULT_GIT_PUSH_TIMEOUT_MS = 1_800_000;

/** Options of {@link createGitRunner}. All are for tests; none is exposed as a CLI flag. */
export interface GitRunnerOptions {
  /** Milliseconds a git command other than `push` may run before it is killed. */
  timeoutMs?: number;
  /** Milliseconds `git push` may run before it is killed. */
  pushTimeoutMs?: number;
  /** Environment to start from; default the process environment. */
  env?: NodeJS.ProcessEnv;
  /** Replaces `child_process.spawn`. */
  spawn?: typeof spawn;
  /** Replaces `process.kill`. */
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  /** Replaces `setTimeout`. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  /** Replaces `clearTimeout`. */
  clearTimer?: (handle: unknown) => void;
}

/**
 * SIGKILL a whole process group (negative pid), so a hook's child processes die
 * with git. A missing pid or one that could name init or the caller's own group
 * (<= 1) is refused. An already-gone group (ESRCH) counts as success of intent.
 * Returns true when a signal was delivered.
 */
export function killProcessGroup(
  pid: number | undefined,
  kill: (pid: number, signal: NodeJS.Signals) => void = (p, sig) => process.kill(p, sig),
): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 1) return false;
  try {
    kill(-pid, 'SIGKILL');
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    try {
      kill(pid, 'SIGKILL');
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * A runner for git only: argv without a shell, the {@link buildGitEnv}
 * environment, and a timeout. `git push` gets the long push timeout; every other
 * command gets the default. Git is spawned detached, in its own process group,
 * and a timeout kills the whole group. Any other program is refused without being
 * run.
 */
export function createGitRunner(options: GitRunnerOptions = {}): AsyncCommandRunner {
  const timeout = options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
  const pushTimeout = options.pushTimeoutMs ?? DEFAULT_GIT_PUSH_TIMEOUT_MS;
  const spawnProcess = options.spawn ?? spawn;
  const kill = options.kill ?? ((pid, signal) => process.kill(pid, signal));
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  return (file, args, runOptions) =>
    new Promise<CommandResult>((resolve) => {
      if (file !== 'git') {
        resolve({ status: null, stdout: '', stderr: `the git runner does not run '${file}'` });
        return;
      }
      const limit = args[0] === 'push' ? pushTimeout : timeout;
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer: { handle?: unknown } = {};
      const finish = (result: CommandResult): void => {
        if (settled) return;
        settled = true;
        if (timer.handle !== undefined) clearTimer(timer.handle);
        resolve(result);
      };
      let child: ChildProcess;
      try {
        child = spawnProcess('git', [...args], {
          cwd: runOptions?.cwd,
          env: buildGitEnv(options.env ?? process.env),
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        finish({
          status: null,
          stdout: '',
          stderr: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      const collect = (which: 'out' | 'err') => (chunk: Buffer | string) => {
        if (stdout.length + stderr.length >= MAX_BUFFER) return;
        if (which === 'out') stdout += String(chunk);
        else stderr += String(chunk);
      };
      child.stdout?.on('data', collect('out'));
      child.stderr?.on('data', collect('err'));
      child.on('error', (err) => finish({ status: null, stdout, stderr: stderr || err.message }));
      child.on('close', (code) => finish({ status: code, stdout, stderr }));
      timer.handle = setTimer(() => {
        killProcessGroup(child.pid, kill);
        finish({
          status: null,
          stdout,
          stderr:
            `${stderr}\ngit ${String(args[0])} timed out after ${limit} ms and its process group was killed`.trim(),
        });
      }, limit);
    });
}

/**
 * Run an interactive tmux command (`attach-session` or `switch-client`) with the
 * terminal's stdio inherited; returns the exit code.
 */
export function attachTmuxSession(args: readonly string[]): number {
  const result = spawnSync('tmux', [...args], { stdio: 'inherit' });
  return result.status ?? 1;
}
