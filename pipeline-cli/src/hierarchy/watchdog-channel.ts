/**
 * The channel above the planner (RFC-0064 OQ-3, AISDLC-1528).
 *
 * The watchdog process sends it, so it needs no hierarchy session and no subscription quota. It carries
 * only what the planner has not dealt with: an escalation whose holder is the planner, whose planner is
 * not running, or that the planner has not acted on within the row's limit; and a watchdog-to-planner
 * delivery that stayed unconfirmed (AISDLC-1525). Every send is a desktop notification, plus a chat
 * webhook post when `AI_SDLC_WATCHDOG_WEBHOOK_URL` is set; both carry the same message and there are no
 * severity levels. Nothing is posted to GitHub. An open item is sent again every 60 minutes.
 *
 * The webhook URL is a secret: it is read from the environment, never written to `watchdog.jsonl`, the
 * report, the state file or an error text (at most its host name is).
 */

import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { REPORT_REPEAT_SECONDS } from './watchdog-notify.js';
import { readRosterChecked } from './roster.js';
import { desktopNotice } from './desktop-notice.js';
import type { CommandRunner } from './types.js';
import { WATCHDOG_WEBHOOK_ENV, webhookUrlProblem } from './watchdog-job.js';
import type { WatchdogReport } from './watchdog.js';

export const CHANNEL_FILE = 'watchdog-channel.json';
const LOG_FILE = 'watchdog.jsonl';
export const WEBHOOK_TIMEOUT_MS = 10_000;
const TITLE = 'ai-sdlc watchdog';

export interface ChannelMessage {
  key: string;
  text: string;
}

export interface SendRecord {
  key: string;
  desktop: 'sent' | 'failed';
  webhook: 'sent' | 'failed' | 'unset';
  /** Why a send failed; never carries the webhook URL. */
  error?: string;
}

interface ChannelState {
  sent: Record<string, string>;
  lastFailure?: { at: string; key: string; channel: 'desktop' | 'webhook'; error: string };
}

export interface ChannelDeps {
  run: CommandRunner;
  now: Date;
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  /** Replaces the HTTP client (tests). */
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Whether a planner session is running (tests); the default reads the roster. */
  plannerRunning?: () => boolean;
}

function plannerRunningIn(boardDir: string): boolean {
  try {
    return readRosterChecked(boardDir).roster.sessions.some(
      (e) => e.role === 'planner' && e.status === 'running',
    );
  } catch {
    return false;
  }
}

/** What goes on the channel for this report: escalation gaps and unconfirmed deliveries. */
export function channelMessages(
  report: Pick<WatchdogReport, 'rows' | 'deliveries'>,
  plannerRunning: boolean,
): ChannelMessage[] {
  const out: ChannelMessage[] = [];
  for (const row of report.rows) {
    // A `report` or `repair` outcome never goes here.
    if (row.outcome !== 'escalation') continue;
    const plannerHolds = row.owner === 'planner';
    for (const item of row.pending) {
      if (!(item.gap || plannerHolds || !plannerRunning)) continue;
      const why = item.gap
        ? 'not acted on within the limit'
        : plannerHolds
          ? 'held for the planner'
          : 'no planner is running';
      out.push({
        key: `${row.id}/${item.id}`,
        text: `Watchdog escalation (${why}): ${row.name}: ${item.id} pending ${item.ageSeconds}s, limit ${row.limitSeconds}s${item.detail ? `: ${item.detail}` : ''}`,
      });
    }
  }
  for (const d of report.deliveries ?? []) {
    if (d.state !== 'unconfirmed') continue;
    out.push({
      key: `delivery/${d.row}/${d.item}`,
      text: `Watchdog report to the planner unconfirmed: ${d.row}/${d.item}: message ${d.messageId} sent ${d.sentAt} has no receipt past the limit of ${d.limitSeconds}s`,
    });
  }
  return out.map((m) => ({ ...m, text: m.text.replace(/[\r\n]+/g, ' ') }));
}

function readState(boardDir: string): ChannelState {
  try {
    const v = JSON.parse(readFileSync(path.join(boardDir, CHANNEL_FILE), 'utf8')) as ChannelState;
    return { sent: v.sent && typeof v.sent === 'object' ? v.sent : {}, lastFailure: v.lastFailure };
  } catch {
    return { sent: {} };
  }
}

function writeState(boardDir: string, state: ChannelState): void {
  mkdirSync(boardDir, { recursive: true });
  const target = path.join(boardDir, CHANNEL_FILE);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(tmp, target);
}

/** The error name or code only: a library message may echo the URL. */
function errorKind(err: unknown): string {
  const code = (err as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  if (typeof code === 'string') return code;
  return err instanceof Error ? err.name : 'error';
}

/** One HTTPS post: 10 second timeout, no redirect followed, no shell. Returns an error text, or undefined. */
export async function postWebhook(
  url: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = WEBHOOK_TIMEOUT_MS,
): Promise<string | undefined> {
  const problem = webhookUrlProblem(url);
  if (problem) return problem;
  const host = new URL(url).host;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // `text` for Slack-style receivers, `content` for Discord-style ones: the same message.
      body: JSON.stringify({ text, content: text }),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      return `webhook ${host} answered a redirect (HTTP ${res.status}); redirects are not followed`;
    }
    if (!res.ok) return `webhook ${host} answered HTTP ${res.status}`;
    return undefined;
  } catch (err) {
    return `webhook post to ${host} failed: ${errorKind(err)}`;
  }
}

