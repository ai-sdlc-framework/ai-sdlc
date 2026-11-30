/**
 * AISDLC-1397 — GitHub issues a backlog task names, and the `Refs #N` lines of its PR.
 *
 * A backlog-task PR writes `Refs #N` (never a closing keyword) for each issue of this
 * repository the task names; when the PR lands, the reconciler comments on each such issue
 * with the PR number and merge sha. A human closes the issue.
 *
 * @module util/issue-refs
 */

/** `owner/repo` of a GitHub remote URL (https, ssh or scp form), or undefined. */
export function parseRepoSlug(remoteUrl: string): string | undefined {
  const m = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
    remoteUrl.trim(),
  );
  return m ? `${m[1]}/${m[2]}` : undefined;
}

const ISSUE_URL = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)/gi;

function issueUrls(text: string, repoSlug: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(ISSUE_URL)) {
    if (`${m[1]}/${m[2]}`.toLowerCase() === repoSlug.toLowerCase()) out.push(Number(m[3]));
  }
  return out;
}

/**
 * Issue numbers of this repository a task names: an issue URL of `repoSlug` in its
 * `references` or body, or a bare `#N` reference entry. A bare `#N` in prose is not read
 * (it is as often a PR number); an issue URL of another repository is ignored.
 */
export function referencedIssues(
  task: { references?: string[]; rawBody?: string; description?: string },
  repoSlug: string | undefined,
): number[] {
  const found: number[] = [];
  for (const ref of task.references ?? []) {
    const bare = /^#(\d+)$/.exec(ref.trim());
    if (bare) found.push(Number(bare[1]));
    else if (repoSlug) found.push(...issueUrls(ref, repoSlug));
  }
  if (repoSlug) {
    found.push(...issueUrls(`${task.description ?? ''}\n${task.rawBody ?? ''}`, repoSlug));
  }
  return [...new Set(found.filter((n) => Number.isSafeInteger(n) && n > 0))];
}

/** Issue numbers of the `Refs #N` lines of a PR body, in order, without duplicates. */
export function refsLines(body: string): number[] {
  const out = [...body.matchAll(/^Refs #(\d+)\s*$/gm)].map((m) => Number(m[1]));
  return [...new Set(out)];
}

/** The comment posted on a referenced issue when the PR lands. */
export function landedIssueComment(
  pr: number,
  mergeSha: string | undefined,
  taskId: string | undefined,
): string {
  const task = taskId ? ` for ${taskId}` : '';
  const sha = mergeSha ? ` (merge sha ${mergeSha})` : '';
  return (
    `Work referencing this issue landed in #${pr}${task}${sha}. ` +
    `This comment does not close the issue; a maintainer closes it when the issue is fully resolved.`
  );
}
