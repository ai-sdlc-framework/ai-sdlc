/**
 * File-overlap hold (AISDLC-1596): a queued task whose file set overlaps an inflight task's file
 * set is not claimed, because the second task pays a conflict round, a review round and CI runs.
 * Also the filing-time check `cli-file task --check` / `--pr` uses to warn the planner.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Paths that never count as an overlap: the RFC or spec a task implements, backlog bookkeeping and
 * other files every task touches. A trailing `/` is a directory prefix; anything else is exact.
 */
export const OVERLAP_EXCLUDED_PATHS: readonly string[] = [
  'backlog/',
  'spec/',
  'docs/rfcs/',
  'docs/specs/',
  '.ai-sdlc/dispatch/',
  '.ai-sdlc/reviews/',
  '.ai-sdlc/review-state/',
  'CHANGELOG.md',
  'pnpm-lock.yaml',
];

export function isExcludedPath(p: string): boolean {
  return OVERLAP_EXCLUDED_PATHS.some((x) => (x.endsWith('/') ? p.startsWith(x) : p === x));
}

function normalise(p: string): string {
  return p.trim().replace(/^\.\//, '');
}

/** Drop excluded paths and duplicates. */
export function countablePaths(paths: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const raw of paths) {
    const p = normalise(raw);
    if (p && !isExcludedPath(p)) out.add(p);
  }
  return [...out];
}

/** Paths of `a` that overlap `b`: equal, or one is a directory prefix (trailing `/`) of the other. */
export function intersectPaths(a: readonly string[], b: readonly string[]): string[] {
  const covers = (dir: string, p: string): boolean => dir.endsWith('/') && p.startsWith(dir);
  const hit = new Set<string>();
  for (const x of a) {
    for (const y of b) {
      if (x === y || covers(x, y) || covers(y, x) || x === `${y}/` || y === `${x}/`) {
        hit.add(x.length >= y.length ? x : y);
      }
    }
  }
  return [...hit].sort();
}

