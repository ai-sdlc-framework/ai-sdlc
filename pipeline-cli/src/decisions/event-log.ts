/**
 * RFC-0035 Decision Catalog event log — append-only JSONL substrate.
 *
 * Layout: `<workDir>/.ai-sdlc/_decisions/events.jsonl` (OQ-1 resolution —
 * sibling to RFC-0015's existing `events.jsonl` substrate, kept under
 * `.ai-sdlc/` rather than `$ARTIFACTS_DIR/` because Decisions are
 * first-class workspace artefacts the operator wants checked in / replayed
 * across worktrees, not transient run artefacts).
 *
 * Per OQ-1: events are never mutated or reordered. Schema evolution is
 * additive only (new event types appended). The reader tolerates unknown
 * event types (forward-compat) and silently skips malformed lines (the
 * file is operator-edited in degraded scenarios, so we don't abort on
 * a single bad line).
 *
 * @module decisions/event-log
 */

import type { GovernanceChange } from './governance-fallback.js';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { now as clockNow } from '../clock.js';

import {
  formatDecisionId,
  validateDecisionEvent,
  type AutoExpiredEvent,
  type DecisionEscalation,
  type DecisionEvent,
  type DecisionOpenedEvent,
  type DecisionPriority,
  type EscalationTier,
  type OperatorAnsweredEvent,
  type OperatorPromptEvidence,
  type SupersededEvent,
  type DecisionWithdrawnEvent,
  type KpiAcknowledgedEvent,
  type KpiAlarmEventsEvent,
  type KpiMitigationEvent,
  type RoutingChangedEvent,
  type TimeboxExtendedEvent,
} from './decision-record.js';

// ── Path resolution ──────────────────────────────────────────────────────────

/**
 * Resolve the decisions directory: `<workDir>/.ai-sdlc/_decisions`.
 */
export function resolveDecisionsDir(workDir: string = process.cwd()): string {
  return join(workDir, '.ai-sdlc', '_decisions');
}

/**
 * Resolve the per-event directory: `<workDir>/.ai-sdlc/_decisions/events/`
 * (AISDLC-719). One file per event, so two pull requests that each record a
 * decision add distinct paths and merge without a text conflict.
 */
export function resolveEventsDir(workDir: string = process.cwd()): string {
  return join(resolveDecisionsDir(workDir), 'events');
}

/**
 * Resolve the LEGACY event log path: `<workDir>/.ai-sdlc/_decisions/events.jsonl`.
 * Still read (never written by default) so existing history stays visible.
 */
export function resolveEventLogPath(workDir: string = process.cwd()): string {
  return join(resolveDecisionsDir(workDir), 'events.jsonl');
}

function ensureParentDir(path: string): void {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

// ── File lock (AISDLC-395 round-1 MAJOR #2) ──────────────────────────────────

/**
 * Cross-process advisory lock around the event log. Used by callers that
 * need atomic `nextDecisionId()` + `appendDecisionEvent()` so two concurrent
 * orchestrator ticks cannot allocate the same DEC-NNNN id.
 *
 * Implementation: `open(path, 'wx')` (O_CREAT | O_EXCL) on a sibling
 * `<events.jsonl>.lock` file. The first process to win creates the file;
 * concurrent attempts get EEXIST and retry. Stale locks (older than
 * `STALE_LOCK_MS`) are forcibly cleared — a crashed process must not block
 * the orchestrator indefinitely.
 */
const STALE_LOCK_MS = 30_000;
const LOCK_RETRY_INTERVAL_MS = 25;
const LOCK_MAX_WAIT_MS = 5_000;

function lockPathFor(eventLogPath: string): string {
  return `${eventLogPath}.lock`;
}

function clearIfStale(lockPath: string): void {
  try {
    const st = statSync(lockPath);
    if (Date.now() - st.mtimeMs > STALE_LOCK_MS) unlinkSync(lockPath);
  } catch {
    // lock file disappeared between stat and unlink — fine.
  }
}

// Synchronous sleep that yields the thread (vs a CPU-pinning busy-wait).
// Uses Atomics.wait on a private SharedArrayBuffer — supported since Node 14.
function syncSleepMs(ms: number): void {
  if (ms <= 0) return;
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, ms);
}

