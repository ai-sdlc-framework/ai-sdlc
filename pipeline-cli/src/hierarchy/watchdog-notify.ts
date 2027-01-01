/**
 * The watchdog report reaches the planner by a delivery that confirms receipt (RFC-0064, AISDLC-1525).
 *
 * The watchdog is an operating-system job with no model, so it cannot type into a session and
 * `cli-hierarchy send` delivers nothing by design. It queues at most one message request per run for all
 * the gaps whose row pushes to the planner (the dispatch hooks module sends it with `$.session.send`),
 * repeats it every 60 minutes while gaps stay open, and reads the receipt the planner's hooks module writes
 * for the message id when the prompt is submitted (`handoff/watchdog-receipts/<id>.json`). One receipt
 * confirms every gap the message covered; a gap with no receipt after its row's limit is `unconfirmed`.
 * An undelivered report whose gaps have all closed, or are covered by a newer one, is removed (AISDLC-1711).
 * A report of gaps the planner has all received before is information, not a reason to wake it (AISDLC-1969),
 * and so is a report whose only new gaps are marked as information by their row (AISDLC-1891).
 */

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
import process from 'node:process';

import { describeIdleCpu } from './cpu-idle.js';
import { MESSAGE_REQUEST_DIR, writeMessageRequest } from './message-request.js';
import { readRosterChecked } from './roster.js';
import type { ReportRow, WatchdogReport } from './watchdog.js';

export const NOTICE_FILE = 'watchdog-notices.json';
/** A gap that stays open is reported again this often (RFC-0064 OQ-4). */
export const REPORT_REPEAT_SECONDS = 60 * 60;
/** An unfiled task is reported again only this often (AISDLC-1774). */
export const UNFILED_REPEAT_SECONDS = 24 * 60 * 60;
const UNFILED_ROW = 'unfiled-task';
/** A report names at most this many gaps; the rest are counted and listed by `status`. */
export const MAX_NAMED_ITEMS = 10;
const MAX_DETAIL_CHARS = 160;
/** A host warning names its value, limit and next step, and is reported once (AISDLC-1739). */
const HOST_WARNING_ROW = 'host-warning';
const MAX_WARNING_CHARS = 400;
/** The receipt the planner's hooks module writes for a message id. */
export const RECEIPT_DIR = path.join('handoff', 'watchdog-receipts');
/** The token the message carries; the hooks module reads the id from it. */
export const REPORT_TOKEN = /\[watchdog-report ([0-9]+-[a-z0-9]+)\]/;

export type DeliveryOutcome = 'pending' | 'confirmed' | 'unconfirmed' | 'unsent';

export interface ReportDelivery {
  row: string;
  item: string;
  messageId: string | null;
  sentAt: string | null;
  state: DeliveryOutcome;
  limitSeconds: number;
  /** Why nothing was queued (state `unsent`). */
  error?: string;
}

interface Notice {
  row: string;
  item: string;
  messageId: string;
  sentAt: string;
  /** When the first of the messages of this gap with no receipt was sent; cleared by a receipt. */
  unconfirmedSince?: string;
  /** The planner has received a report of this gap (AISDLC-1969). */
  received?: true;
}

/**
 * Sends one line to the planner and returns the message id; throws when it cannot be queued.
 * `needsAction: false` marks information; absent counts as needing action.
 */
export type PlannerSend = (text: string, needsAction?: boolean) => string;

/** Items of a row that go to the planner: every gap of a `report` row, an unanswered escalation, plus the pull-only signals. */
export function isPushed(row: Pick<ReportRow, 'id' | 'outcome'>, itemId: string): boolean {
  if (row.outcome === 'report') return true;
  // AISDLC-1528: an escalation unanswered past its limit is raised again each hour until answered.
  if (row.id === 'escalation-to-answer') return true;
  if (row.id === 'pr-held-for-planner') return true;
  return (
    row.id === 'component-liveness' &&
    [
      'judgment',
      'executor-cap',
      'scheduler',
      'planner-session',
      'control-service-version',
    ].includes(itemId)
  );
}

function readNotices(boardDir: string): Record<string, Notice> {
  try {
    const v = JSON.parse(readFileSync(path.join(boardDir, NOTICE_FILE), 'utf8')) as {
      notices?: Record<string, Notice>;
    };
    return v.notices && typeof v.notices === 'object' ? v.notices : {};
  } catch {
    return {};
  }
}

function writeNotices(boardDir: string, notices: Record<string, Notice>): void {
  mkdirSync(boardDir, { recursive: true });
  const target = path.join(boardDir, NOTICE_FILE);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify({ notices }, null, 2) + '\n', 'utf8');
  renameSync(tmp, target);
}

