/**
 * Escalation file for the model-less dispatch host (RFC-0058 phase 2, AISDLC-1035).
 *
 * A tick result the policy tables cannot classify is written under `<board>/escalations/` for the
 * planner, in the shape RFC-0056 OQ-5 names: the failure record, a log tail and a PR check summary.
 * The hooks module has no file API, so it calls this through `cli-hierarchy escalation-file`; the
 * dispatch model is never prompted.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { CommandRunner } from './types.js';

/** Lines of `notes` kept as the log tail. */
export const LOG_TAIL_LINES = 20;
/** Lines of `gh pr checks` kept as the check summary. */
export const CHECK_SUMMARY_LINES = 40;

/** What the file holds. */
export interface EscalationFile {
  schemaVersion: 'v1';
  taskId: string;
  message: string;
  createdAt: string;
  /** The task's verdict or diagnostic, or null when the board holds none. */
  failureRecord: Record<string, unknown> | null;
  /** The last lines of the failure record's notes. */
  logTail: string[];
  /** `gh pr checks` output for the task's pull request; empty when it has none or gh failed. */
  prCheckSummary: string[];
  /** AISDLC-1655, unclassified messages about a task only: messages folded into this file. */
  count?: number;
  /** When the latest folded message arrived. */
  lastSeenAt?: string;
  /** The latest folded message; `message` stays the first. */
  latestMessage?: string;
  /** When the planner was last to be told about this file. */
  announcedAt?: string;
}

export interface EscalationInputs {
  boardDir: string;
  taskId: string;
  message: string;
  now: Date;
  run: CommandRunner;
}

