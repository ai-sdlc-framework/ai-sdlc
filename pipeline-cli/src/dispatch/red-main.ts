/**
 * Board side of "red on main" (AISDLC-1751): the record a red verification writes, the park of the
 * task's manifest, and the re-entry once none of the task's recorded items fails in the same command
 * on a later `origin/main`.
 *
 * Records live in `<board>/red-main/<task-id>.json`. A record without `parkedAt` belongs to a run
 * that has not completed yet and is ignored by the tick. No decision record is opened here.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { ensureBoardDirs, TASK_ID_RE, unblockManifest } from './board.js';
import type { DispatchManifest } from './types.js';
import { oneLine } from './verdict-fields.js';

/** Cause code of the verdict of a task that waits for main. */
export const WAITING_FOR_MAIN_CAUSE = 'waiting-for-main';
/** The park reason shown on the board. */
export const WAITING_FOR_MAIN_REASON = 'waiting for main';

/** What one red-on-main verification found. */
export interface RedMainRecord {
  schemaVersion: 'v1';
  taskId: string;
  /** The command run on main; only a configured command or a package `test` is ever re-run. */
  command: string;
  /** Failing files or test names the task shared with main: what it waits for. */
  items: string[];
  /** `origin/main` the command was last run at without releasing the task. */
  mainSha: string;
  detectedAt: string;
  /** Set when the manifest was parked. */
  parkedAt?: string;
}

/** The outcome of re-running one command on main. */
export interface RedMainCheck {
  command: string;
  sha: string;
  passed: boolean;
  /** What fails in a red run; absent when the run passed or could not be read. */
  items?: string[];
  /** When the job that ran it started; a task parked later is not judged by it. */
  startedAt: string;
}

const dirOf = (boardDir: string): string => path.join(boardDir, 'red-main');
const recordPath = (boardDir: string, taskId: string): string =>
  path.join(dirOf(boardDir), `${taskId}.json`);
const causesPath = (boardDir: string): string => path.join(dirOf(boardDir), 'causes.state');

function writeAtomic(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf-8');
  renameSync(tmp, file);
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf-8')) as T;
  } catch {
    return undefined;
  }
}

export function readRedMain(boardDir: string, taskId: string): RedMainRecord | undefined {
  if (!TASK_ID_RE.test(taskId)) return undefined;
  const r = readJson<RedMainRecord>(recordPath(boardDir, taskId));
  const ok =
    r?.schemaVersion === 'v1' &&
    r.taskId === taskId &&
    typeof r.command === 'string' &&
    typeof r.mainSha === 'string' &&
    Array.isArray(r.items);
  return ok ? r : undefined;
}

export function writeRedMain(boardDir: string, record: RedMainRecord): void {
  if (!TASK_ID_RE.test(record.taskId)) throw new Error('red-main: invalid task id');
  writeAtomic(recordPath(boardDir, record.taskId), record);
}

export function removeRedMain(boardDir: string, taskId: string): void {
  if (TASK_ID_RE.test(taskId)) rmSync(recordPath(boardDir, taskId), { force: true });
}

