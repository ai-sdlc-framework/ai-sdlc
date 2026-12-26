/**
 * Thin wrapper around `child_process.execFile` returning a typed `{stdout, stderr, code}`.
 * Steps inject this when they want to run `git`, `gh`, etc., so tests can swap a fake.
 */

import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { now as clockNow } from '../clock.js';
import {
  appendGhCall,
  claimQuotaSnapshot,
  failureFields,
  isRateLimitRead,
  parseQuotaSnapshot,
  parseResource,
  quotaStampPath,
  redactArgv,
  GH_CALL_LOGGED_ENV,
  GH_CALL_LOG_ENV,
  parseRemaining,
} from '../hierarchy/gh-calls.js';

const execFileP = promisify(execFile);

export interface ExecOptions {
  cwd?: string;
  /** Per-call timeout in ms (default 60s). */
  timeout?: number;
  /** Suppress throw on non-zero exit; return the result instead. */
  allowFailure?: boolean;
  /** Optional env overrides merged on top of process.env. */
  env?: NodeJS.ProcessEnv;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
  /** Set when the process was killed (a timeout, or the output limit). */
  signal?: string;
}

/**
 * Step-level command runner. Centralised so tests can mock by swapping the
 * `Runner` parameter that every step accepts.
 */
export type Runner = (command: string, args: string[], opts?: ExecOptions) => Promise<ExecResult>;

/**
 * Bug 3 (AISDLC-354) — augment PATH with macOS Homebrew + /usr/local/bin so
 * that `gh`, `git`, and other tools installed in non-default locations are
 * reliably found when Node spawns child processes with a minimal env (e.g.
 * when the parent process was started by a daemon / launchd without a
 * full login shell PATH).
 *
 * The GH_BIN env override takes precedence: when set, detectDraftPrForBranch
 * and any other gh caller passes it directly via the opts.env mechanism.
 */
const HOMEBREW_PATHS = ['/opt/homebrew/bin', '/usr/local/bin'];

function augmentedPath(): string {
  const current = process.env.PATH ?? '';
  const parts = current.split(':');
  const toAdd = HOMEBREW_PATHS.filter((p) => !parts.includes(p));
  return toAdd.length > 0 ? [...toAdd, current].join(':') : current;
}

/**
 * Default runner — backed by `child_process.execFile`. Steps that don't
 * receive an injected runner default to this.
 */
export const defaultRunner: Runner = async (command, args, opts = {}) => {
  const logPath = process.env[GH_CALL_LOG_ENV];
  const session = process.env.AI_SDLC_HIERARCHY_SESSION ?? '-';
  const log = (r: ExecResult | undefined): void => {
    if (!logPath || command !== 'gh') return;
    const stdout = r?.stdout ?? '';
    const remaining = parseRemaining(stdout);
    const resource = remaining !== undefined ? parseResource(stdout) : undefined;
    const exit = r?.code ?? 1;
    const at = clockNow().toISOString();
    // AISDLC-1439: a successful rate_limit read is itself this hour's quota snapshot.
    const quota = exit === 0 && isRateLimitRead(args) ? parseQuotaSnapshot(stdout) : undefined;
    if (quota) {
      try {
        writeFileSync(quotaStampPath(logPath, session), at);
      } catch {
        /* best effort */
      }
    }
    appendGhCall(logPath, {
      at,
      session,
      argv: redactArgv(args),
      exit,
      ...(remaining !== undefined ? { remaining } : {}),
      ...(resource !== undefined ? { resource } : {}),
      ...failureFields(exit, r?.stderr ?? ''),
      ...(quota ? { quota } : {}),
    });
  };
  /** AISDLC-1439: at most one extra `gh api rate_limit` per hour per session. */
  const snapshot = async (): Promise<void> => {
    if (!logPath || command !== 'gh' || isRateLimitRead(args)) return;
    if (!claimQuotaSnapshot(logPath, session, clockNow())) return;
    const r = await runCommand('gh', ['api', 'rate_limit'], {
      cwd: opts.cwd,
      timeout: 30_000,
      allowFailure: true,
    }).catch(() => undefined);
    const quota = r?.code === 0 ? parseQuotaSnapshot(r.stdout) : undefined;
    appendGhCall(logPath, {
      at: clockNow().toISOString(),
      session,
      argv: ['api', 'rate_limit'],
      exit: r?.code ?? 1,
      ...(quota ? { quota } : {}),
    });
  };
  try {
    const result = await runCommand(command, args, opts);
    log(result);
    await snapshot();
    return result;
  } catch (err) {
    log((err as { result?: ExecResult }).result);
    await snapshot();
    throw err;
  }
};

const runCommand: Runner = async (command, args, opts = {}) => {
  try {
    const result = await execFileP(command, args, {
      cwd: opts.cwd,
      timeout: opts.timeout ?? 60_000,
      env: {
        ...process.env,
        PATH: augmentedPath(),
        ...(command === 'gh' ? { [GH_CALL_LOGGED_ENV]: '1' } : {}),
        ...opts.env,
      },
      maxBuffer: 32 * 1024 * 1024,
    });
    const stdout = result.stdout as string | Buffer;
    const stderr = result.stderr as string | Buffer;
    return {
      stdout: typeof stdout === 'string' ? stdout : stdout.toString('utf8'),
      stderr: typeof stderr === 'string' ? stderr : stderr.toString('utf8'),
      code: 0,
    };
  } catch (err: unknown) {
    const e = err as {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      code?: number | string;
      message?: string;
      signal?: string | null;
      killed?: boolean;
    };
    const result: ExecResult = {
      stdout: typeof e.stdout === 'string' ? e.stdout : (e.stdout?.toString() ?? ''),
      stderr: typeof e.stderr === 'string' ? e.stderr : (e.stderr?.toString() ?? ''),
      code: typeof e.code === 'number' ? e.code : 1,
      // A child that traps the signal exits 128+n with `signal` unset; `killed` still says so.
      ...(e.signal || e.killed ? { signal: e.signal ?? 'SIGTERM' } : {}),
    };
    if (opts.allowFailure) {
      return result;
    }
    const reason = result.stderr || result.stdout || e.message || 'command failed';
    const exposed = new Error(`${command} ${args.join(' ')} failed: ${reason.trim()}`);
    (exposed as Error & { result?: ExecResult }).result = result;
    throw exposed;
  }
};
