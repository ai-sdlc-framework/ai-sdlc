/**
 * Everything in a memory folder that is not a note or the index (AISDLC-1977):
 * the `archive/` folder and any other file or subfolder. `run` and `recover`
 * copy it into their output; `apply` brings in what changed live since then.
 *
 * @module memory-dream/other-files
 */

import { createHash } from 'node:crypto';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  rmdirSync,
  statSync,
  symlinkSync,
  type Stats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { INDEX_FILE } from './notes.js';

const DIR = 'dir';

function statOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** `dir`, `link:<target>` or the content hash; null when nothing is there. */
function entryId(path: string): string | null {
  const st = statOrNull(path);
  if (!st) return null;
  if (st.isDirectory()) return DIR;
  if (st.isSymbolicLink()) return `link:${readlinkSync(path)}`;
  return st.isFile() ? createHash('sha256').update(readFileSync(path)).digest('hex') : null;
}

function topLevelNames(dir: string): string[] {
  return readdirSync(dir).filter(
    (name) => name !== INDEX_FILE && !(name.endsWith('.md') && statSync(join(dir, name)).isFile()),
  );
}

/** False when a folder above `rel` is a link (or missing), so `rel` may lie outside `root`. */
export function hasRealParents(root: string, rel: string): boolean {
  const parts = rel.split('/').slice(0, -1);
  return parts.every((_, i) => statOrNull(join(root, ...parts.slice(0, i + 1)))?.isDirectory());
}

/** Relative path (`/` separated) -> entry id, every folder before its content. */
export function snapshotOtherFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (rel: string): void => {
    const id = entryId(join(dir, rel));
    if (id === null) return;
    out[rel] = id;
    if (id === DIR) for (const n of readdirSync(join(dir, rel)).sort()) visit(`${rel}/${n}`);
  };
  for (const name of topLevelNames(dir).sort()) visit(name);
  return out;
}

/** Copies the other files into an output folder. Entries the output already has win. */
export function copyOtherFiles(inputDir: string, outputDir: string): void {
  for (const name of topLevelNames(inputDir)) {
    cpSync(join(inputDir, name), join(outputDir, name), {
      recursive: true,
      force: false,
      errorOnExist: false,
      verbatimSymlinks: true,
    });
  }
}

/**
 * Brings the output up to date with the live folder: entries created or changed
 * live since `recorded` are copied over, and entries deleted live are removed
 * unless the output holds different content. Without `recorded` (older meta
 * file) every live entry wins and nothing is removed. Returns the copied paths.
 */
export function mergeOtherFiles(
  liveDir: string,
  outputDir: string,
  recorded: Record<string, string> | undefined,
): string[] {
  const live = snapshotOtherFiles(liveDir);
  const copied: string[] = [];
  for (const [rel, id] of Object.entries(live)) {
    const dest = join(outputDir, rel);
    const have = entryId(dest);
    if (recorded?.[rel] === id || have === id) continue;
    if (have !== null) rmSync(dest, { recursive: true, force: true });
    if (id === DIR) {
      mkdirSync(dest, { recursive: true });
    } else {
      mkdirSync(dirname(dest), { recursive: true });
      // cpSync without `recursive` refuses a link that points at a folder.
      if (id.startsWith('link:')) symlinkSync(readlinkSync(join(liveDir, rel)), dest);
      else cpSync(join(liveDir, rel), dest);
    }
    copied.push(rel);
  }
  // Deepest first, so a deleted folder is empty by the time it is reached.
  for (const [rel, id] of Object.entries(recorded ?? {}).reverse()) {
    const dest = join(outputDir, rel);
    // Never remove through a link: the file behind it is not the output's.
    if (rel in live || !hasRealParents(outputDir, rel) || entryId(dest) !== id) continue;
    if (id !== DIR) rmSync(dest);
    else if (readdirSync(dest).length === 0) rmdirSync(dest);
  }
  return copied;
}
