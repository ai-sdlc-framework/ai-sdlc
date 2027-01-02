/**
 * `cli-file` — planner filing tool (AISDLC-801).
 *
 * Validates a backlog task or decision record, then commits it on a fresh
 * branch `ai-sdlc/file-<id>` cut from `origin/main` (in `.worktrees/file-<id>`),
 * pushes it as a plain fast-forward and opens a ready (never draft) PR. When a
 * filing branch conflicts, `rebase` rebuilds it from current `origin/main` and
 * lease-pushes the SAME branch (DEC-0088), so the PR number stays and is re-armed
 * through the docs lane (`--source-kind docs`); no replacement PR is opened.
 *
 *   cli-file task --close <id> --reason <text> [--superseded-by <id>] [--pr]
 *   cli-file task <path>... --check   (validate only; nothing created or pushed, AISDLC-1579)
 *   cli-file task <path> [--pr] [--no-brief] [--fixes-pr <n>]
 *   cli-file task <path>... --pr [--no-brief]   (one branch and PR for the batch, AISDLC-1800)
 *   cli-file decision <DEC-NNNN> --task-id <ID> [--answer <option>] [--rationale <t>] [--pr]
 *   cli-file rebase <id> [--pr]
 *   cli-file adopt-pr <number> --id <ID> [--pr] [--no-brief] [--out <dir>]   (AISDLC-1486)
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { now as clockNow } from '../clock.js';
import {
  eventContentHash,
  eventFileName,
  readDecisionEvents,
  skippedFilesNote,
  resolveEventsDir,
} from '../decisions/event-log.js';
import { answerReplacementRefusal, supersedeRefusal } from '../decisions/answer-authority.js';
import { resolveCatalogRoot } from '../decisions/catalog-root.js';
import {
  foldDecisionEvents,
  isClosedLifecycle,
  isUnattributedFallbackAnswer,
} from '../decisions/projection.js';
import {
  CLOSE_BRANCH_PREFIX,
  FILE_BRANCH_PREFIX,
  filingBatchBranch,
  filingBatchSubject,
  filingCommitSubject,
  isBatchFilingBranch,
  UPDATE_BRANCH_PREFIX,
} from '../hierarchy/filing-branches.js';
import { isProtectedBranch } from '../hierarchy/lease-policy.js';
import {
  blockedOnlyLine,
  blockedOnlyPaths,
  noBriefReason,
  readBlockedPaths,
  writeAutoBrief,
  writeBatchBrief,
} from '../hierarchy/auto-brief.js';
import {
  DEFAULT_BOARD_DIR,
  TASK_ID_RE,
  readInflightManifest,
  readQueuedManifest,
} from '../dispatch/board.js';
import { awaitsRealOptions, type DecisionEvent } from '../decisions/decision-record.js';
import { knowledgeCitationWarning } from '../knowledge/filing-citation.js';
import { writeAdoptDraft } from './file-adopt.js';
import { formatWritten, realExec, type ExecResult } from './decisions-ledger.js';
import { filingOverlapWarnings, openTaskFacts } from '../dispatch/file-overlap.js';
import { buildCommitMessage, loadCommitSettings } from '../steps/commit-message.js';
import { WORK_ITEM_ID_SOURCE, WORK_ITEM_SLUG_SOURCE } from '../dispatch/work-item-id.js';

export const EVENT_LOG_REL = '.ai-sdlc/_decisions/events.jsonl';
export const EVENTS_DIR_REL = '.ai-sdlc/_decisions/events';

export { formatWritten, type ExecResult };

export interface FileDeps {
  exec(cmd: string, args: string[], cwd: string): ExecResult;
  /** Returns an error string, or null when clean. */
  drift(taskId: string, cwd: string): string | null;
  dor(taskFile: string, cwd: string): string | null;
  /**
   * Test seam only (AISDLC-1579): lets `publish` push without opening a PR. No production
   * dependency sets it, so a filing without `--pr` is refused before anything is written.
   */
  pushWithoutPr?: boolean;
}

/** AISDLC-1579: the one refusal for a filing without `--pr`; nothing has been written yet. */
export const FILE_NEEDS_PR =
  'a filing without --pr pushes a branch that never lands: pass --pr to file it, or --check to validate a task draft only';

function requirePr(deps: FileDeps, pr: boolean): void {
  if (!pr && deps.pushWithoutPr !== true) throw new FileRefusal(FILE_NEEDS_PR);
}

export class FileRefusal extends Error {}

/**
 * AISDLC-1148: refuse only on `severity == "error"` issues, like the CI gate.
 * The tool exits 1 on warnings and info too. An unparseable report refuses only
 * on a non-zero exit; an unparseable report with exit 0 does not refuse.
 */
export function driftRefusal(r: ExecResult): string | null {
  let report: unknown;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    return r.status === 0 ? null : `backlog-drift: ${(r.stdout + r.stderr).trim()}`;
  }
  if (!Array.isArray(report)) {
    return r.status === 0 ? null : `backlog-drift: ${(r.stdout + r.stderr).trim()}`;
  }
  const errors = report.filter(
    (i): i is Record<string, unknown> =>
      typeof i === 'object' && i !== null && (i as { severity?: unknown }).severity === 'error',
  );
  if (errors.length === 0) return null;
  return `backlog-drift: ${errors.length} error-severity issue(s): ${JSON.stringify(errors)}`;
}

const PKG_BIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin');

export const defaultDeps: FileDeps = {
  exec: realExec,
  drift(taskId, cwd) {
    const r = realExec('npx', ['backlog-drift', 'check', '--json', '--task', taskId], cwd);
    return driftRefusal(r);
  },
  dor(taskFile, cwd) {
    const r = realExec(
      process.execPath,
      [join(PKG_BIN, 'cli-dor-check.mjs'), '--task', taskFile],
      cwd,
    );
    return r.status === 0 ? null : `DoR: ${(r.stdout + r.stderr).trim()}`;
  },
};

/**
 * AISDLC-1994: the board the dispatch loop reads is the one of the main checkout, also when
 * `cli-file` runs in a linked worktree.
 */
function mainBoardDir(repo: string): string {
  return join(resolveCatalogRoot(repo), DEFAULT_BOARD_DIR);
}

/** AISDLC-1994: the one line that names the brief, or says why there is none. */
function reportBrief(written: string | undefined, why: () => string): void {
  console.error(written ? `[cli-file] brief: ${written}` : `[cli-file] no brief written: ${why()}`);
}

