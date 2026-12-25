/**
 * Stored tier notices (AISDLC-1753). Every notice to a tier is appended to the board before it is
 * sent and stays unread until the receiving session acknowledges it. The file is append-only JSON
 * lines (`notice`, `queued`, `read`), so the CLI and a hooks module never overwrite each other.
 * The hooks module reads and marks the same file (`ai-sdlc-plugin/hooks/hierarchy/tier-notices.ts`).
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { writeMessageRequest } from '../hierarchy/message-request.js';
import { readRosterChecked } from '../hierarchy/roster.js';
import type { EscalationTier } from './decision-record.js';

/** Relative to the board directory. */
export const TIER_NOTICES_FILE = 'handoff/tier-notices.jsonl';

export interface TierNotice {
  id: string;
  decisionId: string;
  tier: EscalationTier;
  at: string;
  text: string;
  /** The message request that carries it to the session; absent when none could be queued. */
  requestId?: string;
  read: boolean;
}

function append(boardDir: string, line: Record<string, unknown>): void {
  const file = path.join(boardDir, TIER_NOTICES_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(line)}\n`, 'utf8');
}

/** Append one unread notice and return its id. Throws when the board cannot be written. */
export function recordTierNotice(
  boardDir: string,
  notice: { decisionId: string; tier: EscalationTier; text: string },
  at: Date,
): string {
  const id = `${at.getTime()}-${Math.random().toString(36).slice(2, 8) || '0'}`;
  append(boardDir, { type: 'notice', id, ...notice, at: at.toISOString() });
  return id;
}

/** Note which message request carries the notice, so it is not queued a second time. */
export function markTierNoticeQueued(boardDir: string, id: string, requestId: string): void {
  append(boardDir, { type: 'queued', id, requestId });
}

/** Every stored notice, oldest first. A missing file or a torn line contributes nothing. */
export function readTierNotices(boardDir: string): TierNotice[] {
  let raw: string;
  try {
    raw = readFileSync(path.join(boardDir, TIER_NOTICES_FILE), 'utf8');
  } catch {
    return [];
  }
  const out = new Map<string, TierNotice>();
  for (const line of raw.split('\n')) {
    try {
      const e = JSON.parse(line) as Partial<TierNotice> & { type?: string };
      if (typeof e.id !== 'string') continue;
      if (e.type === 'notice' && typeof e.text === 'string' && typeof e.decisionId === 'string') {
        const { type: _type, ...notice } = e;
        out.set(e.id, { ...(notice as TierNotice), read: false });
        continue;
      }
      const known = out.get(e.id);
      if (!known) continue;
      if (e.type === 'read') known.read = true;
      else if (e.type === 'queued') known.requestId = e.requestId;
    } catch {
      /* skip */
    }
  }
  return [...out.values()];
}

/** Notices not yet acknowledged, of one tier when given. */
export function unreadTierNotices(boardDir: string, tier?: EscalationTier): TierNotice[] {
  return readTierNotices(boardDir).filter((n) => !n.read && (!tier || n.tier === tier));
}

/**
 * Redelivery: queue every unread notice that no message request carries yet, because no session of
 * its tier was running when it was raised. One that still cannot be queued stays unread for the next
 * run. Returns how many were queued.
 */
export function queueUnreadTierNotices(boardDir: string, at: Date): number {
  const waiting = unreadTierNotices(boardDir).filter((n) => !n.requestId);
  if (waiting.length === 0) return 0;
  let queued = 0;
  try {
    const sessions = readRosterChecked(boardDir).roster.sessions;
    for (const n of waiting) {
      const role = n.tier === 'design' ? 'planner' : 'operator-dispatch';
      const to = sessions.find((s) => s.role === role && s.status === 'running');
      if (!to) continue;
      markTierNoticeQueued(boardDir, n.id, writeMessageRequest(boardDir, to.name, n.text, at));
      queued++;
    }
  } catch {
    /* an unreadable roster or unwritable board: retried on the next run */
  }
  return queued;
}
