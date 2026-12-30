/**
 * Queued peer messages for the dispatch hooks module to deliver (AISDLC-1446).
 *
 * Since AISDLC-1464 `cli-hierarchy send` delivers nothing: the harness publishes no socket wire format, so
 * only `$.session.send` from a hooks module reaches a session. A CLI that must tell a session something
 * (the operator digest's "not a duplicate" veto) writes a request here instead. `cli-hierarchy tick`
 * reports the pending requests; the dispatch module sends each through `$.session.send` and writes
 * `<id>.delivered` beside it; the next tick drops every request that has its delivered marker.
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { checkSendTarget } from './send.js';
import { readRosterChecked } from './roster.js';

export const MESSAGE_REQUEST_DIR = 'message-requests';
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SAFE_ID = /^[0-9]+-[a-z0-9]+$/;

/** One message waiting for the dispatch module. */
export interface MessageRequest {
  id: string;
  to: string;
  text: string;
  at: string;
  /** `false`: information, sent only with a message that needs action (AISDLC-1969). */
  needsAction?: boolean;
}

/**
 * Queue `text` for the roster session `to`. Throws the reason when `to` is not in this project's roster,
 * is not a safe name, or the text holds a newline, so a message nobody can deliver is never reported as
 * queued. Returns the request id. A `{id}` in the text is replaced by the request id (AISDLC-1525), so a
 * receiver can write a receipt for exactly that message.
 */
export function writeMessageRequest(
  boardDir: string,
  to: string,
  text: string,
  now: Date,
  needsAction: boolean = true,
): string {
  if (!SAFE_NAME.test(to)) throw new Error(`'${to}' is not a valid session name`);
  if (/[\r\n]/.test(text)) throw new Error('refusing to queue: the text contains a newline');
  const check = checkSendTarget(readRosterChecked(boardDir).roster.sessions, to);
  if (!check.ok) throw new Error(check.reason);
  const id = `${now.getTime()}-${Math.random().toString(36).slice(2, 8) || '0'}`;
  const dir = path.join(boardDir, MESSAGE_REQUEST_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${id}.json`),
    JSON.stringify({
      id,
      to,
      text: text.replaceAll('{id}', id),
      at: now.toISOString(),
      ...(needsAction ? {} : { needsAction }),
    }),
  );
  return id;
}

/**
 * Drop every request the dispatch module marked delivered, and return the ones still pending, oldest
 * first. An unreadable request is skipped and left in place.
 */
export function settleMessageRequests(boardDir: string): MessageRequest[] {
  const dir = path.join(boardDir, MESSAGE_REQUEST_DIR);
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return [];
  }
  const delivered = new Set(
    files
      .filter((f) => f.endsWith('.delivered') || f.endsWith('.retried'))
      .map((f) => f.slice(0, f.lastIndexOf('.'))),
  );
  // A request removed while its line was held (a superseded watchdog report) leaves only the marker.
  for (const f of files.filter((n) => n.endsWith('.delivered'))) {
    if (!files.includes(`${f.slice(0, -'.delivered'.length)}.json`)) {
      rmSync(path.join(dir, f), { force: true });
    }
  }
  const out: MessageRequest[] = [];
  for (const f of files.filter((n) => n.endsWith('.json')).sort()) {
    const id = f.slice(0, -'.json'.length);
    if (delivered.has(id)) {
      rmSync(path.join(dir, f), { force: true });
      rmSync(path.join(dir, `${id}.delivered`), { force: true });
      rmSync(path.join(dir, `${id}.retried`), { force: true });
      continue;
    }
    try {
      const r = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as Partial<MessageRequest>;
      if (
        r.id === id &&
        SAFE_ID.test(id) &&
        typeof r.to === 'string' &&
        SAFE_NAME.test(r.to) &&
        typeof r.text === 'string' &&
        typeof r.at === 'string'
      ) {
        out.push({
          id,
          to: r.to,
          text: r.text,
          at: r.at,
          ...(r.needsAction === false ? { needsAction: false } : {}),
        });
      }
    } catch {
      /* an unreadable request contributes nothing */
    }
  }
  return out;
}
