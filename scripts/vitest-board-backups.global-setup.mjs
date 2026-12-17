/**
 * Vitest global setup (AISDLC-1647): fail the run when it created anything under the
 * real `~/.ai-sdlc/board-backups/`. A test that runs a dispatch tick must stub
 * `boardBackup` or pass a temp backup dir.
 *
 * Live hierarchies and test runs of other checkouts write to the same directory, so:
 * - a new entry is ignored when it names a directory of this checkout under another
 *   path hash (another checkout wrote it);
 * - changes inside an existing entry count only for this checkout's own package
 *   directories (no live hierarchy runs from one).
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const safeName = (dir) => path.basename(dir).replace(/[^A-Za-z0-9._-]/g, '_');

/** Mirrors `repoId` in pipeline-cli/src/dispatch/board-recovery.ts. */
export function repoId(dir) {
  const hash = createHash('sha1').update(path.resolve(dir)).digest('hex').slice(0, 8);
  return `${safeName(dir)}-${hash}`;
}

/**
 * The directories of this checkout: each immediate subdirectory, plus the root when it is
 * a linked worktree (a live hierarchy runs from a main checkout, never from a worktree).
 */
export function checkoutDirs(checkout = CHECKOUT) {
  const dirs = readdirSync(checkout, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => path.join(checkout, e.name));
  const git = path.join(checkout, '.git');
  if (existsSync(git) && statSync(git).isFile()) dirs.push(checkout);
  return dirs;
}

/** `<entry>` to `<file>:<mtime>` lines; empty when the root does not exist. */
export function snapshotBackups(root) {
  const snapshot = new Map();
  if (!existsSync(root)) return snapshot;
  for (const entry of readdirSync(root)) {
    const dir = path.join(root, entry);
    let files = [];
    try {
      files = readdirSync(dir).map((f) => `${f}:${statSync(path.join(dir, f)).mtimeMs}`);
    } catch {
      // not a directory, or removed while reading
    }
    snapshot.set(entry, files);
  }
  return snapshot;
}

/** The entries this run is answerable for that appeared or changed between two snapshots. */
export function createdByRun(before, after, dirs) {
  const own = new Set(dirs.map(repoId));
  const names = new Set([...dirs, CHECKOUT].map(safeName));
  return [...after.keys()].filter((entry) => {
    if (own.has(entry)) {
      const old = new Set(before.get(entry));
      return !before.has(entry) || after.get(entry).some((f) => !old.has(f));
    }
    return !before.has(entry) && !names.has(entry.replace(/-[0-9a-f]{8}$/, ''));
  });
}

export default function setup() {
  const root = path.join(homedir(), '.ai-sdlc', 'board-backups');
  const before = snapshotBackups(root);
  return () => {
    const leaked = createdByRun(before, snapshotBackups(root), checkoutDirs());
    if (leaked.length === 0) return;
    process.exitCode = 1;
    throw new Error(
      `tests wrote under the real ${root}: ${leaked.join(', ')}; stub boardBackup or pass a temp backup dir (AISDLC-1647)`,
    );
  };
}