function git(deps: FileDeps, cwd: string, ...args: string[]): string {
  const r = deps.exec('git', args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

// -- Validation ---------------------------------------------------------------

export function assertAscii(path: string): void {
  assertWindowsName(path);
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(path)) {
    throw new FileRefusal(`non-ASCII characters in backlog filename: ${path}`);
  }
}

/**
 * AISDLC-1688: Windows cannot check out a path with `< > : " \\ | ? *` or a segment ending in a
 * space or a dot, so such a backlog filename breaks the Windows release build.
 */
function assertWindowsName(path: string): void {
  const chars = [...new Set(path.match(/[<>:"\\|?*]/g))];
  const fixed = path.replace(/[<>:"\\|?*]/g, '').replace(/[ .]+(?=\/|$)/g, '');
  if (fixed === path) return;
  const what = chars.length > 0 ? `remove ${chars.join(' ')}` : 'remove the trailing space or dot';
  throw new FileRefusal(
    `backlog filename Windows cannot check out: ${path} (${what}; rename it to ${fixed})`,
  );
}

export function taskIdOf(file: string): string {
  const m = basename(file).match(new RegExp(`^(${WORK_ITEM_ID_SOURCE})\\s`, 'i'));
  if (m) return m[1].toUpperCase();
  const fm = readFileSync(file, 'utf8').match(
    new RegExp(`^id:\\s*['"]?(${WORK_ITEM_ID_SOURCE})['"]?\\s*$`, 'im'),
  );
  if (fm) return fm[1].toUpperCase();
  throw new FileRefusal(`cannot derive a task id from ${file}`);
}

export interface ParsedLog {
  lines: string[];
  events: Array<Record<string, unknown>>;
}

/** Strict parse: every non-empty line must be a JSON object. */
export function parseLogStrict(text: string, label: string): ParsedLog {
  const lines: string[] = [];
  const events: Array<Record<string, unknown>> = [];
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    let obj: unknown;
    try {
      obj = JSON.parse(line);
    } catch {
      throw new FileRefusal(`${label}: line ${i + 1} is not valid JSON`);
    }
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new FileRefusal(`${label}: line ${i + 1} is not a JSON object`);
    }
    lines.push(line);
    events.push(obj as Record<string, unknown>);
  });
  return { lines, events };
}

/**
 * Event types a decision legitimately carries more than once (AISDLC-1469): the escalation chain
 * moves a decision operational -> design -> operator, one `routing-changed` per lapsed tier.
 * Their duplicate key adds the move, so only a double write of the same move collides.
 */
export const REPEATABLE_EVENT_TYPES: ReadonlySet<string> = new Set([
  'routing-changed',
  // AISDLC-1661 — a later evidence attach replaces the recommendation.
  'research-recommendation',
]);

/** Duplicate key: `decisionId|type`, plus `|fromTier>toTier` for a repeatable type. */
export function pairKey(e: Record<string, unknown>): string {
  const base = `${String(e.decisionId)}|${String(e.type)}`;
  // AISDLC-1576: an answer is identified by its option and answerer; see `pairCounts`.
  if (e.type === 'operator-answered') return `${base}|${String(e.chosenOptionId)}|${String(e.by)}`;
  if (!REPEATABLE_EVENT_TYPES.has(String(e.type))) return base;
  if (e.type === 'research-recommendation') return `${base}|${String(e.ts)}`;
  return `${base}|${String(e.fromTier)}>${String(e.toTier)}`;
}

/** Count of each duplicate key (see `pairKey`). */
export function pairCounts(events: Array<Record<string, unknown>>): Map<string, number> {
  const counts = new Map<string, number>();
  const lastAnswer = new Map<string, string>();
  for (const e of events) {
    if (typeof e.decisionId !== 'string') continue;
    const key = pairKey(e);
    if (e.type === 'operator-answered') {
      // AISDLC-1576: only the same option by the same answerer straight after itself is a
      // double write; a change of option or answerer, and a change back (a to b to a), is not.
      const repeat = lastAnswer.get(e.decisionId) === key;
      lastAnswer.set(e.decisionId, key);
      if (!repeat) continue;
      counts.set(key, (counts.get(key) ?? 1) + 1);
      continue;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Per-event file name of an event, for a warning; the bare key when no name can be built. */
function eventFileHint(e: Record<string, unknown>): string {
  try {
    return `${EVENTS_DIR_REL}/${eventFileName(e as unknown as DecisionEvent)}`;
  } catch {
    return `${String(e.decisionId)} ${String(e.type)}`;
  }
}

/**
 * Refuses a duplicate pair (see `pairKey`), except a pair already duplicated on origin/main
 * (`onMain` counts): that one is warned about, never grown (AISDLC-922). With `scope` set, only
 * a duplicate on that decision is fatal; a duplicate on another decision is a warning naming the
 * event file, so one decision's log never blocks filing another (AISDLC-1469).
 */
export function assertNoDuplicatePairs(
  events: Array<Record<string, unknown>>,
  label: string,
  onMain: Map<string, number> = new Map(),
  scope?: string,
): void {
  for (const [key, n] of pairCounts(events)) {
    if (n < 2) continue;
    const allowed = onMain.get(key) ?? 1;
    const parts = key.split('|');
    const pretty = (parts[1] === 'operator-answered' ? parts.slice(0, 2) : parts).join(' ');
    if (n <= allowed) {
      console.error(
        `warning: ${label}: duplicate (decisionId, type) pair ${pretty} already on origin/main`,
      );
      continue;
    }
    const id = key.slice(0, key.indexOf('|'));
    if (scope === undefined || id === scope) {
      throw new FileRefusal(`${label}: duplicate (decisionId, type) pair ${pretty}`);
    }
    const last = events.filter((e) => typeof e.decisionId === 'string' && pairKey(e) === key).pop();
    console.error(
      `warning: ${label}: duplicate (decisionId, type) pair ${pretty} in ${eventFileHint(last ?? {})}; ` +
        `not part of ${scope}, filing proceeds`,
    );
  }
}

// -- Branch + PR plumbing -------------------------------------------------------

interface Publish {
  repo: string;
  branch: string;
  worktreeDir: string;
  subject: string;
  prBody: string;
  pr: boolean;
  /**
   * In-place rebuild (DEC-0088): push this local branch over the EXISTING remote branch with
   * `--force-with-lease` pinned to `leaseSha`, keep the open PR, never open another.
   */
  inPlace?: { remoteBranch: string; leaseSha: string };
  /**
   * AISDLC-1388: append to an existing filing branch with an open PR: cut from
   * `origin/<branch>`, fast-forward push to it, never open another PR.
   */
  onto?: { branch: string; prUrl: string };
  /** Writes the content into the new worktree; returns repo-relative paths to stage. */
  materialise(worktree: string): string[];
}

function publish(
  deps: FileDeps,
  p: Publish,
): { branch: string; prUrl: string | null; armed?: boolean } {
  // An in-place rebuild pushes over a branch whose PR is already open, so it always lands.
  requirePr(deps, p.pr || p.inPlace !== undefined);
  git(deps, p.repo, 'fetch', 'origin', 'main');
  const wt = join(p.repo, '.worktrees', p.worktreeDir);
  const base = p.onto ? `origin/${p.onto.branch}` : 'origin/main';
  // AISDLC-1601: in-place and append rebuilds push HEAD to an existing remote branch, so the
  // worktree is detached: no local branch is created and none ever needs deleting.
  const detached = p.inPlace !== undefined || p.onto !== undefined;
  if (detached) git(deps, p.repo, 'worktree', 'add', '--detach', wt, base);
  else git(deps, p.repo, 'worktree', 'add', '-b', p.branch, wt, base);
  try {
    const paths = p.materialise(wt);
    git(deps, wt, 'add', '--', ...paths);
    git(deps, wt, 'commit', '-m', buildCommitMessage(loadCommitSettings(p.repo), p.subject));
    if (p.inPlace) {
      git(
        deps,
        wt,
        'push',
        `--force-with-lease=${p.inPlace.remoteBranch}:${p.inPlace.leaseSha}`,
        'origin',
        `HEAD:refs/heads/${p.inPlace.remoteBranch}`,
      );
    } else if (p.onto) {
      // Fast-forward onto the open filing branch; never a force push.
      git(deps, wt, 'push', 'origin', `HEAD:refs/heads/${p.onto.branch}`);
    } else {
      // Plain fast-forward push of a brand-new branch; never a force push.
      git(deps, wt, 'push', '-u', 'origin', `HEAD:refs/heads/${p.branch}`);
    }
  } catch (err) {
    // Remove what this call created so a retry starts clean (no branch deletion of pushed work).
    deps.exec('git', ['worktree', 'remove', '--force', wt], p.repo);
    if (!detached) deps.exec('git', ['branch', '-D', p.branch], p.repo);
    throw err;
  }
  if (p.inPlace) {
    // The detached worktree has served its purpose; the remote branch carries the work.
    deps.exec('git', ['worktree', 'remove', '--force', wt], p.repo);
    return { branch: p.inPlace.remoteBranch, prUrl: null };
  }
  if (p.onto) {
    deps.exec('git', ['worktree', 'remove', '--force', wt], p.repo);
    return { branch: p.onto.branch, prUrl: p.onto.prUrl };
  }
  let prUrl: string | null = null;
  if (p.pr) {
    const r = deps.exec('gh', buildPrCreateArgs(p), wt);
    if (r.status !== 0) throw new Error(`gh pr create failed: ${r.stderr.trim()}`);
    prUrl = r.stdout.trim().split('\n').pop() ?? null;
    removeLocalFilingBranch(deps, p, wt);
  }
  return { branch: p.branch, prUrl };
}

/**
 * After a successful push and PR, the remote branch is the record: remove the worktree and local
 * branch this call created so a later filing for the same id is not refused (AISDLC-1221). The
 * branch is kept, with one warning, when its sha differs from the pushed remote sha.
 */
function removeLocalFilingBranch(deps: FileDeps, p: Publish, wt: string): void {
  const local = deps.exec('git', ['rev-parse', 'HEAD'], wt).stdout.trim();
  const ls = deps.exec('git', ['ls-remote', 'origin', `refs/heads/${p.branch}`], p.repo);
  const remote = ls.stdout.trim().split(/\s+/)[0] ?? '';
  if (local === '' || local !== remote) {
    console.error(
      `warning: local branch ${p.branch} (${local || 'unknown'}) differs from the pushed remote ` +
        `(${remote || 'unknown'}); keeping it and ${wt}`,
    );
    return;
  }
  deps.exec('git', ['worktree', 'remove', '--force', wt], p.repo);
  deps.exec('git', ['branch', '-D', p.branch], p.repo);
}

/** Filing PRs are never drafts: the docs lane arms them straight away (AISDLC-878). */
export function buildPrCreateArgs(p: Pick<Publish, 'branch' | 'subject' | 'prBody'>): string[] {
  return [
    'pr',
    'create',
    '--base',
    'main',
    '--head',
    p.branch,
    '--title',
    p.subject,
    '--body',
    p.prBody,
  ];
}

function appendEvents(
  worktree: string,
  newLines: string[],
  label: string,
  onMain: Map<string, number> = new Map(),
  scope?: string,
): void {
  const p = join(worktree, EVENT_LOG_REL);
  mkdirSync(dirname(p), { recursive: true });
  let text = existsSync(p) ? readFileSync(p, 'utf8') : '';
  if (text !== '' && !text.endsWith('\n')) text += '\n';
  const combined = text + newLines.map((l) => l + '\n').join('');
  assertNoDuplicatePairs(parseLogStrict(combined, label).events, label, onMain, scope);
  writeFileSync(p, combined);
}

/** Events from the per-event store only, as strict-parsed lines. */
function readStoreEvents(repo: string): ParsedLog {
  const lines: string[] = [];
  const events: Array<Record<string, unknown>> = [];
  for (const e of readDecisionEvents({ workDir: repo }).events) {
    const line = JSON.stringify(e);
    lines.push(line);
    events.push(e as unknown as Record<string, unknown>);
  }
  return { lines, events };
}

/** Legacy events first, then store events not already present (same content hash). */
function mergeEvents(legacy: ParsedLog, store: ParsedLog): ParsedLog {
  const seen = new Set(legacy.lines.map(eventContentHash));
  const out: ParsedLog = { lines: [...legacy.lines], events: [...legacy.events] };
  store.lines.forEach((l, i) => {
    const h = eventContentHash(l);
    if (seen.has(h)) return;
    seen.add(h);
    out.lines.push(l);
    out.events.push(store.events[i]);
  });
  return out;
}

/** Writes one per-event file per line into the worktree; returns the staged paths. */
function writeEventFiles(worktree: string, lines: string[]): string[] {
  const dir = join(worktree, EVENTS_DIR_REL);
  mkdirSync(dir, { recursive: true });
  return lines.map((line) => {
    const rel = `${EVENTS_DIR_REL}/${eventFileName(JSON.parse(line) as DecisionEvent, line)}`;
    writeFileSync(join(worktree, rel), line + '\n');
    return rel;
  });
}

/**
 * AISDLC-950: after a successful push, remove the untracked source copy in the parent when it is
 * byte-identical to the committed copy, so Step 0.5 never tries to re-file it. Otherwise keep it
 * and print why. Returns true when removed.
 */
export function removeSourceCopy(
  deps: FileDeps,
  repo: string,
  abs: string,
  rel: string,
  branch: string,
): boolean {
  const keep = (why: string) => {
    console.error(`[cli-file] kept ${rel}: ${why}`);
    return false;
  };
  if (!existsSync(abs)) return false;
  if (deps.exec('git', ['ls-files', '--error-unmatch', '--', rel], repo).status === 0) {
    return keep('it is tracked');
  }
  const committed = deps.exec('git', ['show', `${branch}:${rel}`], repo);
  if (committed.status !== 0) return keep(`cannot read it from ${branch}`);
  if (committed.stdout !== readFileSync(abs, 'utf8')) {
    return keep(`it differs from the copy on ${branch}`);
  }
  unlinkSync(abs);
  console.error(`[cli-file] removed ${rel} (identical to the copy on ${branch})`);
  return true;
}

// -- Subcommands ----------------------------------------------------------------

export interface ValidatedTask {
  abs: string;
  rel: string;
  id: string;
}

/**
 * Finds the path on `origin/main` (`backlog/tasks` or `backlog/completed`) whose filename or id
 * matches, case-insensitively; null when the id is free (AISDLC-860).
 */
function findOnMain(
  deps: FileDeps,
  repo: string,
  rel: string,
  id: string,
  extraIds: string[],
): string | null {
  git(deps, repo, 'fetch', 'origin', 'main');
  const listing = git(
    deps,
    repo,
    'ls-tree',
    '-r',
    '--name-only',
    'origin/main',
    'backlog/tasks',
    'backlog/completed',
  );
  const wantName = basename(rel).toLowerCase();
  const wantIds = new Set([id, ...extraIds].map((i) => i.toLowerCase()));
  for (const line of listing.split('\n')) {
    const path = line.trim();
    if (!path) continue;
    const name = basename(path).toLowerCase();
    const m = name.match(new RegExp(`^(${WORK_ITEM_SLUG_SOURCE})\\s`));
    if (name === wantName || (m !== null && wantIds.has(m[1]))) return path;
  }
  return null;
}

/**
 * Refuses a task whose id (any case) or filename (any case) already exists in
 * `backlog/tasks` or `backlog/completed` on `origin/main` (AISDLC-860).
 */
export function assertIdFreeOnMain(
  deps: FileDeps,
  repo: string,
  rel: string,
  id: string,
  extraIds: string[] = [],
): void {
  const path = findOnMain(deps, repo, rel, id, extraIds);
  if (path !== null) {
    throw new FileRefusal(
      `${rel}: task id ${id} already exists on origin/main as ${path} (case-insensitive match)`,
    );
  }
}

/**
 * AISDLC-1160: runs backlog-drift against the task file being filed. A source already at its
 * place in the parent checkout is checked there; any other source (a scratchpad) is copied into
 * a throwaway worktree of origin/main under `.worktrees/` (so node_modules still resolves) and
 * checked there, since the parent does not contain it and drift would pass with no report.
 */
function driftWithSource(
  deps: FileDeps,
  repo: string,
  id: string,
  abs: string,
  rel: string,
): string | null {
  if (abs === join(repo, rel)) return deps.drift(id, repo);
  const wt = join(repo, '.worktrees', `drift-${id.toLowerCase()}`);
  deps.exec('git', ['worktree', 'remove', '--force', wt], repo);
  const add = deps.exec('git', ['worktree', 'add', '--detach', wt, 'origin/main'], repo);
  if (add.status !== 0) {
    throw new Error(`git worktree add (drift check) failed: ${add.stderr.trim()}`);
  }
  try {
    const dest = join(wt, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(abs, dest);
    return deps.drift(id, wt);
  } finally {
    deps.exec('git', ['worktree', 'remove', '--force', wt], repo);
  }
}

/** Runs every filing check (ASCII, path, duplicate id on main, drift, DoR); creates nothing. */
export function validateTaskFile(
  repo: string,
  taskPath: string,
  deps: FileDeps = defaultDeps,
  update = false,
): ValidatedTask {
  const abs = isAbsolute(taskPath) ? taskPath : resolve(repo, taskPath);
  const relFromRepo = relative(repo, abs);
  // A source anywhere on disk (e.g. a scratchpad, AISDLC-931) is filed under
  // backlog/tasks/<basename>; the parent tree is never touched.
  const inTasksDir =
    !relFromRepo.startsWith('..') &&
    !isAbsolute(relFromRepo) &&
    relFromRepo.startsWith('backlog/tasks/');
  let rel = inTasksDir ? relFromRepo : `backlog/tasks/${basename(abs)}`;
  assertAscii(rel);
  if (!rel.toLowerCase().endsWith('.md')) {
    throw new FileRefusal(`task source must be a .md file: ${basename(abs)}`);
  }
  if (!existsSync(abs)) throw new FileRefusal(`task file not found: ${abs}`);
  const id = taskIdOf(abs);
  const fm = readFileSync(abs, 'utf8').match(
    new RegExp(`^id:\\s*['"]?(${WORK_ITEM_ID_SOURCE})['"]?\\s*$`, 'im'),
  );
  if (update) {
    // AISDLC-921: --update edits a task already on main, in place, through the same checks.
    const existing = findOnMain(deps, repo, rel, id, fm ? [fm[1]] : []);
    if (existing === null) {
      throw new FileRefusal(
        `${rel}: --update needs task id ${id} to exist on origin/main; none found (file it without --update)`,
      );
    }
    if (!existing.startsWith('backlog/tasks/')) {
      throw new FileRefusal(`${rel}: task id ${id} is completed on origin/main as ${existing}`);
    }
    rel = existing;
    assertAscii(rel);
  } else {
    assertIdFreeOnMain(deps, repo, rel, id, fm ? [fm[1]] : []);
  }
  const drift = driftWithSource(deps, repo, id, abs, rel);
  if (drift) throw new FileRefusal(drift);
  const dor = deps.dor(abs, repo);
  if (dor) throw new FileRefusal(dor);
  return { abs, rel, id };
}

function resolveSource(repo: string, taskPath: string): string {
  return isAbsolute(taskPath) ? taskPath : resolve(repo, taskPath);
}

/** AISDLC-1596: warnings (never a refusal) for a task whose files overlap an open task it is not ordered against. */
export function overlapWarnings(repo: string, abs: string): string[] {
  try {
    return filingOverlapWarnings(readFileSync(abs, 'utf8'), openTaskFacts(repo));
  } catch {
    return [];
  }
}

/** AISDLC-1045: true when the task is absent from origin/main but `origin/ai-sdlc/file-<id>` exists. */
function onlyOnFilingBranch(deps: FileDeps, repo: string, taskPath: string): boolean {
  const abs = resolveSource(repo, taskPath);
  if (!existsSync(abs)) return false;
  const id = taskIdOf(abs);
  const fm = readFileSync(abs, 'utf8').match(
    new RegExp(`^id:\\s*['"]?(${WORK_ITEM_ID_SOURCE})['"]?\\s*$`, 'im'),
  );
  const rel = `backlog/tasks/${basename(abs)}`;
  if (findOnMain(deps, repo, rel, id, fm ? [fm[1]] : []) !== null) return false;
  const ref = `refs/remotes/origin/ai-sdlc/file-${id.toLowerCase()}`;
  if (deps.exec('git', ['rev-parse', '--verify', '--quiet', ref], repo).status === 0) return true;
  return batchFilingBranch(deps, repo, id.toLowerCase()) !== undefined;
}

/**
 * AISDLC-1800: the batch filing branch on origin that adds the task file of `slug`. The branch
 * name carries only the first id, so each batch branch is read.
 */
function batchFilingBranch(deps: FileDeps, repo: string, slug: string): string | undefined {
  const ls = deps.exec(
    'git',
    ['ls-remote', '--heads', 'origin', `refs/heads/${FILE_BRANCH_PREFIX}*-batch-*`],
    repo,
  );
  if (ls.status !== 0) throw new Error(`git ls-remote failed: ${ls.stderr.trim()}`);
  const branches = ls.stdout
    .split('\n')
    .map((l) => (l.trim().split(/\s+/)[1] ?? '').replace(/^refs\/heads\//, ''))
    .filter(isBatchFilingBranch);
  for (const branch of branches) {
    git(deps, repo, 'fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
    const added = git(
      deps,
      repo,
      '-c',
      'core.quotepath=false',
      'diff',
      '--name-only',
      '--diff-filter=A',
      `origin/main...origin/${branch}`,
    );
    const has = added
      .split('\n')
      .some(
        (p) => p.startsWith('backlog/tasks/') && basename(p).toLowerCase().startsWith(`${slug} `),
      );
    if (has) return branch;
  }
  return undefined;
}

/** AISDLC-1054: the head branch of the PR a task fixes, from GitHub; refuses when it cannot be read. */
function fixesOf(
  deps: FileDeps,
  repo: string,
  fixesPr: number | undefined,
): { fixesPr: number; prHeadRef: string } | undefined {
  if (fixesPr === undefined) return undefined;
  const r = deps.exec(
    'gh',
    ['pr', 'view', String(fixesPr), '--json', 'headRefName,isCrossRepository'],
    repo,
  );
  let ref: string;
  let cross = false;
  try {
    const j =
      r.status === 0
        ? (JSON.parse(r.stdout) as { headRefName?: string; isCrossRepository?: boolean })
        : {};
    ref = String(j.headRefName ?? '');
    cross = j.isCrossRepository === true;
  } catch {
    ref = '';
  }
  if (!ref || ref === 'undefined') {
    throw new FileRefusal(
      `--fixes-pr ${fixesPr}: could not read the head branch of PR #${fixesPr}`,
    );
  }
  if (cross) {
    throw new FileRefusal(
      `--fixes-pr ${fixesPr}: PR #${fixesPr} head is in another repository (a fork); refused`,
    );
  }
  if (isProtectedBranch(ref, [])) {
    throw new FileRefusal(`--fixes-pr ${fixesPr}: head branch '${ref}' is protected; refused`);
  }
  return { fixesPr, prHeadRef: ref };
}

/**
 * AISDLC-1477: the `--update` branch for a task. `ai-sdlc/update-<id>` when origin lacks it, else
 * the lowest free `ai-sdlc/update-<id>-<n>` (n >= 2): an earlier update PR that merged leaves its
 * branch on origin off main's history, so a fast-forward push to it is rejected.
 */
function freeUpdateBranch(deps: FileDeps, repo: string, slug: string): string {
  const base = `${UPDATE_BRANCH_PREFIX}${slug}`;
  const ls = deps.exec(
    'git',
    ['ls-remote', '--heads', 'origin', `refs/heads/${base}`, `refs/heads/${base}-*`],
    repo,
  );
  if (ls.status !== 0) throw new Error(`git ls-remote failed: ${ls.stderr.trim()}`);
  const taken = new Set(
    ls.stdout
      .split('\n')
      .map((l) => l.trim().split(/\s+/)[1] ?? '')
      .filter((r) => r.startsWith('refs/heads/'))
      .map((r) => r.slice('refs/heads/'.length)),
  );
  // AISDLC-1601: a leftover LOCAL branch (sessions never delete branches) also blocks `worktree add -b`.
  const local = deps.exec(
    'git',
    ['for-each-ref', '--format=%(refname:short)', `refs/heads/${base}`, `refs/heads/${base}-*`],
    repo,
  );
  if (local.status === 0) {
    for (const l of local.stdout.split('\n')) if (l.trim()) taken.add(l.trim());
  }
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export function fileTask(
  repo: string,
  taskPath: string,
  opts: {
    pr: boolean;
    brief?: boolean;
    update?: boolean;
    validated?: ValidatedTask;
    /** AISDLC-1054: the PR this task fixes; its head branch goes into the brief entry. */
    fixesPr?: number;
  },
  deps: FileDeps = defaultDeps,
) {
  const update = opts.update === true;
  if (update && !opts.validated && onlyOnFilingBranch(deps, repo, taskPath)) {
    // AISDLC-1045: the task is not on main but sits on its open filing branch; correct it there.
    return fileRebase(
      repo,
      taskIdOf(resolveSource(repo, taskPath)),
      { pr: opts.pr, source: taskPath },
      deps,
    );
  }
  const { abs, rel, id } = opts.validated ?? validateTaskFile(repo, taskPath, deps, update);
  const filedText = readFileSync(abs, 'utf8');
  const slug = id.toLowerCase();
  const verb = update ? 'update' : 'file';
  const overlap = overlapWarnings(repo, abs);
  const overlapNote =
    overlap.length > 0
      ? `\n\nFile-overlap warning (AISDLC-1596):\n${overlap.map((w) => `- ${w}`).join('\n')}`
      : '';
  const res = publish(deps, {
    repo,
    branch: update ? freeUpdateBranch(deps, repo, slug) : `${FILE_BRANCH_PREFIX}${slug}`,
    worktreeDir: `${verb}-${slug}`,
    subject: filingCommitSubject(verb, id),
    prBody: `${update ? 'Updates' : 'Files'} backlog task ${id}.\n\nValidated before commit: ASCII filename, duplicate id on origin/main, backlog-drift, DoR.${overlapNote}\n\nGenerated by cli-file (AISDLC-801).`,
    pr: opts.pr,
    materialise: (wt) => [stageTask(deps, repo, wt, { abs, rel, id })],
  });
  // AISDLC-930: a one-task brief on the local board (gitignored), so dispatch ingests the task
  // without a hand-written brief. Only for a PR filing; `--no-brief` opts out.
  if (opts.pr && opts.brief !== false) {
    // AISDLC-1482: a task whose every referenced path is blocked gets no brief and one line.
    const blocked = blockedOnlyPaths(readFileSync(abs, 'utf8'), readBlockedPaths(repo));
    // That line is the "no brief, and why" output of this branch.
    if (blocked) console.error(blockedOnlyLine(id, blocked));
    else {
      const boardDir = mainBoardDir(repo);
      reportBrief(writeAutoBrief(repo, abs, boardDir, fixesOf(deps, repo, opts.fixesPr)), () =>
        noBriefReason(repo, [abs], `tasks-${slug}`, boardDir),
      );
    }
  } else if (opts.pr) {
    reportBrief(undefined, () => '--no-brief');
  }
  afterFiled(deps, repo, { abs, rel, id }, res.branch, filedText);
  return res;
}

/** Copy a validated task source into the filing worktree and format it; returns the staged path. */
function stageTask(deps: FileDeps, repo: string, wt: string, { abs, rel }: ValidatedTask): string {
  const dest = join(wt, rel);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(abs, dest);
  formatWritten(deps, repo, wt, [rel]);
  // Keep the parent's untracked copy identical to the committed one so the cleanup after the
  // push removes it; a tracked parent file is never touched.
  const formatted = readFileSync(dest, 'utf8');
  if (
    abs === join(repo, rel) &&
    formatted !== readFileSync(abs, 'utf8') &&
    deps.exec('git', ['ls-files', '--error-unmatch', '--', rel], repo).status !== 0
  ) {
    writeFileSync(abs, formatted);
  }
  return rel;
}

/** Per-task steps after the filing branch is pushed. */
function afterFiled(
  deps: FileDeps,
  repo: string,
  { abs, rel }: ValidatedTask,
  branch: string,
  filedText: string,
): void {
  // Only a source inside the parent's own backlog/tasks is a leftover (AISDLC-931 sources are elsewhere).
  if (abs === join(repo, rel)) removeSourceCopy(deps, repo, abs, rel, `origin/${branch}`);
  // AISDLC-1495: one warning line when the task cites no knowledge entry; never refuses.
  const uncited = knowledgeCitationWarning(repo, rel, filedText);
  if (uncited) console.error(uncited);
}

/**
 * AISDLC-1800: file several new tasks as one commit on one branch and one PR. Every file is
 * checked first; when any fails, nothing is filed and the refusal lists each failure.
 */
export function fileTasks(
  repo: string,
  taskPaths: readonly string[],
  opts: { pr: boolean; brief?: boolean },
  deps: FileDeps = defaultDeps,
) {
  requirePr(deps, opts.pr);
  const tasks: ValidatedTask[] = [];
  const failed: string[] = [];
  const seen = new Set<string>();
  for (const path of taskPaths) {
    try {
      const v = validateTaskFile(repo, path, deps);
      const keys = [v.id.toLowerCase(), v.rel.toLowerCase()];
      if (keys.some((k) => seen.has(k))) {
        throw new FileRefusal(`task id ${v.id} or its filename is already in this batch`);
      }
      keys.forEach((k) => seen.add(k));
      tasks.push(v);
    } catch (err) {
      failed.push(`${path}: ${(err as Error).message}`);
    }
  }
  if (failed.length > 0) {
    throw new FileRefusal(
      `nothing filed; ${failed.length} of ${taskPaths.length} failed:\n${failed.join('\n')}`,
    );
  }
  const ids = tasks.map((t) => t.id);
  const texts = tasks.map((t) => readFileSync(t.abs, 'utf8'));
  const overlap = tasks.flatMap((t) => overlapWarnings(repo, t.abs));
  const overlapNote =
    overlap.length > 0
      ? `\n\nFile-overlap warning (AISDLC-1596):\n${overlap.map((w) => `- ${w}`).join('\n')}`
      : '';
  const branch = filingBatchBranch(ids[0], ids.length);
  const slug = branch.slice(FILE_BRANCH_PREFIX.length);
  const res = publish(deps, {
    repo,
    branch,
    worktreeDir: `file-${slug}`,
    subject: filingBatchSubject(ids),
    prBody: `Files ${ids.length} backlog tasks:\n\n${ids.map((i) => `- ${i}`).join('\n')}\n\nEach validated before commit: ASCII filename, duplicate id on origin/main, backlog-drift, DoR.${overlapNote}\n\nGenerated by cli-file (AISDLC-1800).`,
    pr: opts.pr,
    materialise: (wt) => tasks.map((t) => stageTask(deps, repo, wt, t)),
  });
  if (opts.pr && opts.brief !== false) {
    const blockedPaths = readBlockedPaths(repo);
    tasks.forEach((t, i) => {
      const blocked = blockedOnlyPaths(texts[i], blockedPaths);
      if (blocked) console.error(blockedOnlyLine(t.id, blocked));
    });
    // Before the cleanup below, which may remove a source the brief is read from.
    const files = tasks.map((t) => t.abs);
    const boardDir = mainBoardDir(repo);
    reportBrief(writeBatchBrief(repo, files, `tasks-${slug}`, boardDir), () =>
      noBriefReason(repo, files, `tasks-${slug}`, boardDir),
    );
  } else if (opts.pr) {
    reportBrief(undefined, () => '--no-brief');
  }
  tasks.forEach((t, i) => afterFiled(deps, repo, t, res.branch, texts[i]));
  return res;
}

/** `status:` line of the frontmatter set to Done (added when absent). */
function withStatusDone(content: string): string {
  if (/^status:.*$/m.test(content)) return content.replace(/^status:.*$/m, 'status: Done');
  return content.replace(/^---\r?\n/, '---\nstatus: Done\n');
}

/**
 * AISDLC-1241: `task --close` moves a superseded or withdrawn task from backlog/tasks to
 * backlog/completed through a filing PR (status Done, a `## Closed` section), since such a task
 * never gets a PR of its own. Refuses an empty reason, an unknown or already completed id, an open
 * PR for the id, a live inflight claim and a queued manifest.
 */
export function closeTask(
  repo: string,
  rawId: string,
  opts: { reason: string; supersededBy?: string; pr: boolean },
  deps: FileDeps = defaultDeps,
) {
  const id = rawId.trim().toUpperCase();
  if (!TASK_ID_RE.test(id)) throw new FileRefusal(`--close: '${rawId}' is not a task id`);
  const reason = (opts.reason ?? '').trim();
  if (reason === '') throw new FileRefusal(`--close ${id}: --reason must not be empty`);
  const by = opts.supersededBy?.trim().toUpperCase();
  if (by !== undefined && !TASK_ID_RE.test(by)) {
    throw new FileRefusal(`--superseded-by: '${opts.supersededBy}' is not a task id`);
  }
  const existing = findOnMain(deps, repo, `backlog/tasks/${id}`, id, []);
  if (existing === null) {
    throw new FileRefusal(`--close ${id}: task not found on origin/main`);
  }
  if (!existing.startsWith('backlog/tasks/')) {
    throw new FileRefusal(`--close ${id}: task is already completed on origin/main as ${existing}`);
  }
  assertAscii(existing);
  const boardDir = join(repo, DEFAULT_BOARD_DIR);
  if (readInflightManifest(boardDir, id) !== undefined) {
    throw new FileRefusal(`--close ${id}: task has a live inflight claim on the dispatch board`);
  }
  if (readQueuedManifest(boardDir, id) !== undefined) {
    throw new FileRefusal(`--close ${id}: task has a queued manifest on the dispatch board`);
  }
  const list = deps.exec(
    'gh',
    ['pr', 'list', '--state', 'open', '--json', 'number,headRefName', '--limit', '200'],
    repo,
  );
  if (list.status !== 0) throw new Error(`gh pr list failed: ${list.stderr.trim()}`);
  const slug = id.toLowerCase();
  const own = new RegExp(`^ai-sdlc/(?:(?:file|update|close)-)?${slug.replace('.', '\\.')}(?:-|$)`);
  const open = (JSON.parse(list.stdout || '[]') as Array<{ number: number; headRefName?: string }>)
    .filter((p) => own.test(p.headRefName ?? ''))
    .map((p) => `#${p.number}`);
  if (open.length > 0) {
    throw new FileRefusal(`--close ${id}: task has an open PR (${open.join(', ')})`);
  }
  const dest = `backlog/completed/${basename(existing)}`;
  const date = clockNow().toISOString().slice(0, 10);
  const res = publish(deps, {
    repo,
    branch: `${CLOSE_BRANCH_PREFIX}${slug}`,
    worktreeDir: `close-${slug}`,
    subject: filingCommitSubject('close', id),
    prBody: `Closes backlog task ${id} without a task PR: moves it to backlog/completed.\n\nReason: ${reason}${by ? `\nSuperseded by: ${by}` : ''}\n\nValidated before commit: ASCII filename, no open PR, inflight claim or queued manifest, backlog-drift.\n\nGenerated by cli-file (AISDLC-1241).`,
    pr: opts.pr,
    materialise(wt) {
      const text = withStatusDone(readFileSync(join(wt, existing), 'utf8')).replace(/\s*$/, '\n');
      const closed = `\n## Closed\n\n- Reason: ${reason}\n${by ? `- Superseded by: ${by}\n` : ''}- Date: ${date}\n`;
      mkdirSync(join(wt, 'backlog/completed'), { recursive: true });
      writeFileSync(join(wt, dest), text + closed);
      unlinkSync(join(wt, existing));
      formatWritten(deps, repo, wt, [dest]);
      const drift = deps.drift(id, wt);
      if (drift) throw new FileRefusal(drift);
      return [existing, dest];
    },
  });
  if (!opts.pr || res.prUrl === null) return res;
  const num = /\/pull\/(\d+)/.exec(res.prUrl)?.[1];
  if (num === undefined) return res;
  return { ...res, armed: armDocsPr(deps, repo, Number(num)) };
}

/**
 * AISDLC-1821: a task run on an older branch (`fixesPr`) can land with its file in both
 * backlog/tasks and backlog/completed. For each id, removes the backlog/tasks copy through a
 * filing PR; the completed copy, whose frontmatter must name the same id, is left as it is.
 * The filing branch on origin is the record that the removal was filed, so it is filed once.
 * Returns one line per pull request opened.
 */
export function removeLeftoverTasks(
  repo: string,
  ids: readonly string[],
  deps: FileDeps = defaultDeps,
): string[] {
  if (ids.length === 0) return [];
  git(deps, repo, 'fetch', 'origin', 'main');
  const files = git(
    deps,
    repo,
    'ls-tree',
    '--name-only',
    'origin/main',
    'backlog/tasks/',
    'backlog/completed/',
  ).split('\n');
  const opened: string[] = [];
  for (const id of ids) {
    if (!TASK_ID_RE.test(id)) continue;
    const of = (dir: string) => {
      const prefix = `backlog/${dir}/${id} - `.toLowerCase();
      return files.filter((f) => f.toLowerCase().startsWith(prefix));
    };
    const leftover = of('tasks');
    if (leftover.length === 0) continue;
    const completed = of('completed').some((f) => {
      const text = git(deps, repo, 'show', `origin/main:${f}`);
      const own = /^id:[ \t]*['"]?([^'"\s]+)/m.exec(text)?.[1];
      return own?.toUpperCase() === id.toUpperCase();
    });
    if (!completed) continue;
    const slug = id.toLowerCase();
    const p = {
      branch: `${CLOSE_BRANCH_PREFIX}${slug}-leftover`,
      subject: filingCommitSubject('close', id),
      prBody: `Removes the second file of backlog task ${id} from backlog/tasks. The task landed through a \`fixesPr\` run; its copy in backlog/completed stays as it is.\n\nGenerated by cli-file (AISDLC-1821).`,
    };
    let prUrl: string | null;
    if (git(deps, repo, 'ls-remote', '--heads', 'origin', `refs/heads/${p.branch}`).trim() !== '') {
      // Filed before. Only a push whose `gh pr create` failed still needs its pull request.
      const list = deps.exec(
        'gh',
        ['pr', 'list', '--state', 'all', '--head', p.branch, '--json', 'number'],
        repo,
      );
      if (list.status !== 0 || list.stdout.trim() !== '[]') continue;
      const r = deps.exec('gh', buildPrCreateArgs(p), repo);
      if (r.status !== 0) throw new Error(`gh pr create failed: ${r.stderr.trim()}`);
      prUrl = r.stdout.trim().split('\n').pop() ?? null;
    } else {
      prUrl = publish(deps, {
        ...p,
        repo,
        worktreeDir: `close-${slug}-leftover`,
        pr: true,
        materialise(wt) {
          for (const f of leftover) unlinkSync(join(wt, f));
          return leftover;
        },
      }).prUrl;
    }
    if (prUrl === null) continue;
    const num = /\/pull\/(\d+)/.exec(prUrl)?.[1];
    if (num !== undefined) armDocsPr(deps, repo, Number(num));
    opened.push(`${id}: filed the removal of its second task file (${prUrl})`);
  }
  return opened;
}

/** Events an open add filing branch carries beyond origin/main (AISDLC-1388). */
interface OpenFiling {
  branch: string;
  prUrl: string;
  events: Array<Record<string, unknown>>;
  /** Raw content of each branch-only event file or legacy log line, for content hashes. */
  raw: string[];
}

/**
 * AISDLC-1388: the open `ai-sdlc/file-<dec>-add-<hhmm>` PR whose branch carries the
 * decision-opened event of `decisionId`, or null. A failing `gh pr list` refuses with the
 * not-found message plus the gh error.
 */
function openAddFiling(
  deps: FileDeps,
  repo: string,
  decisionId: string,
  notFound: string,
  mainFiles: Set<string>,
  mainLog: Set<string>,
): OpenFiling | null {
  const list = deps.exec(
    'gh',
    ['pr', 'list', '--state', 'open', '--json', 'number,url,headRefName', '--limit', '200'],
    repo,
  );
  if (list.status !== 0) {
    throw new FileRefusal(
      `${notFound} (open filing PRs not checked: gh pr list failed: ${list.stderr.trim()})`,
    );
  }
  const head = new RegExp(`^ai-sdlc/file-${decisionId.toLowerCase()}-add-\\d{4}$`);
  let prs: Array<{ url?: string; headRefName?: string }>;
  try {
    prs = JSON.parse(list.stdout || '[]') as Array<{ url?: string; headRefName?: string }>;
  } catch {
    return null;
  }
  for (const pr of prs) {
    const branch = pr.headRefName ?? '';
    if (!head.test(branch) || typeof pr.url !== 'string') continue;
    const ref = `origin/${branch}`;
    const fetched = deps.exec(
      'git',
      ['fetch', 'origin', `refs/heads/${branch}:refs/remotes/${ref}`],
      repo,
    );
    if (fetched.status !== 0) continue;
    const events: Array<Record<string, unknown>> = [];
    const raw: string[] = [];
    const tree = deps.exec('git', ['ls-tree', '--name-only', ref, `${EVENTS_DIR_REL}/`], repo);
    for (const f of tree.status === 0 ? tree.stdout.split('\n').filter(Boolean) : []) {
      if (mainFiles.has(f)) continue;
      const shown = deps.exec('git', ['show', `${ref}:${f}`], repo);
      if (shown.status !== 0) continue;
      raw.push(shown.stdout);
      events.push(...parseLogStrict(shown.stdout, `${ref} ${f}`).events);
    }
    const log = deps.exec('git', ['show', `${ref}:${EVENT_LOG_REL}`], repo);
    if (log.status === 0) {
      const parsed = parseLogStrict(log.stdout, `${ref} log`);
      parsed.lines.forEach((l, i) => {
        if (mainLog.has(l)) return;
        raw.push(l);
        events.push(parsed.events[i]);
      });
    }
    if (events.some((e) => e.decisionId === decisionId && e.type === 'decision-opened')) {
      return { branch, prUrl: pr.url, events, raw };
    }
  }
  return null;
}

/**
 * AISDLC-1500: a decision's evidence ledger when the checkout lacks it: origin/main (the add
 * PR merged), else the open add filing branch (AISDLC-1388). Read-only. `searched` names each
 * remote place that did not yield it; a place that could not be checked says why.
 */
export function findRemoteLedger(
  repo: string,
  decisionId: string,
  rel: string,
  deps: FileDeps = defaultDeps,
): { found: { text: string; source: string } | null; searched: string[] } {
  if (deps.exec('git', ['remote', 'get-url', 'origin'], repo).status !== 0) {
    return {
      found: null,
      searched: ['origin/main and the open add filing branch (not checked: no origin remote)'],
    };
  }
  const show = (ref: string) => {
    const r = deps.exec('git', ['show', `${ref}:${rel}`], repo);
    return r.status === 0 ? { text: r.stdout, source: `${ref}:${rel}` } : null;
  };
  const fetched = deps.exec('git', ['fetch', 'origin', 'main'], repo);
  const onMain = show('origin/main');
  if (onMain) return { found: onMain, searched: [] };
  const stale = fetched.status === 0 ? '' : ` (fetch failed: ${fetched.stderr.trim()})`;
  const searched = [`origin/main:${rel}${stale}`];
  const label = `open add filing branch of ${decisionId}`;
  try {
    const tree = deps.exec(
      'git',
      ['ls-tree', '--name-only', 'origin/main', `${EVENTS_DIR_REL}/`],
      repo,
    );
    const log = deps.exec('git', ['show', `origin/main:${EVENT_LOG_REL}`], repo);
    const filing = openAddFiling(
      deps,
      repo,
      decisionId,
      label,
      new Set(tree.status === 0 ? tree.stdout.split('\n').filter(Boolean) : []),
      new Set(log.status === 0 ? parseLogStrict(log.stdout, 'origin/main log').lines : []),
    );
    if (!filing) return { found: null, searched: [...searched, `${label} (no open add PR found)`] };
    const onBranch = show(`origin/${filing.branch}`);
    if (onBranch) return { found: onBranch, searched: [] };
    searched.push(`origin/${filing.branch}:${rel}`);
  } catch (e) {
    const reason = (e as Error).message;
    searched.push(reason.startsWith(label) ? reason : `${label} (not checked: ${reason})`);
  }
  return { found: null, searched };
}

/** AISDLC-1661: true when origin/main holds each file with the same JSON (formatting aside). */
function mainHoldsFiles(
  deps: FileDeps,
  repo: string,
  files: Array<{ rel: string; content: string }>,
): boolean {
  const canonical = (text: string): string => {
    try {
      return JSON.stringify(JSON.parse(text));
    } catch {
      return text;
    }
  };
  return files.every(({ rel, content }) => {
    const shown = deps.exec('git', ['show', `origin/main:${rel}`], repo);
    return shown.status === 0 && canonical(shown.stdout) === canonical(content);
  });
}

/** AISDLC-1499: true when every event line is on a freshly fetched origin/main. */
function mainCarries(deps: FileDeps, repo: string, lines: string[]): boolean {
  git(deps, repo, 'fetch', 'origin', 'main');
  const log = deps.exec('git', ['show', `origin/main:${EVENT_LOG_REL}`], repo);
  const logged = new Set(
    (log.status === 0 ? parseLogStrict(log.stdout, 'origin/main log').lines : []).map(
      eventContentHash,
    ),
  );
  return lines.every((line) => {
    if (logged.has(eventContentHash(line))) return true;
    const rel = `${EVENTS_DIR_REL}/${eventFileName(JSON.parse(line) as DecisionEvent, line)}`;
    return deps.exec('git', ['cat-file', '-e', `origin/main:${rel}`], repo).status === 0;
  });
}

/**
 * AISDLC-1499: the add PR can merge between `openAddFiling` and the push onto its branch, and the
 * push then recreates the deleted branch with nothing to land it. Reads the PR state again after
 * the push. True when the open PR, or origin/main, carries the pushed lines. False when the PR
 * merged without them: the stranded branch is deleted (leased on the pushed sha) and the caller
 * files them again from origin/main. Throws when neither can be established.
 */
function appendLanded(
  deps: FileDeps,
  repo: string,
  filing: OpenFiling,
  lines: string[],
  files: Array<{ rel: string; content: string }>,
): boolean {
  const view = deps.exec('gh', ['pr', 'view', filing.prUrl, '--json', 'state'], repo);
  let state: unknown;
  try {
    state = view.status === 0 ? (JSON.parse(view.stdout) as { state?: unknown }).state : undefined;
  } catch {
    state = undefined;
  }
  if (state === 'OPEN') return true;
  if (state !== 'MERGED') {
    const found =
      typeof state === 'string'
        ? `the add PR is ${state}`
        : `its state could not be read: ${(view.stderr || view.stdout).trim()}`;
    throw new Error(
      `pushed to ${filing.branch}, but ${filing.prUrl} cannot be confirmed open (${found}); ` +
        `the event(s) are not filed`,
    );
  }
  if (mainCarries(deps, repo, lines) && mainHoldsFiles(deps, repo, files)) return true;
  const sha = git(deps, repo, 'rev-parse', `refs/remotes/origin/${filing.branch}`).trim();
  const del = deps.exec(
    'git',
    [
      'push',
      `--force-with-lease=${filing.branch}:${sha}`,
      'origin',
      `:refs/heads/${filing.branch}`,
    ],
    repo,
  );
  if (del.status !== 0) {
    console.error(`warning: could not delete ${filing.branch}: ${del.stderr.trim()}`);
  }
  console.error(
    `[cli-file] ${filing.prUrl} merged before the push; filing again from origin/main in a new PR`,
  );
  return false;
}

/** Branch-name segment of the event types that are not named by their own type. */
const BRANCH_KINDS: Readonly<Record<string, string>> = {
  'decision-opened': 'add',
  'operator-answered': 'answer',
  'decision-withdrawn': 'withdrawn',
  'research-recommendation': 'evidence',
};

/**
 * AISDLC-1501: state check over every known event of the decision (origin/main, its open add
 * filing branch, the local store), which the local projection alone may not hold. A withdrawn
 * decision takes no further event; only an open decision can be withdrawn.
 */
function assertStateAllows(
  decisionId: string,
  known: Array<Record<string, unknown>>,
  added: Array<Record<string, unknown>>,
): void {
  if (added.length === 0) return;
  const prior = known.filter((e) => e.decisionId === decisionId && !added.includes(e));
  const lc = foldDecisionEvents(prior as unknown as DecisionEvent[]).get(decisionId)?.status
    .lifecycle;
  if (lc === undefined) return;
  const withdrawing = added.some((e) => e.type === 'decision-withdrawn');
  if (lc === 'withdrawn' || (withdrawing && isClosedLifecycle(lc))) {
    throw new FileRefusal(`${decisionId} is already ${lc}; nothing filed`);
  }
}

/**
 * AISDLC-1576: an answer may replace the current one, unless it has less authority or is the
 * same option by the same answerer (a double write). `known` holds every event we can see.
 */
function assertAnswerAllowed(
  decisionId: string,
  known: Array<Record<string, unknown>>,
  answer: Record<string, unknown>,
): void {
  const prior = known.filter((e) => e.decisionId === decisionId && e !== answer);
  const status = foldDecisionEvents(prior as unknown as DecisionEvent[]).get(decisionId)?.status;
  if (status?.lifecycle !== 'answered' || !status.answeredOptionId) return;
  const refusal = answerReplacementRefusal(
    decisionId,
    { optionId: status.answeredOptionId, by: status.answeredBy },
    { optionId: String(answer.chosenOptionId), by: answer.by as string | undefined },
  );
  if (refusal) throw new FileRefusal(refusal);
}

/**
 * AISDLC-1576: the superseding decision must be answered on origin/main (with at least the
 * authority of the target's answerer) before it closes an answered target.
 */
function assertSupersedeAllowed(
  decisionId: string,
  mainEvents: Array<Record<string, unknown>>,
  localEvents: Array<Record<string, unknown>>,
  event: Record<string, unknown>,
): void {
  const own = localEvents.filter((e) => e.decisionId === decisionId && e !== event);
  const all = foldDecisionEvents([...mainEvents, ...own] as unknown as DecisionEvent[]);
  const target = all.get(decisionId);
  if (!target) return;
  const refusal = supersedeRefusal(
    target,
    all.get(String(event.supersededBy)) ?? null,
    isUnattributedFallbackAnswer,
  );
  if (refusal) throw new FileRefusal(refusal);
}

/** The options a decision has now: the latest researched set, else the opening ones. */
function currentOptions(
  opened: Record<string, unknown>,
  events: Array<Record<string, unknown>>,
): Array<{ id: string }> {
  const researched = events
    .filter(
      (e) =>
        e.decisionId === opened.decisionId &&
        e.type === 'research-recommendation' &&
        e.options !== undefined,
    )
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)))
    .at(-1);
  return ((researched ?? opened).options as Array<{ id: string }> | undefined) ?? [];
}

export function fileDecision(
  repo: string,
  decisionId: string,
  opts: {
    taskId: string;
    answer?: string;
    rationale?: string;
    pr: boolean;
    /** AISDLC-1161: events built in memory by `cli-decisions --file`; never staged in the parent. */
    events?: Array<Record<string, unknown>>;
    /** AISDLC-1452: extra repo-relative files (the decision's evidence ledger) committed with the events. */
    files?: Array<{ rel: string; content: string }>;
    /**
     * AISDLC-1661: an evidence attach. Refused unless the decision is open over every known event;
     * `files` alone (no new event) may then be filed.
     */
    requireOpen?: boolean;
  },
  deps: FileDeps = defaultDeps,
): { branch: string; prUrl: string | null } {
  const logPath = join(repo, EVENT_LOG_REL);
  const hasLegacy = existsSync(logPath);
  const legacy = parseLogStrict(hasLegacy ? readFileSync(logPath, 'utf8') : '', 'local log');
  // Per-event store (AISDLC-719), read through the shared event-log module.
  const local = mergeEvents(legacy, readStoreEvents(repo));
  const inMemory = opts.events ?? [];
  for (const e of inMemory) {
    if (e.decisionId !== decisionId) {
      throw new FileRefusal(`in-memory event is for ${String(e.decisionId)}, not ${decisionId}`);
    }
    local.events.push(e);
  }
  git(deps, repo, 'fetch', 'origin', 'main');
  const mainEvents: Array<Record<string, unknown>> = [];
  const mainShow = deps.exec('git', ['show', `origin/main:${EVENT_LOG_REL}`], repo);
  if (mainShow.status === 0) {
    mainEvents.push(...parseLogStrict(mainShow.stdout, 'origin/main log').events);
  }
  const tree = deps.exec(
    'git',
    ['ls-tree', '--name-only', 'origin/main', `${EVENTS_DIR_REL}/`],
    repo,
  );
  const treeShown: string[] = [];
  const mainFiles = tree.status === 0 ? tree.stdout.split('\n').filter(Boolean) : [];
  for (const f of mainFiles) {
    const shown = deps.exec('git', ['show', `origin/main:${f}`], repo);
    if (shown.status === 0) {
      treeShown.push(shown.stdout);
      mainEvents.push(...parseLogStrict(shown.stdout, `origin/main ${f}`).events);
    }
  }
  // AISDLC-1726: name the store that was read, and any skipped file carrying this id.
  const readLog = hasLegacy || mainShow.status === 0;
  const readDir = mainFiles.length > 0 || existsSync(resolveEventsDir(repo)) || !readLog;
  const stores = [readDir ? `${EVENTS_DIR_REL}/` : '', readLog ? EVENT_LOG_REL : '']
    .filter(Boolean)
    .join(' or ');
  const notFound = `no decision-opened event for ${decisionId} in ${stores}${skippedFilesNote(decisionId, { workDir: repo })}`;
  const isOpened = (e: Record<string, unknown>) =>
    e.decisionId === decisionId && e.type === 'decision-opened';
  // AISDLC-1388: a decision filed by `add --file --pr` whose PR is still open lives only on
  // its filing branch; its events count as the base and the answer is appended there.
  let filing: OpenFiling | null = null;
  if (!local.events.some(isOpened) && !mainEvents.some(isOpened)) {
    const mainLog = new Set(
      mainShow.status === 0 ? parseLogStrict(mainShow.stdout, 'origin/main log').lines : [],
    );
    filing = openAddFiling(deps, repo, decisionId, notFound, new Set(mainFiles), mainLog);
    if (filing) {
      mainEvents.push(...filing.events);
      treeShown.push(...filing.raw);
    }
  }
  assertStateAllows(decisionId, [...mainEvents, ...local.events], inMemory);
  if (opts.requireOpen) {
    const prior = [...mainEvents, ...local.events].filter((e) => !inMemory.includes(e));
    const lc = foldDecisionEvents(prior as unknown as DecisionEvent[]).get(decisionId)?.status
      .lifecycle;
    if (lc !== undefined && lc !== 'open') {
      throw new FileRefusal(`${decisionId} is ${lc}, not open; nothing filed`);
    }
    const folded = foldDecisionEvents(prior as unknown as DecisionEvent[]).get(decisionId);
    const replaces = inMemory.some(
      (e) => e.type === 'research-recommendation' && e.options !== undefined,
    );
    if (folded && awaitsRealOptions(folded) && !replaces) {
      throw new FileRefusal(
        `${decisionId} has no real options yet; attach with --option, --recommend, --reason and --counter-argument`,
      );
    }
  }
  const onMainPairs = pairCounts(mainEvents);
  assertNoDuplicatePairs(local.events, 'local log', onMainPairs, decisionId);
  const own = local.events.filter((e) => e.decisionId === decisionId);
  const opened =
    own.find((e) => e.type === 'decision-opened') ??
    mainEvents.find((e) => e.decisionId === decisionId && e.type === 'decision-opened');
  for (const e of inMemory) {
    if (e.type === 'operator-answered') {
      assertAnswerAllowed(decisionId, [...mainEvents, ...local.events], e);
    } else if (e.type === 'superseded') {
      assertSupersedeAllowed(decisionId, mainEvents, local.events, e);
    } else if ((onMainPairs.get(pairKey(e)) ?? 0) > 0) {
      throw new FileRefusal(`duplicate (decisionId, type) pair ${decisionId} ${String(e.type)}`);
    }
    const picked =
      e.type === 'operator-answered'
        ? e.chosenOptionId
        : e.type === 'research-recommendation'
          ? e.recommendedOptionId
          : undefined;
    if (picked !== undefined && opened) {
      // AISDLC-1765: research may replace the options; the latest set is the valid one.
      const valid =
        (e.options as Array<{ id: string }> | undefined) ??
        currentOptions(opened, [...mainEvents, ...local.events]);
      if (!valid.some((o) => o.id === picked)) {
        throw new FileRefusal(`option ${String(picked)} is not an option of ${decisionId}`);
      }
    }
  }
  if (!opened) throw new FileRefusal(notFound);
  const lines = own.map((e) => JSON.stringify(e));
  if (opts.answer) {
    const options = currentOptions(opened, [...mainEvents, ...local.events]);
    if (!options.some((o) => o.id === opts.answer)) {
      throw new FileRefusal(`option ${opts.answer} is not an option of ${decisionId}`);
    }
    const answerEvent = {
      eventVersion: 'v1',
      type: 'operator-answered',
      ts: clockNow().toISOString(),
      decisionId,
      chosenOptionId: opts.answer,
      ...(opts.rationale ? { rationale: opts.rationale } : {}),
      by: 'planner',
    };
    assertAnswerAllowed(decisionId, [...mainEvents, ...local.events], answerEvent);
    lines.push(JSON.stringify(answerEvent));
  }
  const onMainHashes = new Set(
    (mainShow.status === 0 ? parseLogStrict(mainShow.stdout, 'origin/main log').lines : []).map(
      eventContentHash,
    ),
  );
  for (const t of treeShown) onMainHashes.add(eventContentHash(t));
  const fresh = lines.filter((l) => !onMainHashes.has(eventContentHash(l)));
  const filesOnly = fresh.length === 0 && opts.requireOpen === true && !!opts.files?.length;
  if (fresh.length === 0 && !filesOnly) {
    throw new FileRefusal(`origin/main already has every ${decisionId} event; nothing to file`);
  }
  if (filesOnly && mainHoldsFiles(deps, repo, opts.files ?? [])) {
    throw new FileRefusal(`origin/main already has this ${decisionId} ledger; nothing to file`);
  }
  // Legacy log only when this repo has no events/ directory and still keeps a legacy log.
  const useLegacy = !existsSync(resolveEventsDir(repo)) && (hasLegacy || mainShow.status === 0);
  const slug = decisionId.toLowerCase();
  // AISDLC-1249: one branch per event type and minute, so an answer never collides with the
  // merged add branch GitHub leaves on origin.
  const lastType = filesOnly ? '' : String(JSON.parse(fresh[fresh.length - 1]).type);
  const kind = filesOnly ? 'evidence' : (BRANCH_KINDS[lastType] ?? lastType);
  const now = clockNow();
  const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const branchName = `file-${slug}-${kind}-${hhmm}`;
  const res = publish(deps, {
    repo,
    branch: `ai-sdlc/${branchName}`,
    worktreeDir: branchName,
    subject: `chore(decisions): record ${decisionId} (${opts.taskId})`,
    prBody: `${filesOnly ? `Attaches the evidence ledger of ${decisionId}.` : `Appends the ${decisionId} event(s) to the decision log.`}\n\nThe whole log was parsed and checked for duplicate (decisionId, type) pairs before commit.\n\nGenerated by cli-file (AISDLC-801).`,
    pr: opts.pr,
    ...(filing ? { onto: { branch: filing.branch, prUrl: filing.prUrl } } : {}),
    materialise(wt) {
      const extra = (opts.files ?? []).map(({ rel, content }) => {
        const dest = join(wt, rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, content);
        return rel;
      });
      formatWritten(deps, repo, wt, extra);
      if (filesOnly) return extra;
      if (useLegacy) {
        appendEvents(wt, fresh, `log for ${decisionId}`, onMainPairs, decisionId);
        return [EVENT_LOG_REL, ...extra];
      }
      return [...writeEventFiles(wt, fresh), ...extra];
    },
  });
  // AISDLC-1499: always with a PR, since the caller was relying on the add PR to carry the event.
  if (filing && !appendLanded(deps, repo, filing, fresh, opts.files ?? [])) {
    return fileDecision(repo, decisionId, { ...opts, pr: true }, deps);
  }
  // AISDLC-950: per-event files only; the legacy log is tracked and appended to, so it is kept.
  if (!useLegacy) {
    for (const line of fresh) {
      const rel = `${EVENTS_DIR_REL}/${eventFileName(JSON.parse(line) as DecisionEvent, line)}`;
      removeSourceCopy(deps, repo, join(repo, rel), rel, `origin/${res.branch}`);
    }
  }
  // AISDLC-1495: a newly opened decision that cites no knowledge entry gets one warning line.
  const openedLine = fresh.find((l) => JSON.parse(l).type === 'decision-opened');
  if (openedLine) {
    const uncited = knowledgeCitationWarning(repo, `decision ${decisionId}`, openedLine);
    if (uncited) console.error(uncited);
  }
  return res;
}

/**
 * AISDLC-1491: file a batch of new decision records (a historical import) as one
 * branch and one PR. Refused when origin/main already has an event of any
 * decision in the batch. Events are written as per-event files only.
 */
export function fileDecisionBatch(
  repo: string,
  opts: { taskId: string; pr: boolean; events: Array<Record<string, unknown>>; what: string },
  deps: FileDeps = defaultDeps,
) {
  if (opts.events.length === 0) throw new FileRefusal('no events to file');
  const ids = [...new Set(opts.events.map((e) => String(e.decisionId)))];
  git(deps, repo, 'fetch', 'origin', 'main');
  const tree = deps.exec(
    'git',
    ['ls-tree', '--name-only', 'origin/main', `${EVENTS_DIR_REL}/`],
    repo,
  );
  const onMain = tree.status === 0 ? tree.stdout : '';
  const taken = ids.filter((id) => onMain.includes(`__${id}__`));
  if (taken.length > 0) {
    throw new FileRefusal(`origin/main already has events for ${taken.join(', ')}`);
  }
  const lines = opts.events.map((e) => JSON.stringify(e));
  const first = ids[0].toLowerCase();
  const last = ids[ids.length - 1].toLowerCase();
  const now = clockNow();
  const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const branchName = `file-${first}-${last}-import-${hhmm}`;
  const range = ids.length === 1 ? ids[0] : `${ids[0]}..${ids[ids.length - 1]}`;
  return publish(deps, {
    repo,
    branch: `ai-sdlc/${branchName}`,
    worktreeDir: branchName,
    subject: `chore(decisions): import ${ids.length} ${opts.what} ${range} (${opts.taskId})`,
    prBody: `Records ${ids.length} ${opts.what} (${range}) in the decision log in one batch.\n\nGenerated by cli-file (AISDLC-1491).`,
    pr: opts.pr,
    materialise: (wt) => writeEventFiles(wt, lines),
  });
}

/**
 * AISDLC-1601: the task's open `--update` branch (`ai-sdlc/update-<id>[-n]`), highest suffix first,
 * so a conflicting update PR is rebuilt by the same `rebase <id> --pr` as a filing PR.
 */
function openUpdateBranch(deps: FileDeps, repo: string, slug: string): string | undefined {
  const base = `${UPDATE_BRANCH_PREFIX}${slug}`;
  const refs = deps
    .exec(
      'git',
      [
        'for-each-ref',
        '--format=%(refname:short)',
        `refs/remotes/origin/${base}`,
        `refs/remotes/origin/${base}-*`,
      ],
      repo,
    )
    .stdout.split('\n')
    .map((r) => r.trim().replace(/^origin\//, ''))
    .filter((r) => r && !r.endsWith('-rebuild'));
  const num = (b: string) => Number(b.slice(base.length + 1)) || 1;
  refs.sort((a, b) => num(b) - num(a));
  for (const b of refs) {
    const view = deps.exec(
      'gh',
      ['pr', 'list', '--head', b, '--state', 'open', '--json', 'number', '--limit', '1'],
      repo,
    );
    try {
      if (view.status === 0 && (JSON.parse(view.stdout || '[]') as unknown[]).length > 0) return b;
    } catch {
      // unparseable: treat as no open PR
    }
  }
  return undefined;
}

/**
 * Rebuild an existing filing branch on a NEW branch from current `origin/main`
 * plus the branch's own additions. No force push is involved.
 */
export function fileRebase(
  repo: string,
  id: string,
  opts: { pr: boolean; source?: string },
  deps: FileDeps = defaultDeps,
) {
  const slug = id.toLowerCase();
  // AISDLC-1045: a corrected source replaces the branch's copy of the task file; checked first.
  let source: { abs: string; content: string } | undefined;
  if (opts.source !== undefined) {
    const abs = resolveSource(repo, opts.source);
    assertAscii(`backlog/tasks/${basename(abs)}`);
    if (!abs.toLowerCase().endsWith('.md')) {
      throw new FileRefusal(`task source must be a .md file: ${basename(abs)}`);
    }
    if (!existsSync(abs)) throw new FileRefusal(`task file not found: ${abs}`);
    const sourceId = taskIdOf(abs);
    if (sourceId.toLowerCase() !== slug) {
      throw new FileRefusal(`source task id ${sourceId} does not match ${id}`);
    }
    const drift = driftWithSource(deps, repo, sourceId, abs, `backlog/tasks/${basename(abs)}`);
    if (drift) throw new FileRefusal(drift);
    const dor = deps.dor(abs, repo);
    if (dor) throw new FileRefusal(dor);
    source = { abs, content: readFileSync(abs, 'utf8') };
  }
  git(deps, repo, 'fetch', 'origin');
  let oldBranch = `ai-sdlc/file-${slug}`;
  if (
    deps.exec('git', ['rev-parse', '--verify', '--quiet', `origin/${oldBranch}`], repo).status !== 0
  ) {
    // AISDLC-1249: decision filings carry `-<type>-<hhmm>`; take the single matching remote branch.
    const refs = deps
      .exec(
        'git',
        ['for-each-ref', '--format=%(refname:short)', `refs/remotes/origin/${oldBranch}-*`],
        repo,
      )
      .stdout.split('\n')
      .filter(
        (r) => r && !r.endsWith('-rebuild') && !isBatchFilingBranch(r.slice('origin/'.length)),
      );
    if (refs.length === 1) oldBranch = refs[0].replace(/^origin\//, '');
    else if (refs.length === 0) {
      // AISDLC-1800: any id of a batch finds the batch branch.
      oldBranch =
        openUpdateBranch(deps, repo, slug) ?? batchFilingBranch(deps, repo, slug) ?? oldBranch;
    }
  }
  const old = `origin/${oldBranch}`;
  const base = git(deps, repo, 'merge-base', 'origin/main', old).trim();
  const changed = git(
    deps,
    repo,
    '-c',
    'core.quotepath=false',
    'diff',
    '--name-only',
    '--diff-filter=AM',
    base,
    old,
  )
    .split('\n')
    .filter(Boolean);
  if (changed.length === 0) throw new FileRefusal(`branch ${old} has no changes`);
  for (const f of changed) {
    if (
      f !== EVENT_LOG_REL &&
      !f.startsWith(`${EVENTS_DIR_REL}/`) &&
      !f.startsWith('backlog/tasks/') &&
      !f.startsWith('backlog/completed/')
    ) {
      throw new FileRefusal(`refusing to rebuild path outside the filing scope: ${f}`);
    }
  }
  const taskFile = source
    ? changed.find(
        (f) => f.startsWith('backlog/tasks/') && basename(f).toLowerCase().startsWith(`${slug} `),
      )
    : undefined;
  if (source && !taskFile) {
    throw new FileRefusal(`branch ${old} has no task file for ${id} to replace`);
  }
  const subjectOld = git(deps, repo, 'log', '-1', '--format=%s', old).trim();
  let own: string[] = [];
  if (changed.includes(EVENT_LOG_REL)) {
    const before = parseLogStrict(
      git(deps, repo, 'show', `${base}:${EVENT_LOG_REL}`),
      'base log',
    ).lines;
    const after = parseLogStrict(
      git(deps, repo, 'show', `${old}:${EVENT_LOG_REL}`),
      'branch log',
    ).lines;
    const have = new Set(before);
    own = after.filter((l) => !have.has(l));
  }
  const leaseSha = git(deps, repo, 'rev-parse', old).trim();
  const res = publish(deps, {
    repo,
    branch: `${oldBranch}-rebuild`,
    worktreeDir: `file-${slug}-rebuild`,
    subject: subjectOld,
    prBody: '',
    pr: false,
    inPlace: { remoteBranch: oldBranch, leaseSha },
    materialise(wt) {
      for (const f of changed.filter((c) => c !== EVENT_LOG_REL)) {
        mkdirSync(dirname(join(wt, f)), { recursive: true });
        if (source && f === taskFile) {
          writeFileSync(join(wt, f), source.content);
          continue;
        }
        const out = deps.exec('git', ['show', `${old}:${f}`], repo);
        if (out.status !== 0) throw new Error(`cannot read ${f} from ${old}`);
        writeFileSync(join(wt, f), out.stdout);
      }
      if (own.length > 0) appendEvents(wt, own, `rebuilt log for ${id}`);
      return changed;
    },
  });
  if (!opts.pr) return res;
  // Same PR number stays open; arm it through the docs lane.
  const view = deps.exec(
    'gh',
    ['pr', 'list', '--head', oldBranch, '--state', 'open', '--json', 'number,url', '--limit', '1'],
    repo,
  );
  let found: { number: number; url: string } | undefined;
  try {
    found = (JSON.parse(view.stdout || '[]') as Array<{ number: number; url: string }>)[0];
  } catch {
    found = undefined;
  }
  if (view.status !== 0 || !found) {
    throw new Error(`no open PR found for ${oldBranch} after the in-place rebase`);
  }
  return { ...res, prUrl: found.url, armed: armDocsPr(deps, repo, found.number) };
}

/** Arms a filing PR through the docs lane; true when the arm command succeeded. */
function armDocsPr(deps: FileDeps, repo: string, number: number): boolean {
  const arm = deps.exec(
    process.execPath,
    [join(PKG_BIN, 'cli-merge-if-eligible.mjs'), String(number), '--source-kind', 'docs', '--arm'],
    repo,
  );
  return arm.status === 0;
}

// -- CLI --------------------------------------------------------------------------

export async function runFileCli(
  argv: string[] = hideBin(process.argv),
  deps: FileDeps = defaultDeps,
): Promise<number> {
  const repo = process.cwd();
  let code = 0;
  const report = (r: { branch: string; prUrl: string | null; armed?: boolean }) =>
    process.stdout.write(`${JSON.stringify(r)}\n`);
  const guard = <T>(fn: () => T): T | undefined => {
    try {
      return fn();
    } catch (err) {
      const refused = err instanceof FileRefusal;
      process.stderr.write(
        `[cli-file] ${refused ? 'refused' : 'error'}: ${(err as Error).message}\n`,
      );
      code = refused ? 1 : 2;
      return undefined;
    }
  };
  // AISDLC-1579: refuse before any git command, naming both flags; true when refused.
  const refusedWithoutPr = (pr: boolean): boolean =>
    guard(() => {
      requirePr(deps, pr);
      return true;
    }) !== true;
  await yargs(argv)
    .scriptName('cli-file')
    .command(
      'task [path..]',
      'validate and file backlog task(s) (--pr opens the filing PR; --check only validates), or close one with --close',
      (y) =>
        y
          .positional('path', { type: 'string', array: true })
          .option('check', {
            type: 'boolean',
            default: false,
            describe:
              'validate the task draft(s) only (ASCII name, id on origin/main, backlog-drift, DoR): no worktree, branch, commit or push; several paths allowed; exit 1 when any fails',
          })
          .option('close', {
            type: 'string',
            describe:
              'task id to move to backlog/completed (superseded or withdrawn); needs --reason',
          })
          .option('reason', { type: 'string', describe: 'with --close: why the task is closed' })
          .option('superseded-by', {
            type: 'string',
            describe: 'with --close: id of the task that supersedes it',
          })
          .option('pr', {
            type: 'boolean',
            default: false,
            describe:
              'push the filing branch and open its PR; without it (or --check) nothing is filed',
          })
          .option('update', {
            type: 'boolean',
            default: false,
            describe:
              'edit a task on origin/main, or on its open filing branch (then same as rebase --source)',
          })
          .option('fixes-pr', {
            type: 'number',
            describe:
              'PR this task fixes: the brief entry carries fixesPr and the PR head branch, so the task lands on that PR',
          })
          .option('brief', {
            type: 'boolean',
            default: true,
            describe: 'write the dispatch brief with --pr; --no-brief skips it',
          }),
      async (a) => {
        const paths = (a.path as string[] | undefined) ?? [];
        if (a.check === true && a.close === undefined) {
          if (paths.length === 0) {
            process.stderr.write('[cli-file] error: task --check needs at least one <path>\n');
            code = 2;
            return;
          }
          const failed: string[] = [];
          for (const path of paths) {
            try {
              const v = validateTaskFile(repo, path, deps, a.update === true);
              process.stdout.write(`[cli-file] check ok: ${v.id} (${path})\n`);
              for (const w of overlapWarnings(repo, v.abs)) {
                process.stdout.write(`[cli-file] warning: ${w}\n`);
              }
            } catch (err) {
              failed.push(path);
              process.stderr.write(`[cli-file] check failed: ${path}: ${(err as Error).message}\n`);
            }
          }
          if (failed.length > 0) {
            process.stderr.write(`[cli-file] check failed for: ${failed.join(', ')}\n`);
            code = 1;
          }
          return;
        }
        if (refusedWithoutPr(a.pr as boolean)) return;
        if (a.close !== undefined) {
          const c = guard(() =>
            closeTask(
              repo,
              a.close as string,
              {
                reason: (a.reason as string | undefined) ?? '',
                supersededBy: a.supersededBy as string | undefined,
                pr: a.pr as boolean,
              },
              deps,
            ),
          );
          if (c) report(c);
          return;
        }
        if (paths.length === 0) {
          process.stderr.write('[cli-file] error: task needs a <path> (or --close <id>)\n');
          code = 2;
          return;
        }
        if (paths.length > 1) {
          if (a.update === true || a.fixesPr !== undefined) {
            process.stderr.write('[cli-file] error: --update and --fixes-pr take one <path>\n');
            code = 2;
            return;
          }
          const batch = guard(() =>
            fileTasks(repo, paths, { pr: a.pr as boolean, brief: a.brief as boolean }, deps),
          );
          if (batch) report(batch);
          return;
        }
        const r = guard(() =>
          fileTask(
            repo,
            paths[0] as string,
            {
              pr: a.pr as boolean,
              brief: a.brief as boolean,
              update: a.update as boolean,
              ...(a.fixesPr !== undefined ? { fixesPr: a.fixesPr as number } : {}),
            },
            deps,
          ),
        );
        if (r) report(r);
      },
    )
    .command(
      'decision <id>',
      'validate and file decision-log events',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('task-id', { type: 'string', demandOption: true })
          .option('answer', { type: 'string' })
          .option('rationale', { type: 'string' })
          .option('pr', { type: 'boolean', default: false }),
      async (a) => {
        if (refusedWithoutPr(a.pr as boolean)) return;
        const r = guard(() =>
          fileDecision(
            repo,
            a.id as string,
            {
              taskId: a.taskId as string,
              answer: a.answer as string | undefined,
              rationale: a.rationale as string | undefined,
              pr: a.pr as boolean,
            },
            deps,
          ),
        );
        if (r) report(r);
      },
    )
    .command(
      'rebase <id>',
      'rebuild a conflicting filing branch in place (lease push, same PR) and re-arm it',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('source', {
            type: 'string',
            describe: 'corrected task file that replaces the branch copy (same id required)',
          })
          .option('pr', { type: 'boolean', default: false }),
      async (a) => {
        if (refusedWithoutPr(a.pr as boolean)) return;
        const r = guard(() =>
          fileRebase(
            repo,
            a.id as string,
            {
              pr: a.pr as boolean,
              source: a.source as string | undefined,
            },
            deps,
          ),
        );
        if (r) report(r);
      },
    )
    .command(
      'adopt-pr <number>',
      'file a task that adopts an open fork PR into an in-repo task branch (maintainer only)',
      (y) =>
        y
          .positional('number', { type: 'number', demandOption: true })
          .option('id', { type: 'string', demandOption: true, describe: 'free task id to file' })
          .option('out', {
            type: 'string',
            describe: 'directory for the task draft (default: a fresh temp directory)',
          })
          .option('pr', {
            type: 'boolean',
            default: false,
            describe:
              'push the filing branch and open its PR (and write the dispatch brief); required',
          })
          .option('brief', {
            type: 'boolean',
            default: true,
            describe: 'write a one-task dispatch brief with --pr; --no-brief skips it',
          }),
      async (a) => {
        if (refusedWithoutPr(a.pr as boolean)) return;
        const r = guard(() => {
          const draft = writeAdoptDraft(
            repo,
            a.number as number,
            String(a.id).toUpperCase(),
            deps,
            a.out as string | undefined,
          );
          process.stderr.write(`[cli-file] adopt-pr: task draft ${draft}\n`);
          return fileTask(repo, draft, { pr: a.pr as boolean, brief: a.brief as boolean }, deps);
        });
        if (r) report(r);
      },
    )
    .demandCommand(1)
    .strict()
    .help()
    .parseAsync();
  return code;
}
