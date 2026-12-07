/**
 * AISDLC-1529: the expiry of a PR hold. `cli-hierarchy pr-hold <pr> --reason <text> --until <date>`
 * stores the date in the PR's landing record (`<board>/landing/<pr>.json`, field `holdUntil`), which
 * the reconciler, `status` and the gap watchdog already read. The date never lifts the label: only
 * `pr-hold --clear` does. A hold with no date counts as expired.
 */

import { listLanding, readLanding, writeLanding } from './reconcile.js';

export type HoldUntilParse = { ok: true; iso: string } | { ok: false; error: string };

const ISO_SHAPE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Parse an ISO date (taken as the end of that day, UTC) or date-time; refuse the unparseable and the past. */
export function parseHoldUntil(raw: string, now: Date): HoldUntilParse {
  const text = raw.trim();
  if (!ISO_SHAPE.test(text)) {
    return { ok: false, error: `--until '${raw}' is not an ISO date or date-time` };
  }
  const ms = Date.parse(DATE_ONLY.test(text) ? `${text}T23:59:59.999Z` : text);
  if (!Number.isFinite(ms)) {
    return { ok: false, error: `--until '${raw}' is not an ISO date or date-time` };
  }
  if (ms <= now.getTime()) return { ok: false, error: `--until '${raw}' is in the past` };
  return { ok: true, iso: new Date(ms).toISOString() };
}

/** Store (or, with `null`, remove) the hold date; a PR with no landing record gets one. */
export function setHoldUntil(boardDir: string, pr: number, until: string | null, ts: string): void {
  const existing = readLanding(boardDir, pr);
  if (existing) {
    const { holdUntil: _drop, ...rest } = existing;
    writeLanding(boardDir, until === null ? rest : { ...rest, holdUntil: until });
    return;
  }
  if (until === null) return;
  writeLanding(boardDir, {
    pr,
    kind: 'docs',
    owner: 'planner',
    state: 'no-match',
    action: 'held',
    lastActionAt: ts,
    holdUntil: until,
    history: [],
  });
}

/** Every stored hold date by PR number. */
export function holdDates(boardDir: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const r of listLanding(boardDir)) if (r.holdUntil) out.set(r.pr, r.holdUntil);
  return out;
}

/** True when the date is still ahead of `nowMs`; a missing or unreadable date is expired. */
export function holdIsFuture(holdUntil: string | undefined, nowMs: number): boolean {
  if (!holdUntil) return false;
  const at = Date.parse(holdUntil);
  return Number.isFinite(at) && at > nowMs;
}