function listField(frontmatter: string, key: string): string[] {
  const out: string[] = [];
  let inList = false;
  for (const line of frontmatter.split('\n')) {
    const compact = line.match(new RegExp(`^${key}:\\s*\\[(.*)\\]\\s*$`));
    if (compact) {
      out.push(...compact[1]!.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')));
      inList = false;
      continue;
    }
    if (new RegExp(`^${key}:\\s*$`).test(line)) {
      inList = true;
      continue;
    }
    if (inList) {
      if (/^[A-Za-z_]/.test(line)) {
        inList = false;
        continue;
      }
      const item = line.match(/^\s+-\s+(.+)$/);
      if (item) out.push(item[1]!.trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  return out.filter(Boolean);
}

function scalarField(frontmatter: string, key: string): string | undefined {
  const m = frontmatter.match(new RegExp(`^${key}:\\s*['"]?([^'"\\n]+?)['"]?\\s*$`, 'm'));
  return m?.[1];
}

/** Frontmatter facts of one task file the overlap checks read. */
export interface TaskFileFacts {
  id: string;
  files: string[];
  dependencies: string[];
  sequenceGroup?: string;
}

/** Facts of the task file text; `files` is `references:` plus `creates:` minus the excluded paths. */
export function parseTaskFileFacts(text: string): TaskFileFacts | undefined {
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  if (fm === undefined) return undefined;
  const id = scalarField(fm, 'id');
  if (!id) return undefined;
  const group = scalarField(fm, 'sequenceGroup');
  return {
    id,
    files: countablePaths([...listField(fm, 'references'), ...listField(fm, 'creates')]),
    dependencies: listField(fm, 'dependencies'),
    ...(group ? { sequenceGroup: group } : {}),
  };
}

/** The facts of task `taskId` under `<root>/backlog/{tasks,completed}`, or undefined. */
export function readTaskFacts(root: string, taskId: string): TaskFileFacts | undefined {
  const lower = taskId.toLowerCase();
  for (const sub of ['tasks', 'completed']) {
    const dir = path.join(root, 'backlog', sub);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      const e = entry.toLowerCase();
      if (!e.endsWith('.md')) continue;
      if (!(e.startsWith(`${lower} `) || e.startsWith(`${lower}-`) || e === `${lower}.md`)) {
        continue;
      }
      try {
        const facts = parseTaskFileFacts(readFileSync(path.join(dir, entry), 'utf8'));
        if (facts && facts.id.toLowerCase() === lower) return facts;
      } catch {
        /* vanished: keep looking */
      }
    }
  }
  return undefined;
}

interface SnapshotPr {
  headRefName?: string;
  files?: { path?: string }[];
}

/** Files of the open PR for `taskId` in `pr-snapshot.json`, or undefined when none is recorded. */
export function snapshotFiles(boardDir: string, taskId: string): string[] | undefined {
  let prs: SnapshotPr[];
  try {
    const parsed = JSON.parse(readFileSync(path.join(boardDir, 'pr-snapshot.json'), 'utf8')) as {
      prs?: SnapshotPr[];
    };
    prs = Array.isArray(parsed.prs) ? parsed.prs : [];
  } catch {
    return undefined;
  }
  const prefix = `ai-sdlc/${taskId.toLowerCase()}-`;
  const files = new Set<string>();
  let found = false;
  for (const pr of prs) {
    if (typeof pr.headRefName !== 'string' || !pr.headRefName.toLowerCase().startsWith(prefix)) {
      continue;
    }
    for (const f of pr.files ?? []) {
      if (typeof f.path === 'string') {
        files.add(f.path);
        found = true;
      }
    }
  }
  return found ? [...files] : undefined;
}

function git(worktree: string, args: string[]): string | undefined {
  const r = spawnSync('git', ['-C', worktree, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : undefined;
}

/**
 * Merge base of the worktree's HEAD and the default branch: `origin/HEAD`'s target, else
 * `main` / `master`, remote-tracking before local. Undefined when none of them gives one.
 */
function defaultMergeBase(worktree: string): string | undefined {
  const head = git(worktree, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])?.trim();
  const refs = [
    ...(head ? [head] : []),
    'refs/remotes/origin/main',
    'refs/remotes/origin/master',
    'refs/heads/main',
    'refs/heads/master',
  ];
  for (const ref of refs) {
    const base = git(worktree, ['merge-base', 'HEAD', ref])?.trim();
    if (base) return base;
  }
  return undefined;
}

/**
 * The files the task itself changed in its worktree (committed and uncommitted): the diff against
 * the merge base with the default branch, else against `baseSha`; undefined on failure.
 * `baseSha` is stored at queue time, so a diff against it also lists what landed since.
 */
export function worktreeDiffFiles(worktree: string, baseSha: string): string[] | undefined {
  if (!existsSync(worktree)) return undefined;
  const base = defaultMergeBase(worktree) ?? baseSha;
  return git(worktree, ['diff', '--name-only', base])?.split('\n').filter(Boolean);
}

/** Inputs of the inflight file set: the manifest fields the sources need. */
export interface InflightRef {
  taskId: string;
  worktree?: string;
  baseSha?: string;
}

/**
 * The inflight task's file set: the open PR's files, else the worktree diff, else its frontmatter.
 * Each source is used only when it yields at least one countable path.
 */
export function inflightFileSet(boardDir: string, root: string, ref: InflightRef): string[] {
  const pr = countablePaths(snapshotFiles(boardDir, ref.taskId) ?? []);
  if (pr.length > 0) return pr;
  if (ref.worktree && ref.baseSha) {
    const wt = path.isAbsolute(ref.worktree) ? ref.worktree : path.join(root, ref.worktree);
    const diff = countablePaths(worktreeDiffFiles(wt, ref.baseSha) ?? []);
    if (diff.length > 0) return diff;
  }
  return readTaskFacts(root, ref.taskId)?.files ?? [];
}

/** A held candidate: the inflight task and the paths both touch. */
export interface OverlapHold {
  taskId: string;
  paths: string[];
}

const undeterminedLogged = new Set<string>();

/**
 * Build the per-listing overlap check: given a candidate, the first inflight task whose file set
 * overlaps its own, else undefined. An empty candidate file set degrades open and says so once.
 */
export function makeOverlapCheck(
  boardDir: string,
  root: string,
  inflight: InflightRef[],
): (candidateId: string) => OverlapHold | undefined {
  const sets = new Map<string, string[]>();
  return (candidateId) => {
    const others = inflight.filter((i) => i.taskId.toLowerCase() !== candidateId.toLowerCase());
    if (others.length === 0) return undefined;
    const mine = readTaskFacts(root, candidateId)?.files ?? [];
    if (mine.length === 0) {
      if (!undeterminedLogged.has(candidateId)) {
        undeterminedLogged.add(candidateId);
        process.stderr.write(
          `[dispatch] ${candidateId}: no references or creates beyond excluded paths; cannot tell whether it overlaps an inflight task, claiming anyway\n`,
        );
      }
      return undefined;
    }
    for (const o of others) {
      let theirs = sets.get(o.taskId);
      if (!theirs) {
        theirs = inflightFileSet(boardDir, root, o);
        sets.set(o.taskId, theirs);
      }
      const paths = intersectPaths(mine, theirs);
      if (paths.length > 0) return { taskId: o.taskId, paths };
    }
    return undefined;
  };
}

/** Render paths for a reason line: at most 3, then a count. */
export function renderPaths(paths: string[]): string {
  return paths.slice(0, 3).join(', ') + (paths.length > 3 ? ` (+${paths.length - 3} more)` : '');
}

/**
 * Filing-time warnings (AISDLC-1596): the new task's file set overlaps an open or queued task with
 * no dependency edge in either direction and no shared sequence group. Never refuses.
 */
export function filingOverlapWarnings(newTaskText: string, others: TaskFileFacts[]): string[] {
  const mine = parseTaskFileFacts(newTaskText);
  if (!mine || mine.files.length === 0) return [];
  const warnings: string[] = [];
  for (const o of others) {
    if (o.id.toLowerCase() === mine.id.toLowerCase()) continue;
    const linked =
      mine.dependencies.some((d) => d.toLowerCase() === o.id.toLowerCase()) ||
      o.dependencies.some((d) => d.toLowerCase() === mine.id.toLowerCase()) ||
      (mine.sequenceGroup !== undefined && mine.sequenceGroup === o.sequenceGroup);
    if (linked) continue;
    const paths = intersectPaths(mine.files, o.files);
    if (paths.length === 0) continue;
    warnings.push(
      `${mine.id} and ${o.id} both touch ${renderPaths(paths)} with no dependency or sequenceGroup between them; declare one so they do not run in parallel and conflict`,
    );
  }
  return warnings;
}

/** Facts of every open task (`backlog/tasks/*.md`, status not Done) under `root`. */
export function openTaskFacts(root: string): TaskFileFacts[] {
  const dir = path.join(root, 'backlog', 'tasks');
  if (!existsSync(dir)) return [];
  const out: TaskFileFacts[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.md')) continue;
    try {
      const text = readFileSync(path.join(dir, entry), 'utf8');
      if (/^status:\s*['"]?Done/im.test(text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '')) {
        continue;
      }
      const f = parseTaskFileFacts(text);
      if (f) out.push(f);
    } catch {
      /* skip */
    }
  }
  return out;
}
