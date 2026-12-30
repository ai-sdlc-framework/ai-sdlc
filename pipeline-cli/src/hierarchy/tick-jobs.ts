/**
 * Detached tick jobs (AISDLC-1681.1).
 *
 * The slow parts of the dispatch tick run in a child the tick never waits for. The tick issues
 * a one-use ticket in `<board>/tick-jobs/<name>.running.json`, the child writes
 * `<name>.result.json`, and the next tick takes that result. One child per job at a time, and
 * the tick takes the result before it starts the next one.
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { appendUpkeepNote } from './tick-log.js';

export const TICK_JOB_NAMES = ['parent-upkeep', 'land', 'red-main', 'model-routing'] as const;
export type TickJobName = (typeof TICK_JOB_NAMES)[number];

/** A job older than this no longer blocks the next one (the reconcile lock's stale age). */
export const TICK_JOB_STALE_MS = 10 * 60 * 1000;

/** AISDLC-1751: checking main installs, builds and tests, which outlasts the default. */
const STALE_MS: Partial<Record<TickJobName, number>> = { 'red-main': 60 * 60 * 1000 };

export type TickJobSpawn = (args: string[], cwd: string) => number | undefined;

interface Running {
  ticket: string;
  startedAt: string;
  pid?: number;
}

const jobFile = (boardDir: string, name: TickJobName, kind: 'running' | 'result'): string =>
  path.join(boardDir, 'tick-jobs', `${name}.${kind}.json`);

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf-8')) as T;
  } catch {
    return undefined;
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value) + '\n', 'utf-8');
  renameSync(`${file}.tmp`, file);
}

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** Start `cli-hierarchy` detached; the child outlives the tick and shares no stdio with it. */
export const spawnTickJob: TickJobSpawn = (args, cwd) => {
  const bin = fileURLToPath(new URL('../../bin/cli-hierarchy.mjs', import.meta.url));
  const child = spawn(process.execPath, [bin, ...args], { cwd, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return child.pid;
};

export interface StartTickJob {
  boardDir: string;
  name: TickJobName;
  /** Flags handed on to the child (`--board-dir`, `--work-dir`). */
  flags: string[];
  cwd: string;
  now: Date;
  spawn?: TickJobSpawn;
  isAlive?: (pid: number) => boolean;
}

/** Start the job unless one is still running. Never waits and never throws. */
export function startTickJob(o: StartTickJob): boolean {
  try {
    const file = jobFile(o.boardDir, o.name, 'running');
    const prior = readJson<Running>(file);
    if (prior) {
      const alive = prior.pid !== undefined && (o.isAlive ?? pidAlive)(prior.pid);
      if (
        alive &&
        o.now.getTime() - Date.parse(prior.startedAt) < (STALE_MS[o.name] ?? TICK_JOB_STALE_MS)
      )
        return false;
      appendUpkeepNote(o.boardDir, `tick job ${o.name} ended without a result`, o.now);
    }
    const running: Running = { ticket: randomUUID(), startedAt: o.now.toISOString() };
    writeJson(file, running);
    const pid = (o.spawn ?? spawnTickJob)(
      ['tick-job', o.name, ...o.flags, '--ticket', running.ticket],
      o.cwd,
    );
    // A child that already finished has removed the marker; leave it removed.
    if (pid !== undefined && readJson<Running>(file)?.ticket === running.ticket) {
      writeJson(file, { ...running, pid });
    }
    return pid !== undefined;
  } catch (err) {
    appendUpkeepNote(
      o.boardDir,
      `tick job ${o.name} not started: ${(err as Error).message}`,
      o.now,
    );
    return false;
  }
}

/** True when a tick issued this ticket for this job and it has not finished. */
export function holdsTickTicket(boardDir: string, name: TickJobName, ticket: string): boolean {
  return readJson<Running>(jobFile(boardDir, name, 'running'))?.ticket === ticket;
}

/** Publish the result (if any) and release the job. */
export function finishTickJob(boardDir: string, name: TickJobName, result: unknown): void {
  if (result !== undefined) writeJson(jobFile(boardDir, name, 'result'), result);
  rmSync(jobFile(boardDir, name, 'running'), { force: true });
}

/** The finished job's result, handed out once. */
export function takeTickJobResult<T>(boardDir: string, name: TickJobName): T | undefined {
  const file = jobFile(boardDir, name, 'result');
  const result = readJson<T>(file);
  if (result !== undefined) rmSync(file, { force: true });
  return result;
}