/** True when the planner's hooks module recorded a receipt for the message. */
export function hasReceipt(boardDir: string, messageId: string): boolean {
  return /^[0-9]+-[a-z0-9]+$/.test(messageId)
    ? existsSync(path.join(boardDir, RECEIPT_DIR, `${messageId}.json`))
    : false;
}

/** The queue-to-the-running-planner sender the watchdog uses by default. */
export function createPlannerSend(boardDir: string, now: Date): PlannerSend {
  return (text, needsAction) => {
    const planner = readRosterChecked(boardDir).roster.sessions.find(
      (e) => e.role === 'planner' && e.status === 'running',
    );
    if (!planner) throw new Error('no running planner session in the roster');
    return writeMessageRequest(boardDir, planner.name, text, now, needsAction);
  };
}

interface OpenGap {
  key: string;
  row: ReportRow;
  item: ReportRow['pending'][number];
}

/** One line for all the gaps a message covers: the count per row, a few named gaps and where to list all. */
function messageText(
  boardDir: string,
  report: Pick<WatchdogReport, 'cap' | 'load' | 'usage'>,
  covered: OpenGap[],
  openCount: number,
  isNew: (key: string) => boolean,
): string {
  const perRow = new Map<ReportRow, number>();
  for (const g of covered) perRow.set(g.row, (perRow.get(g.row) ?? 0) + 1);
  // Gaps never reported come first, so a current gap is not hidden among old ones.
  const ordered = [...covered].sort(
    (a, b) => Number(isNew(b.key)) - Number(isNew(a.key)) || b.item.ageSeconds - a.item.ageSeconds,
  );
  const named = ordered.slice(0, MAX_NAMED_ITEMS).map(({ row, item }) => {
    const detail = item.detail
      ? `: ${item.detail.slice(0, row.id === HOST_WARNING_ROW ? MAX_WARNING_CHARS : MAX_DETAIL_CHARS)}`
      : '';
    return `${row.id}/${item.id} ${item.ageSeconds}s old${detail}`;
  });
  const parts = [
    `[watchdog-report {id}] ${covered.length} gap(s) in this report, ${openCount} open`,
    ...[...perRow].map(
      ([row, n]) =>
        `row ${row.id} (${row.name}): ${n}, limit ${row.limitSeconds}s (${row.limitSource})`,
    ),
    `items: ${named.join(' / ')}`,
  ];
  if (covered.length > named.length) parts.push(`and ${covered.length - named.length} more`);
  if (covered.some((g) => g.item.id === 'executor-cap')) {
    parts.push(
      `cap ${report.cap.cap} limited by ${report.cap.limitedBy}, ${describeIdleCpu({ percent: report.cap.idlePercent ?? null })}, load ${report.load.loadAvg1.toFixed(2)} on ${report.load.cpus} cpus, usage ${report.usage}`,
    );
  }
  parts.push(`list all: cli-hierarchy status --board-dir ${boardDir}`);
  // One line: a newline would run as separate input.
  return parts.join('; ').replace(/[\r\n]+/g, ' ');
}

/** True while the request of a message waits for the dispatch module. */
function isUndelivered(boardDir: string, messageId: string): boolean {
  const base = path.join(boardDir, MESSAGE_REQUEST_DIR, messageId);
  return (
    existsSync(`${base}.json`) && !existsSync(`${base}.delivered`) && !existsSync(`${base}.retried`)
  );
}

/**
 * Remove the undelivered watchdog reports no open gap refers to: all their gaps closed, or a newer report
 * covers them. Only a text that starts with the report token is ever removed.
 */
function dropSupersededReports(boardDir: string, live: Set<string>): void {
  const dir = path.join(boardDir, MESSAGE_REQUEST_DIR);
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return;
  }
  const present = new Set(files);
  for (const f of files.filter((n) => n.endsWith('.json'))) {
    const id = f.slice(0, -'.json'.length);
    if (present.has(`${id}.delivered`) || present.has(`${id}.retried`)) continue;
    let text: unknown;
    try {
      text = (JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { text?: unknown }).text;
    } catch {
      continue;
    }
    if (typeof text !== 'string' || !text.startsWith('[watchdog-report ')) continue;
    const token = REPORT_TOKEN.exec(text)?.[1];
    if (token && !live.has(token)) rmSync(path.join(dir, f), { force: true });
  }
}

/**
 * Send what is due as one message, settle receipts and return one entry per open pushed gap. A repeat (the
 * oldest send is 60 minutes old) covers every open gap; otherwise a message covers the new gaps and those
 * whose earlier message is still undelivered. A gap that closed loses its notice, so a later gap on the
 * same item reports at once. Nothing is sent when nothing is pushed.
 */