const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function readJson(file: string): Record<string, unknown> | null {
  if (!existsSync(file)) return null;
  try {
    const v = JSON.parse(readFileSync(file, 'utf-8')) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The same task and message is announced to the planner at most once in this window. */
export const ESCALATION_NOTIFY_WINDOW_MS = 60 * 60 * 1000;

/** The dispatch host's wording for a message it cannot classify; the group is the sender. */
const UNCLASSIFIED_RE = /^unclassified message from (.+?): /;

/** AISDLC-1655: the sender of an unclassified message about a known task, or undefined when the key is the text. */
function foldSender(taskId: string, message: string): string | undefined {
  return taskId === 'UNKNOWN' ? undefined : UNCLASSIFIED_RE.exec(message)?.[1];
}

/**
 * AISDLC-1551: an open (unanswered) file for the same task, message and head, of any age, or undefined. An answered
 * file (`answeredAt` or a `.answered` marker) never matches. Unreadable files never match.
 * Without this, a failure that persisted wrote a new file every tick (6,777 on one board).
 *
 * AISDLC-1655: an unclassified message about a task matches on sender and task alone, whatever its text or head,
 * because a session refusing the same work words each reply differently (105 files for one deadlock).
 */
function findExistingEscalation(
  dir: string,
  taskId: string,
  message: string,
  failureRecord: Record<string, unknown> | null,
): string | undefined {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return undefined;
  }
  const prefix = `${taskId}-`;
  const head = JSON.stringify(failureRecord);
  const sender = foldSender(taskId, message);
  for (const name of names) {
    if (!name.startsWith(prefix) || !/^\d+\.json$/.test(name.slice(prefix.length))) continue;
    if (names.includes(`${name.slice(0, -'.json'.length)}.answered`)) continue;
    const file = path.join(dir, name);
    const prior = readJson(file);
    if (!prior || prior.taskId !== taskId || prior.answeredAt) continue;
    if (sender !== undefined) {
      if (foldSender(taskId, String(prior.message)) === sender) return file;
    } else if (prior.message === message) {
      if (JSON.stringify(prior.failureRecord ?? null) === head) return file;
    }
  }
  return undefined;
}

/** Count one more message into an open file. Returns true when the planner was told inside the notify window. */
function foldMessage(file: string, message: string, now: Date): boolean {
  const prior = readJson(file) as unknown as EscalationFile;
  const announced = Date.parse(prior.announcedAt ?? '');
  const quiet = now.getTime() - announced < ESCALATION_NOTIFY_WINDOW_MS;
  const body: EscalationFile = {
    ...prior,
    count: (prior.count ?? 1) + 1,
    lastSeenAt: now.toISOString(),
    latestMessage: message,
    announcedAt: quiet ? prior.announcedAt : now.toISOString(),
  };
  writeFileSync(file, JSON.stringify(body, null, 2) + '\n', 'utf-8');
  return quiet;
}

/**
 * Write the escalation file, or return the path of the open one already written. `quiet` is true when an
 * unclassified message was folded into a file the planner heard of inside the window: send nothing.
 * @throws on an invalid task id.
 */
export function writeEscalationFile(inputs: EscalationInputs): { file: string; quiet?: boolean } {
  const { boardDir, taskId, message, now, run } = inputs;
  if (!TASK_ID_RE.test(taskId)) throw new Error(`'${taskId}' is not a valid task id`);
  const failureRecord =
    readJson(path.join(boardDir, 'failed', `${taskId}.diagnostic.json`)) ??
    readJson(path.join(boardDir, 'failed', `${taskId}.verdict.json`)) ??
    readJson(path.join(boardDir, 'done', `${taskId}.verdict.json`));
  const dir = path.join(boardDir, 'escalations');
  const existing = findExistingEscalation(dir, taskId, message, failureRecord);
  const folds = foldSender(taskId, message) !== undefined;
  if (existing) {
    return folds
      ? { file: existing, quiet: foldMessage(existing, message, now) }
      : { file: existing };
  }
  const notes = typeof failureRecord?.notes === 'string' ? failureRecord.notes : '';
  const logTail = notes.split('\n').filter(Boolean).slice(-LOG_TAIL_LINES);
  const pr = failureRecord?.prNumber;
  let prCheckSummary: string[] = [];
  if (typeof pr === 'number' && Number.isInteger(pr) && pr > 0) {
    const r = run('gh', ['pr', 'checks', String(pr)]);
    prCheckSummary = r.stdout.split('\n').filter(Boolean).slice(0, CHECK_SUMMARY_LINES);
  }
  const body: EscalationFile = {
    schemaVersion: 'v1',
    taskId,
    message,
    createdAt: now.toISOString(),
    failureRecord,
    logTail,
    prCheckSummary,
    ...(folds
      ? {
          count: 1,
          lastSeenAt: now.toISOString(),
          latestMessage: message,
          announcedAt: now.toISOString(),
        }
      : {}),
  };
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${taskId}-${now.getTime()}.json`);
  writeFileSync(file, JSON.stringify(body, null, 2) + '\n', 'utf-8');
  return { file };
}

/**
 * AISDLC-1190: tell the planner about a new escalation file, one line. A repeat of the same
 * task and message inside the window is not sent again; a failed send is not recorded, so a retry goes out.
 * Returns whether a line was sent.
 */
export function notifyEscalation(
  boardDir: string,
  taskId: string,
  message: string,
  file: string,
  now: Date,
  notify: (text: string) => void,
): boolean {
  const ledger = path.join(boardDir, 'escalations', '.notified.json');
  let seen: Record<string, number>;
  try {
    seen = JSON.parse(readFileSync(ledger, 'utf-8')) as Record<string, number>;
  } catch {
    seen = {};
  }
  const key = `${taskId}|${message}`;
  const at = seen[key];
  if (typeof at === 'number' && now.getTime() - at < ESCALATION_NOTIFY_WINDOW_MS) return false;
  try {
    notify(`Escalation for ${taskId}: ${message.replace(/[\r\n]+/g, ' ')} (see ${file})`);
  } catch {
    return false;
  }
  const fresh = Object.fromEntries(
    Object.entries({ ...seen, [key]: now.getTime() }).filter(
      ([, t]) => now.getTime() - t < ESCALATION_NOTIFY_WINDOW_MS,
    ),
  );
  writeFileSync(ledger, JSON.stringify(fresh) + '\n', 'utf-8');
  return true;
}

/**
 * Mark answered every open file of one task whose `message` matches, with the reason in the `.answered`
 * marker (AISDLC-1893): the condition the file reported is over. Returns the names marked.
 */
export function answerEscalationFiles(
  boardDir: string,
  taskId: string,
  message: RegExp,
  reason: string,
  now: Date,
): string[] {
  const dir = path.join(boardDir, 'escalations');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const answered: string[] = [];
  for (const name of names) {
    if (!name.startsWith(`${taskId}-`) || !/^\d+\.json$/.test(name.slice(taskId.length + 1)))
      continue;
    const marker = `${name.slice(0, -'.json'.length)}.answered`;
    if (names.includes(marker)) continue;
    const body = readJson(path.join(dir, name));
    if (!body || body.answeredAt || !message.test(String(body.message))) continue;
    writeFileSync(path.join(dir, marker), `${reason} (closed ${now.toISOString()})\n`, 'utf-8');
    answered.push(name);
  }
  return answered;
}

/** A `CANARY-*` escalation file older than one canary interval is closed even when it is the newest. */
export const CANARY_STALE_MS = 24 * 60 * 60 * 1000;

export interface CloseEscalationResult {
  dryRun: boolean;
  /** Files marked answered (or that would be, in a dry run). */
  closed: { file: string; reason: string }[];
}

/**
 * The default planner name and every planner entry of the roster; an unreadable roster adds none. Read as
 * plain JSON: `roster.js` loads `@ai-sdlc/reference`, which the CLI entry must not load up front.
 */
function plannerNames(boardDir: string): Set<string> {
  const sessions = readJson(path.join(boardDir, 'hierarchy.json'))?.sessions;
  const names = new Set(['planner']);
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (s?.role === 'planner' && typeof s.name === 'string') names.add(s.name);
  }
  return names;
}

/**
 * Mark old `CANARY-*` files and duplicate files of one task answered, with the reason in the `.answered`
 * marker (AISDLC-1711). The newest unanswered file of a real task stays open. Nothing is deleted; `TICK-*`
 * files are left to the tick.
 *
 * AISDLC-1831: an `UNKNOWN` file holding an unclassified message from the planner is closed even when it is
 * the newest, because it asks the planner to answer itself.
 */
export function closeEscalationFiles(
  boardDir: string,
  now: Date,
  opts: { dryRun?: boolean } = {},
): CloseEscalationResult {
  const dryRun = opts.dryRun === true;
  const dir = path.join(boardDir, 'escalations');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return { dryRun, closed: [] };
  }
  const present = new Set(names);
  const planners = plannerNames(boardDir);
  const closed: CloseEscalationResult['closed'] = [];
  const byTask = new Map<string, { file: string; at: number }[]>();
  for (const file of names) {
    const m = /^(.+)-(\d+)\.json$/.exec(file);
    if (!m || file.startsWith('.') || file.startsWith('TICK-')) continue;
    if (present.has(`${file.slice(0, -'.json'.length)}.answered`)) continue;
    const body = readJson(path.join(dir, file));
    if (body?.answeredAt) continue;
    const sender = UNCLASSIFIED_RE.exec(String(body?.message))?.[1];
    if (m[1] === 'UNKNOWN' && sender !== undefined && planners.has(sender)) {
      closed.push({ file, reason: `unclassified message from the planner (${sender})` });
      continue;
    }
    const files = byTask.get(m[1]!) ?? [];
    files.push({ file, at: Number(m[2]) });
    byTask.set(m[1]!, files);
  }
  for (const [taskId, files] of byTask) {
    files.sort((a, b) => b.at - a.at);
    const newest = files[0]!;
    for (const { file, at } of files) {
      if (taskId.startsWith('CANARY-') && now.getTime() - at >= CANARY_STALE_MS) {
        closed.push({ file, reason: 'old canary file' });
      } else if (file !== newest.file) {
        closed.push({ file, reason: `duplicate of ${newest.file}, the newest file of ${taskId}` });
      }
    }
  }
  closed.sort((a, b) => a.file.localeCompare(b.file));
  if (!dryRun) {
    for (const c of closed) {
      writeFileSync(
        path.join(dir, `${c.file.slice(0, -'.json'.length)}.answered`),
        `${c.reason} (closed ${now.toISOString()})\n`,
        'utf-8',
      );
    }
  }
  return { dryRun, closed };
}
