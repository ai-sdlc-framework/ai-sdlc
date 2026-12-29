/**
 * AISDLC-1503: the PRs carrying `ai-sdlc/hold`, for `cli-hierarchy status`. One REST read
 * (`gh api .../issues?labels=...&state=all`); a PR that merged or closed with the label still on
 * it is flagged stale, since nothing reads the label again.
 */

import { PR_HOLD_LABEL } from '../governance/merge-if-eligible.js';
import { holdDates, holdIsFuture } from './hold-until.js';
import { formatAge } from './status.js';
import type { AsyncCommandRunner, CommandRunner } from './types.js';

export interface HeldPr {
  pr: number;
  state: 'open' | 'closed' | 'merged';
  /** Last update of the PR (the label add is the usual last event on a held PR). */
  updatedAt: string;
  /** AISDLC-1529: the hold's expiry from the landing record; absent when the hold has no date. */
  holdUntil?: string;
}

interface IssueRow {
  number?: number;
  state?: string;
  updated_at?: string;
  pull_request?: { merged_at?: string | null };
}

export function heldPrsArgs(): string[] {
  return [
    'api',
    `repos/{owner}/{repo}/issues?labels=${encodeURIComponent(PR_HOLD_LABEL)}&state=all&per_page=100`,
  ];
}

/**
 * PRs carrying the hold label; `[]` when gh fails (status stays read-only and never throws).
 * `run` is called before the first await, so with an async runner the read runs beside the
 * caller's own work (AISDLC-1838).
 */
export async function listHeldPrs(
  run: CommandRunner | AsyncCommandRunner,
  cwd: string,
  boardDir?: string,
): Promise<HeldPr[]> {
  try {
    const r = await run('gh', heldPrsArgs(), { cwd });
    if (r.status !== 0) return [];
    const rows = JSON.parse(r.stdout) as IssueRow[];
    // The dates come from every landing record, so they are read only when a PR is held.
    const dates = boardDir && rows.length > 0 ? holdDates(boardDir) : new Map<number, string>();
    return rows.flatMap((row) => {
      if (typeof row.number !== 'number' || !row.pull_request) return [];
      const state = row.pull_request.merged_at
        ? 'merged'
        : row.state === 'closed'
          ? 'closed'
          : 'open';
      const holdUntil = dates.get(row.number);
      return [
        {
          pr: row.number,
          state,
          updatedAt: row.updated_at ?? '',
          ...(holdUntil ? { holdUntil } : {}),
        } as HeldPr,
      ];
    });
  } catch {
    return [];
  }
}

/** One line per held PR with its age; a merged or closed one is flagged stale. */
export function formatHeldPrs(held: readonly HeldPr[], nowMs: number): string[] {
  return held.map((h) => {
    const until = h.holdUntil
      ? `until ${h.holdUntil}${holdIsFuture(h.holdUntil, nowMs) ? '' : ' EXPIRED'}`
      : 'no date';
    const base = `HELD PR #${h.pr} (${PR_HOLD_LABEL}) age ${formatAge(h.updatedAt, nowMs)}, ${until}`;
    return h.state === 'open'
      ? base
      : `${base}: STALE, PR is ${h.state}; clear it with \`cli-hierarchy pr-hold ${h.pr} --clear\``;
  });
}