/** The records of parked tasks. */
export function listParkedRedMain(boardDir: string): RedMainRecord[] {
  let names: string[];
  try {
    names = readdirSync(dirOf(boardDir));
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.json'))
    .sort()
    .flatMap((n) => {
      const r = readRedMain(boardDir, n.slice(0, -'.json'.length));
      return r?.parkedAt ? [r] : [];
    });
}

/** True when `taskId` is parked waiting for main. */
export function isWaitingForMain(boardDir: string, taskId: string): boolean {
  return readRedMain(boardDir, taskId)?.parkedAt !== undefined;
}

/** The failing items as one bounded printable line. */
export function itemsLine(items: readonly string[], max = 1500): string {
  const shown: string[] = [];
  let length = 0;
  for (const item of items) {
    const text = oneLine(item, 200);
    if (length + text.length + 2 > max) break;
    shown.push(text);
    length += text.length + 2;
  }
  const more = items.length - shown.length;
  return `${shown.join(', ')}${more > 0 ? ` (+${more} more)` : ''}`;
}

/** The verdict notes: command, failing items and main's sha. */
export function redMainNotes(r: RedMainRecord): string {
  return `${WAITING_FOR_MAIN_REASON}: \`${oneLine(r.command, 200)}\` fails the same way on origin/main ${r.mainSha.slice(0, 9)}: ${itemsLine(r.items)}`;
}

/** Move the claimed manifest to `blocked/` with the reason `waiting for main`. */
export function parkWaitingForMain(
  boardDir: string,
  manifest: DispatchManifest,
  by: string,
  now: Date,
): void {
  const record = readRedMain(boardDir, manifest.taskId);
  if (!record) throw new Error(`red-main: no record for ${manifest.taskId}`);
  ensureBoardDirs(boardDir);
  const at = now.toISOString();
  writeAtomic(path.join(boardDir, 'blocked', `${manifest.taskId}.dispatch.json`), {
    ...manifest,
    block: { blockedAt: at, blockedBy: by, reason: WAITING_FOR_MAIN_REASON },
  });
  for (const suffix of ['.dispatch.json', '.state.json', '.resume.json']) {
    rmSync(path.join(boardDir, 'inflight', `${manifest.taskId}${suffix}`), { force: true });
  }
  writeRedMain(boardDir, { ...record, parkedAt: at });
}

/** True when the check shows that nothing `record` waits for fails any more. */
function releases(check: RedMainCheck, record: RedMainRecord): boolean {
  if (check.passed) return true;
  const failing = check.items;
  // A file or suite that fails as a whole (load error, hook) covers the tests under it.
  const covers = (item: string): boolean =>
    failing!.some((f) => item === f || item.startsWith(`${f} > `));
  return failing !== undefined && !record.items.some(covers);
}

/** The note the re-entered round receives; `passed` is false while other things still fail. */
export function rebaseNote(record: RedMainRecord, sha: string, passed = true): string {
  const command = `\`${oneLine(record.command, 200)}\``;
  const at = `origin/main ${sha.slice(0, 9)}`;
  return (
    (passed
      ? `main is green again: ${command} passes on ${at}. `
      : `what this task waited for is repaired: none of it fails in ${command} on ${at}, ` +
        'though the command still fails there on other items. ') +
    'Rebase and rerun: the pipeline rebases this branch onto origin/main before your round; ' +
    'run the verification commands again and change nothing else.'
  );
}

/**
 * Return one parked task to the queue with the rebase note, and drop its record so it happens once.
 * The `blocked` verdict is kept under `red-main/history/`. False when the manifest is gone or held
 * for another reason.
 */
export function reenterFromMain(
  boardDir: string,
  record: RedMainRecord,
  sha: string,
  now: Date,
  passed = true,
): boolean {
  const file = path.join(boardDir, 'blocked', `${record.taskId}.dispatch.json`);
  const manifest = readJson<DispatchManifest>(file);
  if (manifest?.block?.reason !== WAITING_FOR_MAIN_REASON) {
    removeRedMain(boardDir, record.taskId);
    return false;
  }
  writeAtomic(file, {
    ...manifest,
    resume: {
      ...manifest.resume,
      note: rebaseNote(record, sha, passed),
      resumedAt: now.toISOString(),
      resumedBy: 'dispatch-tick',
      priorOutcome: 'blocked',
      developerRound: true,
      rebaseOntoMain: true,
    },
  });
  const verdict = path.join(boardDir, 'failed', `${record.taskId}.verdict.json`);
  if (existsSync(verdict)) {
    const history = path.join(dirOf(boardDir), 'history');
    mkdirSync(history, { recursive: true });
    renameSync(verdict, path.join(history, `${record.taskId}.${now.getTime()}.verdict.json`));
  }
  unblockManifest(boardDir, record.taskId);
  removeRedMain(boardDir, record.taskId);
  return true;
}

/** One key per red-main cause: the command and what fails in it. */
export function causeKey(r: Pick<RedMainRecord, 'command' | 'items'>): string {
  return createHash('sha256')
    .update(JSON.stringify([r.command, [...r.items].sort()]))
    .digest('hex');
}

export interface RedMainTickOptions {
  boardDir: string;
  now: () => Date;
  /** Results of the last finished check of main. */
  checks?: readonly RedMainCheck[];
  /** Sends one line to the planner; throws when it cannot, and the next tick retries. */
  notifyPlanner: (text: string) => void;
}

export interface RedMainTickReport {
  reentered: string[];
  notified: number;
  /** True while a task waits, so main has to be checked again. */
  waiting: boolean;
}

/** The mechanical part of the tick: re-enter what main has released, report each new cause once. */
export function runRedMainTick(o: RedMainTickOptions): RedMainTickReport {
  const report: RedMainTickReport = { reentered: [], notified: 0, waiting: false };
  const sent = readJson<Record<string, string>>(causesPath(o.boardDir)) ?? {};
  let dirty = false;
  for (const check of o.checks ?? []) {
    const newer = new Set<string>();
    const released = new Set<string>();
    for (const r of listParkedRedMain(o.boardDir)) {
      if (r.command !== check.command) continue;
      if (Date.parse(r.parkedAt!) > Date.parse(check.startedAt)) {
        newer.add(causeKey(r));
        continue;
      }
      if (!releases(check, r)) {
        writeRedMain(o.boardDir, { ...r, mainSha: check.sha });
        continue;
      }
      released.add(causeKey(r));
      if (reenterFromMain(o.boardDir, r, check.sha, o.now(), check.passed)) {
        report.reentered.push(r.taskId);
      }
    }
    // The next time a released cause, or a command that passed, turns red it is a new cause.
    const over = Object.entries(sent).filter(
      ([key, c]) => c === check.command && !newer.has(key) && (check.passed || released.has(key)),
    );
    for (const [key] of over) delete sent[key];
    if (over.length > 0 || released.size > 0) dirty = true;
  }
  const parked = listParkedRedMain(o.boardDir);
  report.waiting = parked.length > 0;
  for (const r of parked) {
    const key = causeKey(r);
    if (sent[key]) continue;
    try {
      o.notifyPlanner(
        `main is red: \`${oneLine(r.command, 200)}\` fails on ${r.mainSha.slice(0, 9)}: ${itemsLine(r.items)}. Tasks wait for main and resume by themselves; repair main.`,
      );
    } catch {
      continue;
    }
    sent[key] = r.command;
    dirty = true;
    report.notified += 1;
  }
  if (dirty) writeAtomic(causesPath(o.boardDir), sent);
  return report;
}
