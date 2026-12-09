/**
 * The watchdog report reaches the planner by a delivery that confirms receipt (RFC-0064, AISDLC-1525).
 *
 * The watchdog is an operating-system job with no model, so it cannot type into a session and
 * `cli-hierarchy send` delivers nothing by design. It queues one message request per distinct gap whose
 * row pushes to the planner (the dispatch hooks module sends it with `$.session.send`), repeats it every
 * 60 minutes while the gap stays open, and reads the receipt the planner's hooks module writes for the
 * message id when the prompt is submitted (`handoff/watchdog-receipts/<id>.json`). A delivery with no
 * receipt after its row's limit is recorded as `unconfirmed`.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { writeMessageRequest } from './message-request.js';
import { readRosterChecked } from './roster.js';
import type { ReportRow, WatchdogReport } from './watchdog.js';

export const NOTICE_FILE = 'watchdog-notices.json';
/** A gap that stays open is reported again this often (RFC-0064 OQ-4). */
export const REPORT_REPEAT_SECONDS = 60 * 60;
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
  /** Set once a message of this gap went past its limit with no receipt; cleared by a receipt. */
  unconfirmedSince?: string;
}

/** Sends one line to the planner and returns the message id; throws when it cannot be queued. */
export type PlannerSend = (text: string) => string;

/** Items of a row that go to the planner: every gap of a `report` row, an unanswered escalation, plus the pull-only signals. */
export function isPushed(row: Pick<ReportRow, 'id' | 'outcome'>, itemId: string): boolean {
  if (row.outcome === 'report') return true;
  // AISDLC-1528: an escalation unanswered past its limit is raised again each hour until answered.
  if (row.id === 'escalation-to-answer') return true;
  if (row.id === 'pr-held-for-planner') return true;
  return (
    row.id === 'component-liveness' && ['judgment', 'executor-cap', 'scheduler'].includes(itemId)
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
  return (text) => {
    const planner = readRosterChecked(boardDir).roster.sessions.find(
      (e) => e.role === 'planner' && e.status === 'running',
    );
    if (!planner) throw new Error('no running planner session in the roster');
    return writeMessageRequest(boardDir, planner.name, text, now);
  };
}

function messageText(
  report: Pick<WatchdogReport, 'cap' | 'load' | 'usage'>,
  row: ReportRow,
  item: ReportRow['pending'][number],
): string {
  const parts = [
    `[watchdog-report {id}] row ${row.id} (${row.name}): item ${item.id}, ${item.ageSeconds}s old, limit ${row.limitSeconds}s (${row.limitSource})`,
  ];
  if (item.detail) parts.push(item.detail);
  if (item.id === 'executor-cap') {
    parts.push(
      `cap ${report.cap.cap} limited by ${report.cap.limitedBy}, load ${report.load.loadAvg1.toFixed(2)} on ${report.load.cpus} cpus, usage ${report.usage}`,
    );
  }
  // One line: a newline would run as separate input.
  return parts.join('; ').replace(/[\r\n]+/g, ' ');
}

/**
 * Send what is due, settle receipts and return one entry per open pushed gap. A gap that closed loses
 * its notice, so a later gap on the same item reports at once. Nothing is sent when nothing is pushed.
 */
export function deliverReports(
  boardDir: string,
  report: Pick<WatchdogReport, 'rows' | 'cap' | 'load' | 'usage'>,
  now: Date,
  send: PlannerSend,
): ReportDelivery[] {
  const previous = readNotices(boardDir);
  const next: Record<string, Notice> = {};
  const out: ReportDelivery[] = [];
  for (const row of report.rows) {
    for (const item of row.pending) {
      if (!item.gap || !isPushed(row, item.id)) continue;
      const key = `${row.id}/${item.id}`;
      const base = { row: row.id, item: item.id, limitSeconds: row.limitSeconds };
      let notice = previous[key];
      if (notice && hasReceipt(boardDir, notice.messageId)) {
        // Confirmed: no further message until the repeat is due.
        delete notice.unconfirmedSince;
        notice = { ...notice };
        next[key] = notice;
      }
      const sentMs = notice ? Date.parse(notice.sentAt) : Number.NaN;
      const ageS = Number.isFinite(sentMs) ? (now.getTime() - sentMs) / 1000 : Infinity;
      if (notice && ageS < REPORT_REPEAT_SECONDS) {
        next[key] = notice;
        out.push({ ...base, ...stateOf(boardDir, notice, ageS, row.limitSeconds) });
        continue;
      }
      // Due: first report, or the 60-minute repeat of a gap that is still open.
      const carried =
        notice && !hasReceipt(boardDir, notice.messageId)
          ? (notice.unconfirmedSince ?? (ageS >= row.limitSeconds ? notice.sentAt : undefined))
          : undefined;
      try {
        const messageId = send(messageText(report, row, item));
        const fresh: Notice = {
          row: row.id,
          item: item.id,
          messageId,
          sentAt: now.toISOString(),
          ...(carried ? { unconfirmedSince: carried } : {}),
        };
        next[key] = fresh;
        out.push({ ...base, ...stateOf(boardDir, fresh, 0, row.limitSeconds) });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        if (!notice) {
          out.push({ ...base, messageId: null, sentAt: null, state: 'unsent', error });
          continue;
        }
        next[key] = carried ? { ...notice, unconfirmedSince: carried } : notice;
        out.push({
          ...base,
          ...stateOf(boardDir, next[key]!, ageS, row.limitSeconds),
          error,
        });
      }
    }
  }
  if (JSON.stringify(previous) !== JSON.stringify(next)) writeNotices(boardDir, next);
  return out;
}

function stateOf(
  boardDir: string,
  notice: Notice,
  ageS: number,
  limitSeconds: number,
): Pick<ReportDelivery, 'messageId' | 'sentAt' | 'state'> {
  const confirmed = hasReceipt(boardDir, notice.messageId);
  return {
    messageId: notice.messageId,
    sentAt: notice.sentAt,
    state: confirmed
      ? 'confirmed'
      : notice.unconfirmedSince || ageS >= limitSeconds
        ? 'unconfirmed'
        : 'pending',
  };
}
