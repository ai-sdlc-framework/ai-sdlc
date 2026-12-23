/**
 * One log file per component per day, on the operator's machine (RFC-0071, AISDLC-1691):
 * `~/.ai-sdlc/logs/<component>-YYYY-MM-DD.jsonl`, one JSON record per line.
 *
 * `AI_SDLC_LOG_LEVEL` sets the level (default `info`). `AI_SDLC_LOG_DIR` names another folder,
 * `off` writes nothing. The limits are applied by the writers themselves: files older than
 * {@link LOG_LIMITS}.maxAgeDays are deleted, the oldest files are deleted while the folder is over
 * `maxDirBytes`, and a file takes no more records once it would pass `maxFileBytes`.
 *
 * Writing never throws and never changes an exit code.
 *
 * @module log/file-log
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { LogLevel } from '../telemetry/logging.js';
import { now as clockNow } from './clock.js';
import { redactText, sanitizeAttrs, sanitizeError, type LogError } from './redact.js';
import { repoIdFor } from './repo-id.js';

export const LOG_DIR_ENV = 'AI_SDLC_LOG_DIR';
export const LOG_LEVEL_ENV = 'AI_SDLC_LOG_LEVEL';

export const LOG_LIMITS = {
  maxAgeDays: 14,
  maxDirBytes: 500 * 1024 * 1024,
  maxFileBytes: 100 * 1024 * 1024,
} as const;

export type LogLimits = { -readonly [K in keyof typeof LOG_LIMITS]: number };

export type LogComponent = 'orchestrator' | 'pipeline-cli' | 'control-service';

export interface LogRecord {
  v: 1;
  ts: string;
  level: LogLevel;
  component: LogComponent;
  msg: string;
  traceId?: string;
  taskId?: string;
  project?: string;
  session?: string;
  pid: number;
  attrs: Record<string, unknown>;
  err?: LogError;
}

export interface LogFields {
  attrs?: Record<string, unknown>;
  err?: unknown;
  /** The repository this record is about, when it is not the logger's own. */
  projectRoot?: string;
}

export type FileLog = Record<LogLevel, (msg: string, fields?: LogFields) => void>;

export interface FileLogOptions {
  env?: NodeJS.ProcessEnv;
  /** The repository records are about; default the working directory, `null` for none. */
  projectRoot?: string | null;
  now?: () => Date;
  limits?: Partial<LogLimits>;
}

const LEVELS: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const DAY_MS = 86_400_000;
const PRUNE_EVERY_MS = 3_600_000;
const PRUNE_EVERY_BYTES = 10 * 1024 * 1024;
const LOG_FILE = /^[a-z][a-z-]*-(\d{4}-\d{2}-\d{2})\.jsonl$/;
/** Left beside a file that reached its limit, so only one writer records it. */
const FULL_SUFFIX = '.full';

/** The log folder, or null when logging is off. */
export function resolveLogDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | null {
  const v = env[LOG_DIR_ENV]?.trim();
  if (v === 'off') return null;
  return v ? resolve(v) : join(home, '.ai-sdlc', 'logs');
}

export function logLevel(env: NodeJS.ProcessEnv = process.env): LogLevel {
  const v = env[LOG_LEVEL_ENV]?.trim().toLowerCase();
  return v && Object.hasOwn(LEVELS, v) ? (v as LogLevel) : 'info';
}

/** Delete log files past the age limit, then the oldest while the folder is over its size limit. */
export function pruneLogs(dir: string, now: Date, limits: LogLimits = LOG_LIMITS): void {
  const cutoff = new Date(now.getTime() - limits.maxAgeDays * DAY_MS).toISOString().slice(0, 10);
  const files: Array<{ path: string; day: string; size: number; mtime: number }> = [];
  for (const name of readdirSync(dir)) {
    const day = LOG_FILE.exec(name)?.[1];
    if (!day) continue;
    try {
      const st = statSync(join(dir, name));
      files.push({ path: join(dir, name), day, size: st.size, mtime: st.mtimeMs });
    } catch {
      // removed by another writer
    }
  }
  files.sort((a, b) => a.day.localeCompare(b.day) || a.mtime - b.mtime);
  let total = files.reduce((n, f) => n + f.size, 0);
  for (const f of files) {
    if (f.day >= cutoff && total <= limits.maxDirBytes) continue;
    rmSync(f.path, { force: true });
    rmSync(`${f.path}${FULL_SUFFIX}`, { force: true });
    total -= f.size;
  }
}

const sizeOf = (file: string): number => {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
};

const matching = (v: string | undefined, pattern: RegExp): string | undefined =>
  v && pattern.test(v) ? v : undefined;

export function createFileLog(component: LogComponent, opts: FileLogOptions = {}): FileLog {
  const limits: LogLimits = { ...LOG_LIMITS, ...opts.limits };
  let prunedDir = '';
  let prunedAt = 0;
  let written = 0;

  function write(level: LogLevel, msg: string, fields: LogFields = {}): void {
    try {
      const env = opts.env ?? process.env;
      if (LEVELS[level] < LEVELS[logLevel(env)]) return;
      const dir = resolveLogDir(env);
      if (!dir) return;
      const now = (opts.now ?? clockNow)();
      const file = join(dir, `${component}-${now.toISOString().slice(0, 10)}.jsonl`);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (
        prunedDir !== file ||
        now.getTime() - prunedAt >= PRUNE_EVERY_MS ||
        written >= PRUNE_EVERY_BYTES
      ) {
        prunedDir = file;
        prunedAt = now.getTime();
        written = 0;
        pruneLogs(dir, now, limits);
      }
      if (existsSync(`${file}${FULL_SUFFIX}`)) return;

      const root =
        fields.projectRoot ??
        (opts.projectRoot === null ? undefined : (opts.projectRoot ?? process.cwd()));
      const base = {
        v: 1 as const,
        ts: now.toISOString(),
        level,
        component,
        traceId: matching(env.AI_SDLC_TRACE_ID, /^[0-9a-f]{32}$/),
        taskId: matching(
          env.AI_SDLC_ACTIVE_TASK_ID || env.AI_SDLC_EXECUTOR_TASK,
          /^[A-Za-z]+-\d+(\.\d+)*$/,
        ),
        project: root === undefined ? undefined : repoIdFor(root),
        session: matching(env.AI_SDLC_HIERARCHY_SESSION, /^[A-Za-z0-9._:-]{1,120}$/),
        pid: process.pid,
      };
      const record: LogRecord = {
        ...base,
        msg: redactText(msg),
        attrs: sanitizeAttrs(fields.attrs),
        ...(fields.err === undefined ? {} : { err: sanitizeError(fields.err) }),
      };
      const line = `${JSON.stringify(record)}\n`;
      if (sizeOf(file) + Buffer.byteLength(line) > limits.maxFileBytes) {
        // Exclusive create: of all the processes writing this file, one records the stop.
        writeFileSync(`${file}${FULL_SUFFIX}`, '', { flag: 'wx', mode: 0o600 });
        const stop: LogRecord = {
          ...base,
          level: 'warn',
          msg: 'log file reached its size limit; no more records today',
          attrs: {},
        };
        appendFileSync(file, `${JSON.stringify(stop)}\n`, { mode: 0o600 });
        return;
      }
      appendFileSync(file, line, { mode: 0o600 });
      written += line.length;
    } catch {
      // logging is best effort and never fails the caller
    }
  }

  return {
    debug: (msg, fields) => write('debug', msg, fields),
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
  };
}
