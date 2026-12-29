/**
 * Superseded-PR close (AISDLC-1011, DEC-0266).
 *
 * The one mechanical exception to "never close a PR": a PR the CLI itself opened whose
 * every changed file is already byte-identical on main, and whose task or decision id
 * is carried by a landed PR, holds no work to discard. This module is the ONLY place
 * that runs `gh pr close`; it closes only when all three conditions hold:
 *
 *  (a) the head branch was opened by the CLI (`ai-sdlc/file-*`, `ai-sdlc/decisions-sync`,
 *      or an `ai-sdlc/<task-id>-*` branch whose task is Done);
 *  (b) a task branch's own task id is carried by a different merged PR (cheap pre-check);
 *  (c) every file in the PR diff has the same blob sha on GitHub's main as at the PR
 *      head (or the path is absent on both).
 *
 * The superseding PR named publicly and in the audit is derived from the content, never
 * from a title search: for each verified path, the commit that last touched it on
 * `origin/main` is mapped to its PR. All paths must resolve to one PR; otherwise refuse.
 *
 * Anything it cannot prove (a GitHub read failing, a truncated file list) is "not
 * superseded". The caller leaves such a PR where it was (route-to-planner).
 *
 * Condition (c) and the attribution are also available read-only (`checkOnMain`,
 * AISDLC-1679), for any branch: a routed PR whose change already landed is recorded as
 * such and left open.
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { DECISIONS_SYNC_BRANCH } from '../decisions/remote-persist.js';
import type { CommandRunner } from './types.js';
import { WORK_ITEM_SLUG_SOURCE } from '../dispatch/work-item-id.js';

/** `gh pr view --json files` is capped at this many entries; a full page is not provably complete. */
const FILE_LIST_CAP = 100;

export interface SupersededAudit {
  type: 'superseded-close';
  ts: string;
  pr: number;
  supersededBy: number;
  /** Merge commit on main that landed the content. */
  mergeCommit: string;
  /** path -> blob sha (the shared content hash), or null when deleted on both sides. */
  contentHashes: Record<string, string | null>;
}

export type SupersededResult =
  | { closed: true; supersededBy: number; mergeCommit: string; audit: SupersededAudit }
  /**
   * `final` (AISDLC-1833): the answer stands while the PR head and main are unchanged. Absent
   * after a failed read, comment or close, so the caller asks again.
   */
  | { closed: false; reason: string; final?: true };

/** True when the branch name is one the CLI creates. Pure. */
export function isCliBranchShape(branch: string): boolean {
  return (
    branch === DECISIONS_SYNC_BRANCH ||
    branch.startsWith('ai-sdlc/file-') ||
    new RegExp(`^ai-sdlc/${WORK_ITEM_SLUG_SOURCE}-`).test(branch)
  );
}

/** Task id named by an `ai-sdlc/<task-id>-*` branch, upper-cased, when the branch has that shape. */
function branchTaskId(branch: string): string | undefined {
  const m = new RegExp(`^ai-sdlc/(${WORK_ITEM_SLUG_SOURCE})-`).exec(branch);
  return m ? m[1]!.toUpperCase() : undefined;
}

/** Whether `backlog/completed/` holds the task's file. */
export function taskIsDone(cwd: string, taskId: string): boolean {
  const dir = path.join(cwd, 'backlog', 'completed');
  if (!existsSync(dir)) return false;
  return readdirSync(dir).some((f) => isTaskFile(f, taskId));
}

/** Whether `file` is the backlog file of `taskId`. Pure. */
function isTaskFile(file: string, taskId: string): boolean {
  const n = path.basename(file).toLowerCase();
  const id = taskId.toLowerCase();
  return n.startsWith(`${id} `) || n.startsWith(`${id}-`);
}

/**
 * True when `origin/main` was read and does not hold the completed task either. When it does, or
 * cannot be read, a checkout that lags main may answer differently on the next pass.
 */
function notDoneOnMain(run: CommandRunner, cwd: string, taskId: string): boolean {
  const r = run('git', ['ls-tree', '--name-only', 'origin/main', 'backlog/completed/'], { cwd });
  return r.status === 0 && !r.stdout.split('\n').some((f) => isTaskFile(f, taskId));
}

interface PrView {
  state: string;
  headRefName: string;
  headRefOid: string;
  title: string;
  isCrossRepository: boolean;
  files: { path: string }[];
}

function readJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** What the read-only check found for one PR head against one main commit (AISDLC-1679). */
export interface OnMainCheck {
  headSha: string;
  mainSha: string;
  /** The one merged PR that carries every changed file; absent when the PR still holds work. */
  by?: { pr: number; mergeCommit: string };
}

