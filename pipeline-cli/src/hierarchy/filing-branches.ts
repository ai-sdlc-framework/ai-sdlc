import { LANDING_NAMES as names } from './landing-names.js';

/**
 * Head-branch prefixes `cli-file` opens its filing PRs from (AISDLC-1235). `cli-file` and the
 * reconciler's docs lane both read these, so a new filing shape cannot be classified as a task PR.
 */
export const FILE_BRANCH_PREFIX = names.filePrefix;
/** `cli-file task --update` branch: `ai-sdlc/update-<id>`. */
export const UPDATE_BRANCH_PREFIX = names.updatePrefix;
/**
 * `cli-file task --close` branch: `ai-sdlc/close-<id>` (AISDLC-1477). Never the task's own
 * `ai-sdlc/file-<id>`, which a merged filing PR leaves on origin off main's history.
 */
export const CLOSE_BRANCH_PREFIX = names.closePrefix;
/** Head branches the reconciler's docs lane owns (never a task manifest's branch). */
export const DOCS_BRANCH_PREFIXES = [
  FILE_BRANCH_PREFIX,
  UPDATE_BRANCH_PREFIX,
  CLOSE_BRANCH_PREFIX,
  names.docsPrefix,
] as const;

/** True when a head branch is a filing/docs branch (AISDLC-1248); shared by every guard. */
export function isFilingBranch(branch: string | undefined): boolean {
  return DOCS_BRANCH_PREFIXES.some((p) => (branch ?? '').startsWith(p));
}

/** The `cli-file` commit verbs: file, update (`--update`) and close (`--close`). */
export type FilingVerb = 'file' | 'update' | 'close';

/**
 * Commit subject `cli-file` writes for a filing (AISDLC-1428). The one definition: `cli-file`
 * builds its subjects here and {@link isFilingSubject} matches the same shape.
 */
export function filingCommitSubject(verb: FilingVerb, id: string): string {
  return `chore(docs): ${verb} backlog task ${id} (${id})`;
}

/** Longest batch subject: commitlint allows 100 and a squash merge appends ` (#n)`. */
const BATCH_SUBJECT_MAX = 90;

/**
 * AISDLC-1800: commit subject for a batch filing. Lists every id; a list too long for a commit
 * header becomes a count and the first and last id (the PR body always lists all of them).
 */
export function filingBatchSubject(ids: readonly string[]): string {
  const all = `chore(docs): file backlog tasks ${ids.join(', ')}`;
  if (all.length <= BATCH_SUBJECT_MAX) return all;
  return `chore(docs): file ${ids.length} backlog tasks ${ids[0]}..${ids[ids.length - 1]}`;
}

const BATCH_SUBJECT_RE =
  /^chore\(docs\): file (?:backlog tasks [A-Z]+-[\d.]+(?:, [A-Z]+-[\d.]+)+|\d+ backlog tasks [A-Z]+-[\d.]+\.\.[A-Z]+-[\d.]+)(?: \(#\d+\))?$/;

/** AISDLC-1800: the branch of a batch filing, `ai-sdlc/file-<first id>-batch-<count>`. */
export function filingBatchBranch(firstId: string, count: number): string {
  return `${FILE_BRANCH_PREFIX}${firstId.toLowerCase()}-batch-${count}`;
}

/** True for a branch built by {@link filingBatchBranch}. */
export function isBatchFilingBranch(branch: string): boolean {
  return branch.startsWith(FILE_BRANCH_PREFIX) && /-\d+(?:\.\d+)*-batch-\d+$/.test(branch);
}

/** A file or update subject, with the `(#n)` a squash merge appends. Close is a real completion. */
const FILING_SUBJECT_RE =
  /^chore\(docs\): (?:file|update) backlog task (\S+) \(\1\)(?: \(#\d+\))?$/;

/** True when a commit subject is a `cli-file` file or update commit: never the task shipping. */
export function isFilingSubject(subject: string): boolean {
  const s = subject.trim();
  return FILING_SUBJECT_RE.test(s) || BATCH_SUBJECT_RE.test(s);
}