/** One message to the desktop and, when a URL is set, the webhook; the desktop one never waits on the webhook. */
async function deliver(
  m: ChannelMessage,
  deps: ChannelDeps,
  url: string | undefined,
  nowIso: string,
): Promise<{ record: SendRecord; failure?: ChannelState['lastFailure'] }> {
  let desktop: SendRecord['desktop'] = 'sent';
  let desktopError: string | undefined;
  try {
    const r = desktopNotice(deps.run, m.text, deps.platform, TITLE);
    if (r.status !== 0) throw new Error(`notifier exited ${r.status}`);
  } catch (err) {
    desktop = 'failed';
    desktopError = `desktop notification failed: ${err instanceof Error ? err.message : 'error'}`;
  }
  let webhook: SendRecord['webhook'] = 'unset';
  let webhookError: string | undefined;
  if (url) {
    webhookError = await postWebhook(url, m.text, deps.fetch, deps.timeoutMs);
    webhook = webhookError ? 'failed' : 'sent';
  }
  const error = [desktopError, webhookError].filter(Boolean).join('; ');
  const record: SendRecord = { key: m.key, desktop, webhook, ...(error ? { error } : {}) };
  if (!desktopError && !webhookError) return { record };
  return {
    record,
    failure: {
      at: nowIso,
      key: m.key,
      channel: webhookError ? 'webhook' : 'desktop',
      error: (webhookError ?? desktopError)!,
    },
  };
}

/**
 * Send what is due. An open item is sent again every 60 minutes; one that closed loses its record, so a
 * later one is sent at once. The desktop notification fires whether or not the webhook post succeeded;
 * each result is appended to `watchdog.jsonl`.
 */
export async function sendChannel(
  boardDir: string,
  report: Pick<WatchdogReport, 'rows' | 'deliveries'>,
  deps: ChannelDeps,
): Promise<SendRecord[]> {
  const messages = channelMessages(
    report,
    (deps.plannerRunning ?? (() => plannerRunningIn(boardDir)))(),
  );
  const previous = readState(boardDir);
  const state: ChannelState = {
    sent: Object.fromEntries(
      Object.entries(previous.sent).filter(([k]) => messages.some((m) => m.key === k)),
    ),
    ...(previous.lastFailure ? { lastFailure: previous.lastFailure } : {}),
  };
  const url = (deps.env ?? process.env)[WATCHDOG_WEBHOOK_ENV] || undefined;
  const nowIso = deps.now.toISOString();
  const records: SendRecord[] = [];
  for (const m of messages) {
    const at = Date.parse(state.sent[m.key] ?? '');
    if (Number.isFinite(at) && (deps.now.getTime() - at) / 1000 < REPORT_REPEAT_SECONDS) continue;
    const { record, failure } = await deliver(m, deps, url, nowIso);
    records.push(record);
    if (failure) state.lastFailure = failure;
    const { desktop, webhook } = record;
    // Delivered somewhere: repeat in 60 minutes. Delivered nowhere: try again on the next run.
    if (desktop === 'sent' || webhook === 'sent') state.sent[m.key] = nowIso;
  }
  if (JSON.stringify(previous) !== JSON.stringify(state)) writeState(boardDir, state);
  if (records.length > 0) {
    mkdirSync(boardDir, { recursive: true });
    appendFileSync(
      path.join(boardDir, LOG_FILE),
      JSON.stringify({ at: nowIso, channel: records }) + '\n',
      'utf8',
    );
  }
  return records;
}

/** The `status` line for the last failed send, or none. */
export function formatChannelStatus(boardDir: string): string[] {
  const f = readState(boardDir).lastFailure;
  return f ? [`watchdog channel: last failed send ${f.at} (${f.key}): ${f.error}`] : [];
}

/**
 * One message that is sent once, not repeated (AISDLC-1533: a KPI episode the owner left
 * unacknowledged, or one that reopened three times in 7 days). The caller owns the once-only
 * rule. Same two channels and the same log as {@link sendChannel}; true when it reached either.
 */
export async function sendNotice(
  boardDir: string,
  message: ChannelMessage,
  deps: ChannelDeps,
): Promise<boolean> {
  const nowIso = deps.now.toISOString();
  const url = (deps.env ?? process.env)[WATCHDOG_WEBHOOK_ENV] || undefined;
  const m = { ...message, text: message.text.replace(/[\r\n]+/g, ' ') };
  const { record, failure } = await deliver(m, deps, url, nowIso);
  if (failure) {
    const state = readState(boardDir);
    writeState(boardDir, { ...state, lastFailure: failure });
  }
  mkdirSync(boardDir, { recursive: true });
  appendFileSync(
    path.join(boardDir, LOG_FILE),
    JSON.stringify({ at: nowIso, channel: [record] }) + '\n',
    'utf8',
  );
  return record.desktop === 'sent' || record.webhook === 'sent';
}