export function acquireEventLogLock(opts: ReadEventsOpts = {}): () => void {
  const path = opts.filePath ?? resolveEventLogPath(opts.workDir);
  ensureParentDir(path);
  const lockPath = lockPathFor(path);
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  let fd: number | null = null;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      fd = openSync(lockPath, 'wx');
      break;
    } catch (err) {
      lastErr = err;
      clearIfStale(lockPath);
      syncSleepMs(LOCK_RETRY_INTERVAL_MS);
    }
  }
  if (fd === null) {
    throw new Error(
      `[decisions] could not acquire event-log lock at ${lockPath} within ${LOCK_MAX_WAIT_MS}ms` +
        (lastErr instanceof Error ? `: ${lastErr.message}` : ''),
    );
  }
  return function release(): void {
    try {
      closeSync(fd as number);
    } catch {
      /* ignore — best-effort close */
    }
    try {
      unlinkSync(lockPath);
    } catch {
      /* ignore — lock file already gone */
    }
  };
}

/**
 * Run `fn` while holding the event-log lock. Use this whenever a caller
 * needs allocate-and-append atomicity — `nextDecisionId()` followed by
 * `appendDecisionEvent()`. Reads inside the closure see a stable file.
 */
export function withEventLogLock<T>(opts: ReadEventsOpts, fn: () => T): T {
  const release = acquireEventLogLock(opts);
  try {
    return fn();
  } finally {
    release();
  }
}

// ── Writer ───────────────────────────────────────────────────────────────────

export interface AppendEventOpts {
  /** Override the work directory (defaults to process.cwd()). */
  workDir?: string;
  /** Override the on-disk path entirely (tests). */
  filePath?: string;
}

/**
 * Append one event line to the decisions event log.
 *
 * Per RFC §11 / OQ-1 the file is strictly append-only. The writer validates
 * the event structurally before writing and throws if validation fails (a
 * malformed event corrupts the log for every future reader, so failing fast
 * here is the only sane behaviour).
 *
 * Returns the absolute path the event was appended to.
 */
export function appendDecisionEvent(event: DecisionEvent, opts: AppendEventOpts = {}): string {
  const err = validateDecisionEvent(event);
  if (err) throw new Error(`[decisions] refusing to append invalid event: ${err}`);
  // AISDLC-1406: the digest and amendments need to know who decided; legacy events without `by`
  // stay readable, but no new one is written.
  if (
    (event.type === 'decision-opened' || event.type === 'operator-answered') &&
    (typeof event.by !== 'string' || event.by.trim() === '')
  ) {
    throw new Error(
      `[decisions] refusing to append ${event.type} for ${event.decisionId}: the 'by' author is required`,
    );
  }

  // An explicit filePath (tests / tools) keeps the legacy single-file append.
  if (opts.filePath) {
    ensureParentDir(opts.filePath);
    appendFileSync(opts.filePath, JSON.stringify(event) + '\n', { encoding: 'utf8' });
    return opts.filePath;
  }
  const line = JSON.stringify(event);
  const path = join(resolveEventsDir(opts.workDir), eventFileName(event, line));
  ensureParentDir(path);
  if (event.type === 'routing-changed') {
    // AISDLC-1344: an exact repeat of the latest move writes nothing; a loop of them would
    // otherwise become a stream of sync pull requests.
    const prior = readDecisionEvents({ workDir: opts.workDir })
      .events.filter(
        (e): e is RoutingChangedEvent =>
          e.type === 'routing-changed' && e.decisionId === event.decisionId,
      )
      .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
      .pop();
    if (prior && prior.fromTier === event.fromTier && prior.toTier === event.toTier) {
      throw new Error(
        `[decisions] ${event.decisionId} already moved ${event.fromTier} to ${event.toTier} in its latest routing-changed event; refusing the repeat`,
      );
    }
  }
  if (event.type !== 'decision-opened') {
    writeFileSync(path, line + '\n', { encoding: 'utf8' });
    return path;
  }
  // An id names exactly one decision (AISDLC-1167): refuse a second `decision-opened` for it at
  // write time. Callers that allocate then append hold `withEventLogLock` around both.
  const taken = readDecisionEvents({ workDir: opts.workDir }).events.some(
    (e) => e.type === 'decision-opened' && e.decisionId === event.decisionId,
  );
  if (taken) {
    throw new Error(
      `[decisions] ${event.decisionId} already has a decision-opened event; refusing to reuse the id`,
    );
  }
  writeFileSync(path, line + '\n', { encoding: 'utf8' });
  return path;
}