type ContentResult =
  | {
      ok: true;
      supersededBy: number;
      mergeCommit: string;
      contentHashes: Record<string, string | null>;
    }
  /** `unread`: a read failed, so the answer may differ on the next try. */
  | { ok: false; reason: string; unread?: boolean };

/** Blob sha of `file` at `ref` (default branch when omitted); null when absent; undefined when unreadable. */
function blobSha(
  run: CommandRunner,
  cwd: string,
  file: string,
  ref?: string,
): string | null | undefined {
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  const r = run(
    'gh',
    ['api', `repos/{owner}/{repo}/contents/${encodeURI(file)}${query}`, '--jq', '.sha'],
    { cwd },
  );
  if (r.status === 0) {
    const sha = r.stdout.trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
  }
  return /404|Not Found/i.test(`${r.stderr}${r.stdout}`) ? null : undefined;
}

/** The merged PR (number + merge commit) that last touched `file` on origin/main. */
function landingPr(
  run: CommandRunner,
  cwd: string,
  file: string,
): { pr: number; sha: string } | undefined {
  const log = run('git', ['log', '-1', '--format=%H%x09%s', 'origin/main', '--', file], { cwd });
  if (log.status !== 0) return undefined;
  const [sha, ...rest] = log.stdout.trim().split('\t');
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return undefined;
  const m = /\(#(\d+)\)\s*$/.exec(rest.join('\t').trim());
  if (m) return { pr: Number(m[1]), sha };
  const listed = run(
    'gh',
    ['pr', 'list', '--state', 'merged', '--search', sha, '--json', 'number,mergeCommit'],
    { cwd },
  );
  const prs =
    listed.status === 0
      ? readJson<{ number: number; mergeCommit?: { oid?: string } }[]>(listed.stdout)
      : undefined;
  const hit = prs?.find((p) => p.mergeCommit?.oid === sha);
  return hit ? { pr: hit.number, sha } : undefined;
}

/** (c) every diff path is byte-identical on main, and one merged PR landed all of them. */
function contentLandedBy(
  run: CommandRunner,
  cwd: string,
  pr: number,
  files: string[],
  headSha: string,
  mainRef?: string,
): ContentResult {
  const no = (reason: string, unread?: boolean): ContentResult => ({ ok: false, reason, unread });

  // Every diff path is byte-identical on GitHub's main.
  const contentHashes: Record<string, string | null> = {};
  for (const f of files) {
    const onHead = blobSha(run, cwd, f, headSha);
    const onMain = blobSha(run, cwd, f, mainRef);
    if (onHead === undefined || onMain === undefined) return no(`could not read ${f}`, true);
    if (onHead !== onMain) return no(`${f} differs on main`);
    contentHashes[f] = onMain;
  }

  // Attribute the content: the PR behind the main commit that last touched each path.
  const landed = new Map<number, string>();
  for (const f of files) {
    const hit = landingPr(run, cwd, f);
    if (!hit) return no(`could not attribute ${f} to a merged PR`, true);
    if (hit.pr === pr) return no(`${f} is attributed to this PR itself`);
    landed.set(hit.pr, hit.sha);
  }
  if (landed.size !== 1) {
    const names = [...landed].map(([n, sha]) => `#${n} (${sha.slice(0, 12)})`).join(', ');
    return no(`paths landed through different PRs: ${names}`);
  }
  const [[supersededBy, mergeCommit]] = [...landed] as [[number, string]];
  return { ok: true, supersededBy, mergeCommit, contentHashes };
}

function readPr(run: CommandRunner, cwd: string, pr: number): PrView | undefined {
  const view = run(
    'gh',
    [
      'pr',
      'view',
      String(pr),
      '--json',
      'state,headRefName,headRefOid,title,isCrossRepository,files',
    ],
    { cwd },
  );
  return view.status === 0 ? readJson<PrView>(view.stdout) : undefined;
}

/** The commit of `origin/main` after a fetch; undefined when either step fails. */
export function fetchMainSha(run: CommandRunner, cwd: string): string | undefined {
  if (run('git', ['fetch', 'origin', 'main'], { cwd }).status !== 0) return undefined;
  const r = run('git', ['rev-parse', 'origin/main'], { cwd });
  const sha = r.stdout.trim();
  return r.status === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
}

/**
 * Read-only: is the change of open PR `pr` at `headSha` already on main at `mainSha`?
 * `prior` is returned without any read when it answers for the same pair. undefined means
 * it could not be read; the PR then counts as holding work.
 */
export function checkOnMain(
  run: CommandRunner,
  opts: { cwd: string; pr: number; headSha: string; mainSha: string; prior?: OnMainCheck },
): OnMainCheck | undefined {
  const { cwd, pr, headSha, mainSha, prior } = opts;
  if (prior?.headSha === headSha && prior.mainSha === mainSha) return prior;
  const v = readPr(run, cwd, pr);
  if (!v || v.state !== 'OPEN' || v.headRefOid !== headSha) return undefined;
  const holdsWork: OnMainCheck = { headSha, mainSha };
  const files = (v.files ?? []).map((x) => x.path);
  if (files.length === 0 || files.length >= FILE_LIST_CAP) return holdsWork;
  const found = contentLandedBy(run, cwd, pr, files, headSha, mainSha);
  if (!found.ok) return found.unread ? undefined : holdsWork;
  return { ...holdsWork, by: { pr: found.supersededBy, mergeCommit: found.mergeCommit } };
}

/**
 * Close PR `pr` when it is superseded; otherwise change nothing. The audit record is
 * written BEFORE the close, so a failed audit write means no close.
 */
export function closeSupersededPr(
  run: CommandRunner,
  opts: { cwd: string; boardDir: string; pr: number; now: () => Date },
): SupersededResult {
  const { cwd, pr } = opts;
  const no = (reason: string): SupersededResult => ({ closed: false, reason });
  const holds = (reason: string): SupersededResult => ({ closed: false, reason, final: true });

  const v = readPr(run, cwd, pr);
  if (!v) return no('could not read the PR');
  if (v.state !== 'OPEN') return no(`PR is ${v.state}`);
  if (v.isCrossRepository !== false) return holds('fork PR');

  // (a) CLI-opened branch shape; a task branch also needs its task Done.
  if (!isCliBranchShape(v.headRefName)) return holds('branch was not opened by the CLI');
  const taskId = branchTaskId(v.headRefName);
  if (taskId && !taskIsDone(cwd, taskId)) {
    const reason = `task ${taskId} is not Done`;
    return notDoneOnMain(run, cwd, taskId) ? holds(reason) : no(reason);
  }

  const files = (v.files ?? []).map((x) => x.path);
  if (files.length === 0) return holds('empty file list');
  if (files.length >= FILE_LIST_CAP) return holds('file list may be truncated');

  // (b) a task branch's own id is carried by a different merged PR (pre-check only).
  if (taskId) {
    const listed = run(
      'gh',
      [
        'pr',
        'list',
        '--state',
        'merged',
        '--search',
        `${taskId} in:title`,
        '--limit',
        '20',
        '--json',
        'number,title,headRefName',
      ],
      { cwd },
    );
    const prs =
      listed.status === 0
        ? readJson<{ number: number; title?: string; headRefName?: string }[]>(listed.stdout)
        : undefined;
    const re = new RegExp(`\\b${taskId.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}(?![\\d.])`, 'i');
    const carried = prs?.some(
      (p) => p.number !== pr && (re.test(p.title ?? '') || re.test(p.headRefName ?? '')),
    );
    if (!prs) return no('could not list merged PRs');
    if (!carried) return holds('no landed PR carries the same id');
  }

  const content = contentLandedBy(run, cwd, pr, files, v.headRefOid);
  if (!content.ok) return content.unread ? no(content.reason) : holds(content.reason);
  const { supersededBy, mergeCommit, contentHashes } = content;

  const audit: SupersededAudit = {
    type: 'superseded-close',
    ts: opts.now().toISOString(),
    pr,
    supersededBy,
    mergeCommit,
    contentHashes,
  };
  const auditDir = path.join(opts.boardDir, 'audit');
  mkdirSync(auditDir, { recursive: true });
  appendFileSync(path.join(auditDir, 'superseded-close.jsonl'), `${JSON.stringify(audit)}\n`);

  const body =
    `Closing as superseded: every file in this PR is already byte-identical on main, ` +
    `landed through #${supersededBy} (merge commit ${mergeCommit}) (DEC-0266). No work is discarded.`;
  const commented = run('gh', ['pr', 'comment', String(pr), '--body', body], { cwd });
  if (commented.status !== 0) return no('could not post the comment');
  const closed = run('gh', ['pr', 'close', String(pr)], { cwd });
  if (closed.status !== 0) return no('gh pr close failed');
  return { closed: true, supersededBy, mergeCommit, audit };
}
