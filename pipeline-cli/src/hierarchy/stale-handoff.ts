/**
 * Stale-handoff detection (AISDLC-1466): a session that was cleared or restarted without a handoff
 * written after its last work (a manual `/clear`, a crash, host compaction, a forced restart) leaves
 * its successor reading a handoff that predates that work. This module notices the gap and points
 * the successor at the previous transcript.
 *
 * Three small records live under `<board-dir>/handoff/`:
 *   - `written-<name>.json`: every explicit `handoff write` (and the restart path's write) records
 *     when it ran and which transcript the session had then.
 *   - `seen-<name>.json`: every `handoff read` or `write` records the session (id and transcript)
 *     that called it, so a new session id later reveals a restart or a crash.
 *   - `stale-<name>.json`: the newest stale finding, naming the previous transcript. It is printed by
 *     every `handoff read` until a later `handoff write` supersedes it.
 *
 * The transcript itself is the record of every clear: Claude Code appends a `SessionStart:clear`
 * marker for each one, whatever caused it. A clear is stale when transcript turns sit between
 * the last handoff write (plus a grace) and that marker; a new session is stale when the previous
 * session's transcript has turns after the last handoff write (plus the grace). The module's own
 * rotation writes the handoff as code right before its clear, so it is never stale.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_LAST_TURNS,
  DEFAULT_MAX_CHARS,
  formatDigest,
  readEvents,
  sliceWindow,
  type DigestEvent,
  type RecallResult,
  type TranscriptSource,
} from './transcript-recall.js';
import type { HierarchyRole } from './types.js';

export const STALE_HEADING = '## STALE HANDOFF';
/** Turns this soon after a handoff write belong to it (the write's own tool call and reply). */
export const STALE_GRACE_MS = 2 * 60 * 1000;

const SAFE_SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** One session as a record saw it. */
export interface SessionMark {
  at: string;
  sessionId?: string;
  transcript?: string;
}

/** The newest stale finding for a session name. */
export interface StaleRecord {
  /** The transcript holding the work the handoff does not cover. */
  previousTranscript: string;
  previousSessionId?: string;
  /** `clear`: the same transcript was cleared; `restart`: a new session replaced the previous one. */
  kind: 'clear' | 'restart';
  /** Timestamp (seconds precision) of the clear marker, for `clear`. */
  clearAt?: string;
  /** The last handoff write, or null when none was ever recorded. */
  handoffAt: string | null;
  /** Transcript turns (prompts, replies, tool calls) after the handoff write. */
  activity: number;
  detectedAt: string;
}

function recordPath(boardDir: string, kind: 'written' | 'seen' | 'stale', name: string): string {
  if (!SAFE_SESSION.test(name)) throw new Error(`'${name}' is not a valid session name`);
  return path.join(boardDir, 'handoff', `${kind}-${name}.json`);
}