// ── Per-event file naming (AISDLC-719) ───────────────────────────────────────

/** Short content hash of an event's serialized line; the dedupe key across layouts. */
export function eventContentHash(line: string): string {
  return createHash('sha256').update(line.trim()).digest('hex').slice(0, 12);
}

/**
 * Deterministic, collision-resistant file name for an event:
 * `<ts>__<decisionId>__<type>__<hash12>.json`. Lexicographic order is
 * timestamp order (ISO-8601 UTC), which gives the reader a total order;
 * the content hash breaks same-millisecond ties and makes re-writing the
 * same event idempotent. Colons are replaced for filesystem portability.
 */
export function eventFileName(event: DecisionEvent, line: string = JSON.stringify(event)): string {
  if (/[\\/]|\.\./.test(event.ts)) {
    throw new Error(`[decisions] refusing event ts with path characters: ${event.ts}`);
  }
  const ts = event.ts.replace(/:/g, '-');
  return `${ts}__${event.decisionId}__${event.type}__${eventContentHash(line)}.json`;
}

const ISO_UTC_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const TS_SKEW_MS = 5 * 60 * 1000;

/**
 * A timestamp that may name a per-event file: strict ISO-8601 UTC with millisecond precision (so names sort in time order) and not later than now
 * plus a small clock-skew allowance. File names sort events, so a far-future prefix would
 * otherwise outrank every later answer for good.
 */
export function isPlausibleEventTs(ts: string, nowMs: number = clockNow().getTime()): boolean {
  if (!ISO_UTC_TS.test(ts)) return false;
  const t = Date.parse(ts);
  return Number.isFinite(t) && t <= nowMs + TS_SKEW_MS;
}

/**
 * True when `name` is exactly the name this event's content earns: the canonical
 * `<ts>__<id>__<type>__<hash>.json` with a plausible `ts`, or the migrated
 * `0-legacy-<seq>__<id>__<type>__<hash>.json`. The name drives ordering, so nothing else
 * (renamed, forged prefix, wrong id or type) is trusted.
 */
export function isCanonicalEventFileName(
  name: string,
  event: DecisionEvent,
  line: string,
): boolean {
  const legacy = name.match(/^0-legacy-\d{6}__(.+)\.json$/);
  if (legacy) {
    return legacy[1] === `${event.decisionId}__${event.type}__${eventContentHash(line)}`;
  }
  if (!isPlausibleEventTs(event.ts)) return false;
  try {
    return name === eventFileName(event, line);
  } catch {
    return false;
  }
}

/** Hash embedded in an event file name (last `__` segment), or null. */
export function hashFromEventFileName(name: string): string | null {
  const m = name.match(/__([0-9a-f]{12})\.json$/);
  return m ? m[1] : null;
}

// ── Reader ───────────────────────────────────────────────────────────────────

export interface ReadEventsOpts {
  workDir?: string;
  filePath?: string;
}

export interface ReadEventsResult {
  /** Parsed + structurally-valid events, in file order (append order). */
  events: DecisionEvent[];
  /** Count of lines skipped because they were malformed or invalid. */
  skipped: number;
  /** The per-event files among them (AISDLC-1726); bad legacy log lines are only counted. */
  skippedFiles: SkippedEventFile[];
}

export interface SkippedEventFile {
  /** File name inside the `events/` folder. */
  file: string;
  reason: string;
}

/** `events/<name> (reason)`, for operator-facing output. */
export function formatSkippedFile({ file, reason }: SkippedEventFile): string {
  return `.ai-sdlc/_decisions/events/${file} (${reason})`;
}

/** The skipped event files whose file name carries `decisionId`. */
export function skippedFilesNaming(
  decisionId: string,
  opts: ReadEventsOpts = {},
): SkippedEventFile[] {
  return readDecisionEvents(opts).skippedFiles.filter((f) => f.file.includes(`__${decisionId}__`));
}

/** Error-message suffix naming the skipped files of `decisionId`; empty when there are none. */
export function skippedFilesNote(decisionId: string, opts: ReadEventsOpts = {}): string {
  const found = skippedFilesNaming(decisionId, opts);
  return found.length ? `; skipped: ${found.map(formatSkippedFile).join(', ')}` : '';
}

/** Why a per-event file that parsed as a valid event has an untrusted name. */
function fileNameProblem(name: string, event: DecisionEvent): string {
  const named = name.match(/__(DEC-\d+)__/)?.[1];
  return named !== undefined && named !== event.decisionId
    ? `file name says ${named}, body says ${event.decisionId}`
    : 'file name does not match its content';
}

