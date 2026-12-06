/**
 * AISDLC-1505: a complete changed-file list for a PR head, from a local `git diff`.
 *
 * GitHub's compare endpoint lists at most 300 files, so a larger PR has no complete API
 * source. This fetches the pinned head and base SHAs into the local repo and diffs them.
 * Every failure stays fail-closed and names which step failed.
 */
import { spawnSync } from 'node:child_process';

export interface LocalChangedFile {
  path: string;
  /** Present for renames and copies: the path the file had before. */
  previousPath?: string;
  /** GitHub-style status: added, modified, removed, renamed, copied, changed. */
  status: string;
}

export type LocalDiffResult = { files: LocalChangedFile[] } | { refusal: string };

export type LocalGit = (args: string[], cwd?: string) => { status: number | null; stdout: string };

const defaultGit: LocalGit = (args, cwd) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout ?? '' };
};

const STATUS_NAMES: Record<string, string> = {
  A: 'added',
  M: 'modified',
  D: 'removed',
  R: 'renamed',
  C: 'copied',
  T: 'changed',
};

/** Parse `git diff --name-status -z` output; `undefined` on any malformed record. */
export function parseNameStatusZ(out: string): LocalChangedFile[] | undefined {
  const parts = out.split('\0');
  if (parts[parts.length - 1] === '') parts.pop();
  const files: LocalChangedFile[] = [];
  let i = 0;
  while (i < parts.length) {
    const status = STATUS_NAMES[parts[i][0]];
    if (!status) return undefined;
    if (status === 'renamed' || status === 'copied') {
      const previousPath = parts[i + 1];
      const path = parts[i + 2];
      if (!previousPath || !path) return undefined;
      files.push({ path, previousPath, status });
      i += 3;
    } else {
      const path = parts[i + 1];
      if (!path) return undefined;
      files.push({ path, status });
      i += 2;
    }
  }
  return files;
}

/**
 * Every file changed between the merge base of `baseSha`/`headSha` and `headSha`.
 * Refuses (never returns a partial list) when the head cannot be fetched, the fetched
 * commit is not `headSha`, or the diff fails.
 */
export function localDiffChangedFiles(
  baseSha: string,
  headSha: string,
  cwd?: string,
  git: LocalGit = defaultGit,
): LocalDiffResult {
  const fetched = git(['fetch', '--quiet', '--no-tags', 'origin', headSha, baseSha], cwd);
  if (fetched.status !== 0) {
    return {
      refusal: `local diff: could not fetch head ${headSha} and base ${baseSha} from origin`,
    };
  }
  const resolved = git(['rev-parse', '--verify', `${headSha}^{commit}`], cwd);
  if (resolved.status !== 0 || resolved.stdout.trim().toLowerCase() !== headSha.toLowerCase()) {
    return {
      refusal: `local diff: the fetched head (${resolved.stdout.trim() || 'none'}) does not match the head being merged (${headSha})`,
    };
  }
  const diff = git(['diff', '--name-status', '-z', '-M', `${baseSha}...${headSha}`], cwd);
  if (diff.status !== 0) {
    return { refusal: `local diff: git diff ${baseSha}...${headSha} failed` };
  }
  const files = parseNameStatusZ(diff.stdout);
  if (!files) return { refusal: 'local diff: could not parse the git diff output' };
  return { files };
}