export function deliverReports(
  boardDir: string,
  report: Pick<WatchdogReport, 'rows' | 'cap' | 'load' | 'usage'>,
  now: Date,
  send: PlannerSend,
): ReportDelivery[] {
  const previous = readNotices(boardDir);
  const next: Record<string, Notice> = {};
  const open: OpenGap[] = [];
  for (const row of report.rows) {
    // An unreadable row says nothing about its gaps, so their notices stay.
    if (row.unreadable !== undefined) {
      for (const [key, n] of Object.entries(previous)) if (n.row === row.id) next[key] = n;
      continue;
    }
    for (const item of row.pending) {
      if (!item.gap || !isPushed(row, item.id)) continue;
      const key = `${row.id}/${item.id}`;
      open.push({ key, row, item });
      const notice = previous[key];
      if (!notice) continue;
      next[key] = { ...notice };
      // Confirmed: no further message until the repeat is due.
      if (hasReceipt(boardDir, notice.messageId)) {
        delete next[key]!.unconfirmedSince;
        next[key]!.received = true;
      }
    }
  }

  const ageOf = (n: Notice): number => {
    const sentMs = Date.parse(n.sentAt);
    return Number.isFinite(sentMs) ? (now.getTime() - sentMs) / 1000 : Infinity;
  };
  const waiting = new Set(
    Object.values(next)
      .map((n) => n.messageId)
      .filter((id) => !hasReceipt(boardDir, id) && isUndelivered(boardDir, id)),
  );
  const isNew = (key: string): boolean => !next[key];
  // A host warning the planner was sent is not sent again, by a repeat or with other gaps; an
  // unfiled task is sent again only after a day.
  const repeatAfter = (rowId: string): number =>
    rowId === HOST_WARNING_ROW ? Infinity : rowId === UNFILED_ROW ? UNFILED_REPEAT_SECONDS : 0;
  const due = open.filter(
    (g) =>
      isNew(g.key) ||
      waiting.has(next[g.key]!.messageId) ||
      repeatAfter(g.row.id) === 0 ||
      (repeatAfter(g.row.id) !== Infinity && ageOf(next[g.key]!) >= repeatAfter(g.row.id)),
  );
  const all =
    waiting.size > 1 ||
    due.some((g) => next[g.key] && ageOf(next[g.key]!) >= REPORT_REPEAT_SECONDS);
  const covered = all
    ? due
    : due.some((g) => isNew(g.key))
      ? due.filter((g) => isNew(g.key) || waiting.has(next[g.key]!.messageId))
      : [];

  let error: string | undefined;
  const failed = new Set<string>();
  if (covered.length > 0) {
    try {
      const messageId = send(
        messageText(boardDir, report, covered, open.length, isNew),
        covered.some((g) => g.item.needsAction !== false && !next[g.key]?.received),
      );
      for (const { key, row, item } of covered) {
        const notice = next[key];
        const since =
          notice && !hasReceipt(boardDir, notice.messageId)
            ? (notice.unconfirmedSince ?? notice.sentAt)
            : undefined;
        next[key] = {
          row: row.id,
          item: item.id,
          messageId,
          sentAt: now.toISOString(),
          ...(since ? { unconfirmedSince: since } : {}),
          ...(notice?.received ? { received: true as const } : {}),
        };
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      for (const g of covered) failed.add(g.key);
    }
  }

  const out: ReportDelivery[] = open.map(({ key, row, item }) => {
    const base = { row: row.id, item: item.id, limitSeconds: row.limitSeconds };
    const notice = next[key];
    const why = failed.has(key) ? { error } : {};
    if (!notice) return { ...base, messageId: null, sentAt: null, state: 'unsent', ...why };
    const state = stateOf(boardDir, notice, now, row.limitSeconds);
    // Information waits for a notice that needs action; that is not a lost delivery (AISDLC-1891).
    if (item.needsAction === false && state.state === 'unconfirmed') state.state = 'pending';
    return { ...base, ...state, ...why };
  });
  if (JSON.stringify(previous) !== JSON.stringify(next)) writeNotices(boardDir, next);
  dropSupersededReports(boardDir, new Set(Object.values(next).map((n) => n.messageId)));
  return out;
}

function stateOf(
  boardDir: string,
  notice: Notice,
  now: Date,
  limitSeconds: number,
): { messageId: string; sentAt: string; state: DeliveryOutcome } {
  const waitedS = (now.getTime() - Date.parse(notice.unconfirmedSince ?? notice.sentAt)) / 1000;
  return {
    messageId: notice.messageId,
    sentAt: notice.sentAt,
    // A repeat of a received gap may wait unsent; it is not an unconfirmed delivery (AISDLC-1969).
    state:
      notice.received || hasReceipt(boardDir, notice.messageId)
        ? 'confirmed'
        : waitedS >= limitSeconds
          ? 'unconfirmed'
          : 'pending',
  };
}