/**
 * Read every event from the log in append order. Malformed lines are
 * silently skipped (counted in `skipped`). A missing file returns
 * `{ events: [], skipped: 0, skippedFiles: [] }`.
 */
export function readDecisionEvents(opts: ReadEventsOpts = {}): ReadEventsResult {
  const events: DecisionEvent[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const skippedFiles: SkippedEventFile[] = [];
  const skipFile = (file: string, reason: string): void => {
    skipped += 1;
    skippedFiles.push({ file, reason });
  };

  const ingest = (line: string): void => {
    if (!line.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      skipped += 1;
      return;
    }
    if (validateDecisionEvent(parsed) !== null) {
      skipped += 1;
      return;
    }
    // Same event present in both layouts (partial migration) counts once.
    const key = eventContentHash(line);
    if (seen.has(key)) return;
    seen.add(key);
    events.push(parsed as DecisionEvent);
  };

  // 1. Legacy single-file log, in append order.
  const legacy = opts.filePath ?? resolveEventLogPath(opts.workDir);
  if (existsSync(legacy)) {
    try {
      for (const line of readFileSync(legacy, 'utf8').split('\n')) ingest(line);
    } catch {
      /* unreadable legacy log: treat as empty */
    }
  }

  // 2. Per-event files, sorted by name (timestamp order). Skipped when an
  //    explicit filePath pins the legacy-only layout.
  if (!opts.filePath) {
    const dir = resolveEventsDir(opts.workDir);
    let names: string[] = [];
    try {
      names = readdirSync(dir)
        .filter((n) => n.endsWith('.json'))
        .sort();
    } catch {
      /* no events dir yet */
    }
    for (const name of names) {
      try {
        const text = readFileSync(join(dir, name), 'utf8');
        // A file not named exactly for its content was renamed or forged: its name drives
        // ordering, so it is not trusted.
        const parsed = JSON.parse(text) as unknown;
        const invalid = validateDecisionEvent(parsed);
        if (invalid !== null) {
          skipFile(name, `invalid event: ${invalid}`);
          continue;
        }
        if (!isCanonicalEventFileName(name, parsed as DecisionEvent, text)) {
          skipFile(name, fileNameProblem(name, parsed as DecisionEvent));
          continue;
        }
        ingest(text);
      } catch (e) {
        skipFile(name, e instanceof SyntaxError ? 'not valid JSON' : 'unreadable file');
      }
    }
  }
  return { events, skipped, skippedFiles };
}

/**
 * Raw serialized event lines from both layouts, newline-joined in read order
 * (legacy file first, then per-event files by name). Diagnostics and tests.
 */
export function readEventLogText(workDir?: string): string {
  const out: string[] = [];
  const legacy = resolveEventLogPath(workDir);
  if (existsSync(legacy)) {
    out.push(
      ...readFileSync(legacy, 'utf8')
        .split('\n')
        .filter((l) => l.trim() !== ''),
    );
  }
  const dir = resolveEventsDir(workDir);
  if (existsSync(dir)) {
    for (const n of readdirSync(dir)
      .filter((x) => x.endsWith('.json'))
      .sort()) {
      out.push(readFileSync(join(dir, n), 'utf8').trim());
    }
  }
  return out.length ? out.join('\n') + '\n' : '';
}

// ── Legacy → per-event migration (AISDLC-719) ────────────────────────────────

export interface MigrateResult {
  /** Valid events written as per-event files. */
  migrated: number;
  /** Lines skipped as malformed / invalid (left only in the legacy file). */
  skipped: number;
  /** Whether the legacy file was removed. */
  removedLegacy: boolean;
}

/**
 * Split the legacy `events.jsonl` into per-event files, keeping every event
 * byte-for-byte (ids and history preserved). Migrated files are named
 * `0-legacy-<seq>__...` so they sort before timestamped files and keep the
 * original append order even where legacy timestamps are non-monotonic.
 * Idempotent. The legacy file is removed only when every line migrated.
 */
export function migrateLegacyEventLog(opts: ReadEventsOpts = {}): MigrateResult {
  const legacy = resolveEventLogPath(opts.workDir);
  if (!existsSync(legacy)) return { migrated: 0, skipped: 0, removedLegacy: false };
  const dir = resolveEventsDir(opts.workDir);
  mkdirSync(dir, { recursive: true });
  const have = new Set(
    readdirSync(dir)
      .map(hashFromEventFileName)
      .filter((h): h is string => h !== null),
  );
  let migrated = 0;
  let skipped = 0;
  let seq = 0;
  for (const raw of readFileSync(legacy, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    seq += 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }
    if (validateDecisionEvent(parsed) !== null) {
      skipped += 1;
      continue;
    }
    const hash = eventContentHash(line);
    if (have.has(hash)) continue;
    const evt = parsed as DecisionEvent;
    const name = `0-legacy-${String(seq).padStart(6, '0')}__${evt.decisionId}__${evt.type}__${hash}.json`;
    writeFileSync(join(dir, name), line + '\n', { encoding: 'utf8' });
    have.add(hash);
    migrated += 1;
  }
  let removedLegacy = false;
  if (skipped === 0) {
    unlinkSync(legacy);
    removedLegacy = true;
  }
  return { migrated, skipped, removedLegacy };
}

// ── ID allocation ────────────────────────────────────────────────────────────

/**
 * Compute the next DEC-NNNN id from the existing event log. The id space
 * is monotonic and never reused — even if a Decision is later superseded
 * or archived, its id stays consumed. Returns `DEC-0001` when the log is
 * empty.
 */
export function nextDecisionId(opts: ReadEventsOpts = {}): string {
  const { events } = readDecisionEvents(opts);
  let max = 0;
  for (const evt of events) {
    const m = evt.decisionId.match(/^DEC-(\d+)$/);
    if (!m) continue;
    const n = Number.parseInt(m[1], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return formatDecisionId(max + 1);
}

// ── Open-event factory ───────────────────────────────────────────────────────

/**
 * AISDLC-1765 — what a new record says about its recommendation. Every record names a
 * recommended option and why, with two named exceptions.
 */
export type OpenDecisionRecommendation =
  | {
      source: DecisionOpenedEvent['source'];
      /** AISDLC-1447 — recommended option id (must reference an option). */
      recommendedOptionId: string;
      /** AISDLC-1765 — why that option is recommended. */
      recommendationReason: string;
      awaitingResearch?: undefined;
    }
  /** Exception 1: historical import records a decision already made. */
  | {
      source: 'historical-import';
      recommendedOptionId?: undefined;
      recommendationReason?: undefined;
      awaitingResearch?: undefined;
    }
  /** Exception 2: `open-rfc-questions` opens a record with no options until research. */
  | {
      source: 'rfc-open-question';
      awaitingResearch: true;
      recommendedOptionId?: undefined;
      recommendationReason?: undefined;
    };

export type OpenDecisionInput = OpenDecisionCommon & OpenDecisionRecommendation;

export interface OpenDecisionCommon {
  decisionId?: string;
  scope: string;
  summary: string;
  body?: string;
  reversible?: boolean;
  options: DecisionOpenedEvent['options'];
  dependsOn?: string[];
  routing?: DecisionOpenedEvent['routing'];
  capacity?: DecisionOpenedEvent['capacity'];
  deadline?: string | null;
  /**
   * RFC-0035 AISDLC-447 — canonical ISO-8601 timebox (categorical aliases
   * pre-resolved by the caller). The factory persists this as-authored on
   * the event; callers should compute + pass `timeboxExpiresAt` in the same
   * call so both fields land atomically.
   */
  timebox?: string;
  /** RFC-0035 AISDLC-447 — pre-computed absolute expiry (ISO-8601 UTC). */
  timeboxExpiresAt?: string;
  /** AISDLC-463 — operator-authored categorical priority. */
  priority?: DecisionPriority;
  /** AISDLC-463 — operator-authored impact score [0,100]. */
  impactScore?: number;
  /** AISDLC-463 — autonomous-fallback option id (must reference an option). */
  autonomousFallbackOptionId?: string;
  /** AISDLC-463 — surfacing-context backlink. */
  contextRef?: string;
  /** AISDLC-703 — governance-change tag (DEC-0053). */
  governanceChange?: GovernanceChange;
  /** RFC-0051 — escalation-chain routing. */
  escalation?: DecisionEscalation;
  /** AISDLC-873 — one-line standing rule rendered into dispatch and executor prompts. */
  standingRule?: string;
  /** AISDLC-1767 — the case against the recommended option; kept only with a recommendation. */
  counterArgument?: string;
  /** AISDLC-1491 — origin of a `historical-import` record. */
  importedFrom?: DecisionOpenedEvent['importedFrom'];
  by?: string;
  now?: Date;
}

/** The one check of a new record's recommendation. Events already in the log are not checked. */
function recommendationProblem(input: OpenDecisionInput): string | null {
  if (input.awaitingResearch) {
    return input.source === 'rfc-open-question' && input.options.length === 0
      ? null
      : 'only an rfc-open-question with no options may await research';
  }
  if (input.source === 'historical-import' && input.recommendedOptionId === undefined) return null;
  const ids = input.options.map((o) => o.id);
  if (!input.recommendedOptionId || !ids.includes(input.recommendedOptionId)) {
    return `recommendedOptionId must be one of the options: ${ids.join(', ')}`;
  }
  return input.recommendationReason?.trim() ? null : 'recommendationReason is required';
}

/**
 * Build a well-formed `decision-opened` event without writing it. Useful
 * for tests that want to verify shape before committing the event to the
 * log. `cli-decisions add` calls this then forwards to {@link appendDecisionEvent}.
 */
export function makeDecisionOpenedEvent(input: OpenDecisionInput): DecisionOpenedEvent {
  const problem = recommendationProblem(input);
  if (problem !== null) throw new Error(`decision-opened: ${problem}`);
  const ts = (input.now ?? new Date()).toISOString();
  const event: DecisionOpenedEvent = {
    eventVersion: 'v1',
    type: 'decision-opened',
    ts,
    decisionId: input.decisionId ?? 'DEC-0001',
    source: input.source,
    scope: input.scope,
    summary: input.summary,
    options: input.options,
  };
  if (input.body !== undefined) event.body = input.body;
  if (input.reversible !== undefined) event.reversible = input.reversible;
  if (input.dependsOn !== undefined) event.dependsOn = input.dependsOn;
  if (input.routing !== undefined) event.routing = input.routing;
  if (input.capacity !== undefined) event.capacity = input.capacity;
  if (input.deadline !== undefined) event.deadline = input.deadline;
  if (input.timebox !== undefined) event.timebox = input.timebox;
  if (input.timeboxExpiresAt !== undefined) event.timeboxExpiresAt = input.timeboxExpiresAt;
  if (input.priority !== undefined) event.priority = input.priority;
  if (input.impactScore !== undefined) event.impactScore = input.impactScore;
  if (input.autonomousFallbackOptionId !== undefined) {
    event.autonomousFallbackOptionId = input.autonomousFallbackOptionId;
  }
  if (input.recommendedOptionId !== undefined) {
    event.recommendedOptionId = input.recommendedOptionId;
  }
  if (input.recommendationReason !== undefined) {
    event.recommendationReason = input.recommendationReason.trim();
  }
  if (input.recommendedOptionId !== undefined && input.counterArgument?.trim()) {
    event.counterArgument = input.counterArgument.trim();
  }
  if (input.awaitingResearch) event.awaitingResearch = true;
  if (input.contextRef !== undefined) event.contextRef = input.contextRef;
  if (input.governanceChange !== undefined) event.governanceChange = input.governanceChange;
  if (input.escalation !== undefined) event.escalation = input.escalation;
  if (input.standingRule !== undefined) event.standingRule = input.standingRule;
  if (input.importedFrom !== undefined) event.importedFrom = input.importedFrom;
  if (input.by !== undefined) event.by = input.by;
  return event;
}

// ── Routing-changed event factory (RFC-0051) ─────────────────────────────────

export interface RoutingChangedInput {
  decisionId: string;
  fromTier: EscalationTier;
  toTier: EscalationTier;
  reason?: string;
  by?: string;
  now?: Date;
}

/** Build a well-formed `routing-changed` event without writing it. */
export function makeRoutingChangedEvent(input: RoutingChangedInput): RoutingChangedEvent {
  const event: RoutingChangedEvent = {
    eventVersion: 'v1',
    type: 'routing-changed',
    ts: (input.now ?? clockNow()).toISOString(),
    decisionId: input.decisionId,
    fromTier: input.fromTier,
    toTier: input.toTier,
  };
  if (input.reason !== undefined) event.reason = input.reason;
  if (input.by !== undefined) event.by = input.by;
  return event;
}

// ── Timebox-extended event factory (AISDLC-447) ──────────────────────────────

export interface ExtendTimeboxInput {
  decisionId: string;
  /** Canonical ISO-8601 duration (categorical aliases pre-resolved). */
  newTimebox: string;
  /** Pre-computed absolute expiry (ISO-8601 UTC). */
  newTimeboxExpiresAt: string;
  /** The prior expiry timestamp this extension supersedes (null if none). */
  previousTimeboxExpiresAt: string | null;
  rationale?: string;
  by?: string;
  now?: Date;
}

/**
 * Build a well-formed `timebox-extended` event without writing it. Call
 * {@link appendDecisionEvent} afterwards to persist.
 */
export function makeTimeboxExtendedEvent(input: ExtendTimeboxInput): TimeboxExtendedEvent {
  const ts = (input.now ?? new Date()).toISOString();
  const event: TimeboxExtendedEvent = {
    eventVersion: 'v1',
    type: 'timebox-extended',
    ts,
    decisionId: input.decisionId,
    newTimebox: input.newTimebox,
    newTimeboxExpiresAt: input.newTimeboxExpiresAt,
    previousTimeboxExpiresAt: input.previousTimeboxExpiresAt,
  };
  if (input.rationale !== undefined) event.rationale = input.rationale;
  if (input.by !== undefined) event.by = input.by;
  return event;
}

// ── Operator-answered event factory (Phase 4) ────────────────────────────────

export interface AnswerDecisionInput {
  decisionId: string;
  /** The `id` of the chosen `DecisionOption`. */
  chosenOptionId: string;
  /** Optional free-text rationale for the choice. */
  rationale?: string;
  /** AISDLC-463 — surfacing-context backlink captured at resolve time. */
  contextRef?: string;
  /** AISDLC-463 — surfacing agent / surface that raised the decision. */
  surfacingAgent?: string;
  /** Actor email / login identifier. */
  by?: string;
  /** AISDLC-1612 — verified identity of the writing process. */
  recordedBy?: string;
  /** AISDLC-1612 — the typed operator prompt a delegated operator answer cites. */
  /** AISDLC-1663: an option the answer adds to the decision. */
  addedOption?: { id: string; description: string };
  operatorPrompt?: OperatorPromptEvidence;
  now?: Date;
}

/**
 * Build a well-formed `operator-answered` event without writing it.
 * Call {@link appendDecisionEvent} afterwards to persist.
 *
 * RFC-0035 Phase 4 — AC#3: operator answers feed back into Decision
 * resolution. The projection folds this event to set `lifecycle: 'answered'`.
 */
export function makeOperatorAnsweredEvent(input: AnswerDecisionInput): OperatorAnsweredEvent {
  const ts = (input.now ?? new Date()).toISOString();
  const event: OperatorAnsweredEvent = {
    eventVersion: 'v1',
    type: 'operator-answered',
    ts,
    decisionId: input.decisionId,
    chosenOptionId: input.chosenOptionId,
  };
  if (input.rationale !== undefined) event.rationale = input.rationale;
  if (input.contextRef !== undefined) event.contextRef = input.contextRef;
  if (input.surfacingAgent !== undefined) event.surfacingAgent = input.surfacingAgent;
  if (input.by !== undefined) event.by = input.by;
  if (input.recordedBy !== undefined) event.recordedBy = input.recordedBy;
  if (input.operatorPrompt !== undefined) event.operatorPrompt = input.operatorPrompt;
  if (input.addedOption !== undefined) event.addedOption = input.addedOption;
  return event;
}

// ── Superseded event factory (AISDLC-1162) ───────────────────────────────────

export interface SupersedeDecisionInput {
  decisionId: string;
  supersededBy: string;
  reason: string;
  by?: string;
  now?: Date;
}

/** Build a well-formed `superseded` event without writing it. */
export function makeSupersededEvent(input: SupersedeDecisionInput): SupersededEvent {
  const event: SupersededEvent = {
    eventVersion: 'v1',
    type: 'superseded',
    ts: (input.now ?? clockNow()).toISOString(),
    decisionId: input.decisionId,
    supersededBy: input.supersededBy,
    reason: input.reason,
  };
  if (input.by !== undefined) event.by = input.by;
  return event;
}

// ── Withdrawn event factory (AISDLC-1501) ────────────────────────────────────

export interface WithdrawDecisionInput {
  decisionId: string;
  reason: string;
  by: string;
  now?: Date;
}

/** Build a well-formed `decision-withdrawn` event without writing it. */
export function makeDecisionWithdrawnEvent(input: WithdrawDecisionInput): DecisionWithdrawnEvent {
  return {
    eventVersion: 'v1',
    type: 'decision-withdrawn',
    ts: (input.now ?? clockNow()).toISOString(),
    decisionId: input.decisionId,
    reason: input.reason,
    by: input.by,
  };
}

// ── KPI acknowledgement event factory (AISDLC-1533) ──────────────────────────

export interface KpiAcknowledgedInput {
  decisionId: string;
  cause: string;
  causeText?: string;
  mitigations: string[];
  by: string;
  now?: Date;
}

/** Build a well-formed `kpi-acknowledged` event without writing it. */
export function makeKpiAcknowledgedEvent(input: KpiAcknowledgedInput): KpiAcknowledgedEvent {
  return {
    eventVersion: 'v1',
    type: 'kpi-acknowledged',
    ts: (input.now ?? clockNow()).toISOString(),
    decisionId: input.decisionId,
    cause: input.cause,
    ...(input.causeText ? { causeText: input.causeText } : {}),
    mitigations: input.mitigations,
    by: input.by,
  };
}

// ── KPI mitigation event factory (AISDLC-1534) ───────────────────────────────

export interface KpiMitigationInput {
  decisionId: string;
  kind: KpiMitigationEvent['kind'];
  action: string;
  prs?: string[];
  text?: string;
  requestTs?: string;
  by: string;
  now?: Date;
}

/** Build a well-formed `kpi-mitigation` event without writing it. */
export function makeKpiMitigationEvent(input: KpiMitigationInput): KpiMitigationEvent {
  return {
    eventVersion: 'v1',
    type: 'kpi-mitigation',
    ts: (input.now ?? clockNow()).toISOString(),
    decisionId: input.decisionId,
    kind: input.kind,
    action: input.action,
    prs: input.prs ?? [],
    ...(input.text ? { text: input.text } : {}),
    ...(input.requestTs ? { requestTs: input.requestTs } : {}),
    by: input.by,
  };
}

// ── KPI alarm events factory (AISDLC-1750) ───────────────────────────────────

export interface KpiAlarmEventsInput {
  decisionId: string;
  events: KpiAlarmEventsEvent['events'];
  draft?: boolean;
  closing?: boolean;
  by: string;
  now?: Date;
}

/** Build a well-formed `kpi-alarm-events` event without writing it. */
export function makeKpiAlarmEventsEvent(input: KpiAlarmEventsInput): KpiAlarmEventsEvent {
  return {
    eventVersion: 'v1',
    type: 'kpi-alarm-events',
    ts: (input.now ?? clockNow()).toISOString(),
    decisionId: input.decisionId,
    events: input.events,
    ...(input.draft ? { draft: true } : {}),
    ...(input.closing ? { closing: true } : {}),
    by: input.by,
  };
}

// ── Auto-expired event factory (AISDLC-463) ──────────────────────────────────

export interface AutoExpireDecisionInput {
  decisionId: string;
  /** The fallback option id the framework selected. */
  chosenOptionId: string;
  /** Fallback reason, e.g. `"fallback after PT4H timebox"`. */
  rationale: string;
  /** The expiry timestamp that triggered the fallback (ISO-8601 UTC). */
  expiredAt: string;
  /** AISDLC-463 — surfacing-context backlink carried over from spec.contextRef. */
  contextRef?: string;
  now?: Date;
}

/**
 * Build a well-formed `auto-expired` event without writing it. Call
 * {@link appendDecisionEvent} afterwards to persist.
 *
 * AISDLC-463 — emitted by `cli-decisions auto-expire`. The factory hard-codes
 * `by: 'auto-expired'` so the audit trail distinguishes the autonomous
 * fallback from an operator answer, even though the projection also folds the
 * lifecycle to `answered`.
 */
export function makeAutoExpiredEvent(input: AutoExpireDecisionInput): AutoExpiredEvent {
  const ts = (input.now ?? new Date()).toISOString();
  const event: AutoExpiredEvent = {
    eventVersion: 'v1',
    type: 'auto-expired',
    ts,
    decisionId: input.decisionId,
    chosenOptionId: input.chosenOptionId,
    rationale: input.rationale,
    expiredAt: input.expiredAt,
    by: 'auto-expired',
  };
  if (input.contextRef !== undefined) event.contextRef = input.contextRef;
  return event;
}