function readJson<T>(file: string): T | undefined {
  try {
    const v = JSON.parse(readFileSync(file, 'utf-8')) as unknown;
    return v && typeof v === 'object' ? (v as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

function markOf(src: Pick<TranscriptSource, 'file' | 'sessionId'>, now: Date): SessionMark {
  return {
    at: now.toISOString(),
    ...(src.sessionId ? { sessionId: src.sessionId } : {}),
    ...(src.file ? { transcript: src.file } : {}),
  };
}

/** Record an explicit handoff write for `name` (and the session that made it). */
export function recordHandoffWritten(
  boardDir: string,
  name: string,
  src: Pick<TranscriptSource, 'file' | 'sessionId'>,
  now: Date,
): void {
  const mark = markOf(src, now);
  writeJson(recordPath(boardDir, 'written', name), mark);
  if (src.file) writeJson(recordPath(boardDir, 'seen', name), mark);
}

export function readHandoffWritten(boardDir: string, name: string): SessionMark | undefined {
  const r = readJson<SessionMark>(recordPath(boardDir, 'written', name));
  return r && typeof r.at === 'string' ? r : undefined;
}

export function readStaleRecord(boardDir: string, name: string): StaleRecord | undefined {
  const r = readJson<StaleRecord>(recordPath(boardDir, 'stale', name));
  return r && typeof r.previousTranscript === 'string' && typeof r.detectedAt === 'string'
    ? r
    : undefined;
}

function eventsOf(file: string): DigestEvent[] {
  try {
    return existsSync(file) ? readEvents(file, false) : [];
  } catch {
    return [];
  }
}

/** Turns before index `end` stamped after `after` (seconds precision; null counts every turn). */
function activity(events: DigestEvent[], after: string | null, end: number): number {
  let n = 0;
  for (let i = 0; i < end; i++) {
    const e = events[i] as DigestEvent;
    if (e.kind !== 'clear' && (after === null || e.ts > after)) n++;
  }
  return n;
}

/**
 * Compare the last handoff write with what the transcripts say happened since. Returns the finding,
 * or undefined when the handoff covers everything up to the last clear or restart. Never throws.
 */
export function detectStaleHandoff(
  boardDir: string,
  name: string,
  src: TranscriptSource,
  now: Date,
  graceMs = STALE_GRACE_MS,
): StaleRecord | undefined {
  try {
    if (!src.file) return undefined;
    const written = readHandoffWritten(boardDir, name);
    const seen = readJson<SessionMark>(recordPath(boardDir, 'seen', name));
    const handoffAt = written?.at ?? null;
    const after =
      handoffAt === null
        ? null
        : new Date(Date.parse(handoffAt) + graceMs).toISOString().slice(0, 19);
    const base = { handoffAt, detectedAt: now.toISOString() };
    // A restart or crash: the newest session a record saw is not this one.
    const prior = [
      seen,
      written,
      src.dying
        ? { at: src.dying.at, sessionId: src.dying.sessionId, transcript: src.dying.file }
        : undefined,
    ].find(
      (m) =>
        m?.transcript &&
        m.transcript !== src.file &&
        (!src.sessionId || m.sessionId !== src.sessionId),
    );
    if (prior?.transcript) {
      const events = eventsOf(prior.transcript);
      const n = activity(events, after, events.length);
      if (n > 0) {
        return {
          previousTranscript: prior.transcript,
          ...(prior.sessionId ? { previousSessionId: prior.sessionId } : {}),
          kind: 'restart',
          activity: n,
          ...base,
        };
      }
    }
    // A clear keeps the transcript: turns between the handoff write and the last clear marker.
    const events = eventsOf(src.file);
    let last = -1;
    events.forEach((e, i) => {
      if (e.kind === 'clear') last = i;
    });
    if (last < 0) return undefined;
    const clearAt = (events[last] as DigestEvent).ts;
    if (handoffAt !== null && clearAt <= handoffAt.slice(0, 19)) return undefined;
    const n = activity(events, after, last);
    if (n === 0) return undefined;
    return {
      previousTranscript: src.file,
      ...(src.sessionId ? { previousSessionId: src.sessionId } : {}),
      kind: 'clear',
      clearAt,
      activity: n,
      ...base,
    };
  } catch {
    return undefined;
  }
}

/**
 * The `handoff read` side: detect, keep the newest finding, record this session as seen, and return
 * the finding to print (one newer than the last handoff write), if any. Never throws.
 */
export function staleHandoffForRead(
  boardDir: string,
  name: string,
  src: TranscriptSource,
  now: Date,
): StaleRecord | undefined {
  try {
    const found = detectStaleHandoff(boardDir, name, src, now);
    if (found) writeJson(recordPath(boardDir, 'stale', name), found);
    if (src.file) writeJson(recordPath(boardDir, 'seen', name), markOf(src, now));
    const rec = readStaleRecord(boardDir, name);
    const written = readHandoffWritten(boardDir, name);
    return rec && (!written || rec.detectedAt > written.at) ? rec : undefined;
  } catch {
    return undefined;
  }
}

/** The `## STALE HANDOFF` section `handoff read` prints above the handoff. */
export function renderStaleSection(rec: StaleRecord, role: HierarchyRole, name: string): string {
  const what =
    rec.kind === 'clear'
      ? `This session was cleared at ${rec.clearAt ?? '?'}Z`
      : `The previous session${rec.previousSessionId ? ` (${rec.previousSessionId})` : ''} ended (restart, crash or forced restart)`;
  const since = rec.handoffAt ? `the last handoff write (${rec.handoffAt})` : 'any handoff write';
  return [
    STALE_HEADING,
    '',
    `${what} with ${rec.activity} transcript turn(s) after ${since}: the handoff below predates that work.`,
    `Previous transcript: \`${rec.previousTranscript}\``,
    `Before acting, recall it: \`cli-hierarchy transcript recall --role ${role} --name ${name} --previous\``,
    'Treat the RESUME HERE block below as possibly out of date until the recall is read.',
  ].join('\n');
}

/** Digest of the previous transcript a stale finding names: its last turns before the clear. */
export function recallPrevious(
  rec: StaleRecord,
  turns = DEFAULT_LAST_TURNS,
  maxChars = DEFAULT_MAX_CHARS,
): RecallResult {
  try {
    let events = readEvents(rec.previousTranscript, false);
    if (rec.kind === 'clear' && rec.clearAt) {
      let cut = -1;
      events.forEach((e, i) => {
        if (e.kind === 'clear' && e.ts === rec.clearAt) cut = i;
      });
      if (cut >= 0) events = events.slice(0, cut);
    }
    // AISDLC-1547: the handoff covers everything up to its last write; digest only the turns after it.
    let writeAt: string | undefined;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i] as (typeof events)[number];
      if (e.kind === 'T' && /\bhandoff write\b/.test(e.text)) {
        writeAt = e.ts;
        events = events.slice(i + 1);
        break;
      }
    }
    const out = formatDigest(sliceWindow(events, { mode: 'last-turns', turns }).events, maxChars);
    if (writeAt) out.notices.unshift(`digest starts after the handoff write at ${writeAt}`);
    if (!out.digest) out.notices.push('no digestible turns in the previous transcript');
    return out;
  } catch {
    return {
      digest: '',
      notices: [`transcript unreadable: ${path.basename(rec.previousTranscript)}`],
    };
  }
}
