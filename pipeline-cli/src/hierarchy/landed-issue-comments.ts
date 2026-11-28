/**
 * AISDLC-1397 — when a backlog-task PR lands, tell each issue it refers to (`Refs #N` lines of
 * the PR body) which PR and merge sha landed. The issue stays open: a human closes it.
 *
 * @module hierarchy/landed-issue-comments
 */

import { landedIssueComment, refsLines } from '../util/issue-refs.js';
import type { CommandRunner } from './types.js';

/**
 * Reads the PR body, then posts one comment per `Refs #N` issue. Returns the issues commented
 * on, or undefined when the PR body could not be read (nothing is posted then).
 */
export function commentLandedIssues(
  run: CommandRunner,
  cwd: string,
  pr: number,
  mergeSha: string | undefined,
  taskId: string | undefined,
): number[] | undefined {
  const view = run('gh', ['pr', 'view', String(pr), '--json', 'body', '--jq', '.body'], { cwd });
  if (view.status !== 0) return undefined;
  const commented: number[] = [];
  for (const issue of refsLines(view.stdout)) {
    const r = run(
      'gh',
      ['issue', 'comment', String(issue), '--body', landedIssueComment(pr, mergeSha, taskId)],
      { cwd },
    );
    if (r.status === 0) commented.push(issue);
  }
  return commented;
}
