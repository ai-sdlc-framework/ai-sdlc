/**
 * AISDLC-1386: hold one PR open for a human. `cli-hierarchy pr-hold <pr> --reason <text>`
 * adds the `ai-sdlc/hold` label and posts the reason as a PR comment; `--clear` removes the
 * label. `cli-merge-if-eligible` and the reconciler read the label and never arm, flip or
 * merge a held PR. Holding also turns GitHub auto-merge off: an armed PR would otherwise
 * merge on green with nothing re-reading the label.
 */

import { disableAutoMergeArgs, PR_HOLD_LABEL } from '../governance/merge-if-eligible.js';
import type { CommandRunner } from './types.js';

export interface PrHoldResult {
  ok: boolean;
  error?: string;
  /** Auto-merge was turned off by this hold (false when the PR was not armed). */
  disarmed?: boolean;
}

/**
 * AISDLC-1503: label edits go through the REST issues-labels API. `gh pr edit` reads the PR through
 * GraphQL and fails on repositories where "Projects (classic)" is deprecated.
 */
export function holdLabelArgs(pr: number, clear: boolean): string[] {
  return clear
    ? [
        'api',
        '-X',
        'DELETE',
        `repos/{owner}/{repo}/issues/${pr}/labels/${encodeURIComponent(PR_HOLD_LABEL)}`,
      ]
    : [
        'api',
        '-X',
        'POST',
        `repos/{owner}/{repo}/issues/${pr}/labels`,
        '-f',
        `labels[]=${PR_HOLD_LABEL}`,
      ];
}

/** REST read of a PR's state: prints `OPEN`, `CLOSED` or `MERGED`. */
export function prStateArgs(pr: number): string[] {
  return [
    'api',
    `repos/{owner}/{repo}/pulls/${pr}`,
    '--jq',
    'if .merged then "MERGED" else (.state | ascii_upcase) end',
  ];
}

function failed(step: string, r: { status: number | null; stderr: string }): PrHoldResult {
  return { ok: false, error: `${step} failed: ${r.stderr.trim() || `exit ${String(r.status)}`}` };
}

/** Add (or, with `clear`, remove) the hold label on one PR and comment why. */
export function prHold(
  run: CommandRunner,
  cwd: string,
  pr: number,
  opts: { clear: boolean; reason?: string; by: string },
): PrHoldResult {
  const n = String(pr);
  if (!opts.clear) {
    // A held PR that already merged or closed is a stale label nobody will read again.
    const state = run('gh', prStateArgs(pr), { cwd });
    if (state.status !== 0) return failed('gh api (PR state)', state);
    const current = state.stdout.trim();
    if (current !== '' && current !== 'OPEN') {
      return {
        ok: false,
        error: `PR #${n} is ${current.toLowerCase()}; a merged or closed PR cannot be held`,
      };
    }
    // The label may not exist in an adopter repository yet; `--force` makes this idempotent.
    const created = run(
      'gh',
      [
        'label',
        'create',
        PR_HOLD_LABEL,
        '--color',
        'B60205',
        '--description',
        'Held for a human: never armed or merged by the pipeline',
        '--force',
      ],
      { cwd },
    );
    if (created.status !== 0) return failed('gh label create', created);
  }
  const edit = run('gh', holdLabelArgs(pr, opts.clear), { cwd });
  if (edit.status !== 0) return failed('gh api (label)', edit);
  // `gh` exits non-zero when auto-merge is not enabled; that PR is already held by the label.
  const disarmed = !opts.clear && run('gh', disableAutoMergeArgs(pr), { cwd }).status === 0;
  const body = opts.clear
    ? `Hold lifted by ${opts.by}${opts.reason ? `: ${opts.reason}` : ''}. The pipeline may arm and merge this PR again.`
    : `Held by ${opts.by}: ${opts.reason ?? ''}\n\nLabel \`${PR_HOLD_LABEL}\`: the pipeline does not arm, flip or merge this PR until \`cli-hierarchy pr-hold ${n} --clear\`.`;
  const comment = run('gh', ['pr', 'comment', n, '--body', body], { cwd });
  if (comment.status !== 0) return failed('gh pr comment', comment);
  return { ok: true, ...(opts.clear ? {} : { disarmed }) };
}
