/**
 * `memory-dream apply` and `undo` (AISDLC-729).
 *
 * Apply swaps the reviewed output folder in for the live folder, keeps the
 * previous versions (at least three), carries over what sessions added or
 * changed while the dream ran (notes, index lines and other files), and takes
 * a lock so two applies cannot interleave. Undo swaps the newest previous version back in.
 *
 * @module memory-dream/apply
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { now } from '../clock.js';
import { metaPathFor, type RunMeta } from './run.js';
import {
  INDEX_FILE,
  type MemoryFolder,
  type Note,
  formatIndexLine,
  parseIndex,
  parseNote,
  readMemoryFolder,
} from './notes.js';
import { hasRealParents, mergeOtherFiles } from './other-files.js';

export const MIN_KEEP = 3;

export interface ApplyResult {
  liveDir: string;
  previousVersion: string;
  /** Notes and other paths taken from the live folder instead of the output. */
  carriedOver: string[];
  pruned: string[];
}

export interface UndoResult {
  liveDir: string;
  restoredFrom: string;
  currentSavedAs: string;
}

export const versionsDirFor = (liveDir: string): string => `${liveDir}.dream-versions`;
const lockPathFor = (liveDir: string): string => `${liveDir}.dream.lock`;

async function withLock<T>(liveDir: string, fn: () => Promise<T>): Promise<T> {
  const lock = lockPathFor(liveDir);
  try {
    writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(
        `another apply or undo is running (lock ${lock}); remove it only if no such process exists`,
        { cause: e },
      );
    }
    throw e;
  }
  try {
    return await fn();
  } finally {
    unlinkSync(lock);
  }
}

function stamp(now: Date): string {
  return `v-${now.toISOString().replace(/[-:.]/g, '').replace('T', '-').replace('Z', '')}`;
}

function listVersions(liveDir: string): string[] {
  const dir = versionsDirFor(liveDir);
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.startsWith('v-'))
        .sort()
    : [];
}

function prune(liveDir: string, keep: number): string[] {
  const all = listVersions(liveDir);
  const drop = all.slice(0, Math.max(0, all.length - Math.max(keep, MIN_KEEP)));
  for (const v of drop) rmSync(join(versionsDirFor(liveDir), v), { recursive: true, force: true });
  return drop;
}

/** Swaps `incoming` in for `liveDir`, saving the old live folder as a version. */
function swap(liveDir: string, incoming: string, now: Date): string {
  const versions = versionsDirFor(liveDir);
  mkdirSync(versions, { recursive: true });
  let saved = join(versions, stamp(now));
  for (let n = 1; existsSync(saved); n++) {
    saved = join(versions, `${stamp(now)}-${String(n).padStart(2, '0')}`);
  }
  renameSync(liveDir, saved);
  try {
    renameSync(incoming, liveDir);
  } catch (e) {
    renameSync(saved, liveDir);
    throw e;
  }
  return saved;
}

/**
 * Puts live index lines written since the run into the output index, once per
 * file, and adds a line for every carried note the output does not index.
 */
function mergeIndex(
  outputDir: string,
  live: MemoryFolder,
  changed: Note[],
  recorded: string[] | undefined,
): void {
  const path = join(outputDir, INDEX_FILE);
  const text = existsSync(path) ? readFileSync(path, 'utf-8') : '';
  const before = new Set(recorded);
  const edited = new Map(
    (recorded ? live.index : []).filter((e) => !before.has(e.line)).map((e) => [e.file, e.line]),
  );
  const indexed = new Set<string>();
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    const file = parseIndex(line)[0]?.file;
    const replacement = file === undefined ? undefined : edited.get(file);
    if (replacement === undefined) lines.push(line);
    else if (!indexed.has(file as string)) lines.push(replacement);
    if (file !== undefined) indexed.add(file);
  }
  const extra = new Map([...edited].filter(([file]) => existsSync(join(outputDir, file))));
  const liveLines = new Map(live.index.map((e) => [e.file, e.line]));
  for (const n of changed) {
    extra.set(
      n.file,
      liveLines.get(n.file) ??
        formatIndexLine(parseNote(n.file, n.raw).name, n.file, n.description),
    );
  }
  const added = [...extra].filter(([file]) => !indexed.has(file)).map(([, line]) => line);
  let next = lines.join('\n');
  if (added.length > 0) {
    if (next !== '' && !next.endsWith('\n')) next += '\n';
    next += `${added.join('\n')}\n`;
  }
  if (next !== text) writeFileSync(path, next);
}

/** Runs inside the dream lock right after a swap (apply or undo), for example a re-ingest. */
export type AfterSwap = (liveDir: string) => void | Promise<void>;

export async function applyDream(opts: {
  outputDir: string;
  keep?: number;
  now?: Date;
  afterSwap?: AfterSwap;
}): Promise<ApplyResult> {
  const at = opts.now ?? now();
  const metaPath = metaPathFor(opts.outputDir);
  if (!existsSync(opts.outputDir) || !existsSync(metaPath)) {
    throw new Error(`not a dream output folder (or already applied): ${opts.outputDir}`);
  }
  const meta = JSON.parse(readFileSync(metaPath, 'utf-8')) as RunMeta;
  const liveDir = meta.inputDir;
  return withLock(liveDir, async () => {
    const live = readMemoryFolder(liveDir);
    const changed = live.notes.filter((n) => meta.snapshot[n.file] !== n.hash);
    for (const n of changed) {
      writeFileSync(join(opts.outputDir, n.file), n.raw);
      if (hasRealParents(opts.outputDir, `archive/${n.file}`)) {
        rmSync(join(opts.outputDir, 'archive', n.file), { force: true });
      }
    }
    // After the notes: an archive copy that changed live is brought back.
    const files = mergeOtherFiles(liveDir, opts.outputDir, meta.files);
    mergeIndex(opts.outputDir, live, changed, meta.indexLines);
    const saved = swap(liveDir, opts.outputDir, at);
    await opts.afterSwap?.(liveDir);
    const pruned = prune(liveDir, opts.keep ?? MIN_KEEP);
    return {
      liveDir,
      previousVersion: saved,
      carriedOver: [...changed.map((n) => n.file), ...files],
      pruned,
    };
  });
}

export async function undoDream(opts: {
  liveDir: string;
  now?: Date;
  afterSwap?: AfterSwap;
}): Promise<UndoResult> {
  const at = opts.now ?? now();
  return withLock(opts.liveDir, async () => {
    const versions = listVersions(opts.liveDir);
    const latest = versions[versions.length - 1];
    if (!latest) throw new Error(`no previous version to restore for ${opts.liveDir}`);
    const from = join(versionsDirFor(opts.liveDir), latest);
    const savedAs = swap(opts.liveDir, from, at);
    await opts.afterSwap?.(opts.liveDir);
    return { liveDir: opts.liveDir, restoredFrom: from, currentSavedAs: savedAs };
  });
}
