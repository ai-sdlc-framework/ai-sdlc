/**
 * Keeps the files backend's retrieval index current (AISDLC-1925). `rebuildIndex` stores a
 * fingerprint of the files it indexed; a query compares it with the files now and, when the
 * index is missing or behind, starts `cli-context index` detached. Nothing here waits for
 * the rebuild, so a hook deadline is never spent on it.
 */
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { now } from '../../clock.js';
import { resolveCatalogRoot } from '../../decisions/catalog-root.js';
import { DEFAULT_KNOWLEDGE_BACKEND, loadKnowledgeConfig, loadRetrievalConfig } from '../config.js';

export type IndexState = 'current' | 'behind' | 'missing';

/** Held while a rebuild runs, and kept after a failed one; `.ai-sdlc/state/` is git-ignored. */
export const INDEX_LOCK_PATH = '.ai-sdlc/state/knowledge-index.lock';
/** A lock younger than this stops another launch, so a failing rebuild is retried at this pace. */
const LOCK_TTL_MS = 60_000;
/** The row of the index's `meta` table that holds the fingerprint. */
export const SOURCES_META_KEY = 'sources';

const CLI_BIN = fileURLToPath(new URL('../../../bin/cli-context.mjs', import.meta.url));

const abs = (root: string, p: string): string => (isAbsolute(p) ? p : join(root, p));

/** `path size mtime` of every file under `path`; nothing when it does not exist. */
function stamps(path: string, out: string[]): void {
  const st = statSync(path, { throwIfNoEntry: false });
  if (!st) return;
  if (!st.isDirectory()) {
    out.push(`${path} ${st.size} ${st.mtimeMs}`);
    return;
  }
  for (const name of readdirSync(path).sort()) {
    if (!name.startsWith('.')) stamps(join(path, name), out);
  }
}

/** Fingerprint of everything `rebuildIndex` reads; `files` counts the source files. */
export function sourceFingerprint(projectRoot: string): { hash: string; files: number } {
  const k = loadKnowledgeConfig(projectRoot);
  const decisions = join(resolveCatalogRoot(projectRoot), '.ai-sdlc', '_decisions');
  const out: string[] = [];
  for (const root of [k.trackedRoot, k.protectedRoot, k.dataRoomRoot]) {
    if (root) stamps(abs(projectRoot, root), out);
  }
  stamps(join(decisions, 'events'), out);
  stamps(join(decisions, 'events.jsonl'), out);
  const hash = createHash('sha256')
    .update([loadRetrievalConfig(projectRoot).embedder, ...out].join('\n'))
    .digest('hex');
  return { hash, files: out.length };
}

function storedFingerprint(indexPath: string): string | null {
  try {
    const db = new Database(indexPath, { readonly: true, fileMustExist: true });
    try {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(SOURCES_META_KEY) as
        { value: string } | undefined;
      return row?.value ?? null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** With nothing to index and no index file, there is nothing to be behind. */
export function indexState(projectRoot: string): IndexState {
  const indexPath = abs(projectRoot, loadRetrievalConfig(projectRoot).indexPath);
  const { hash, files } = sourceFingerprint(projectRoot);
  if (!existsSync(indexPath)) return files === 0 ? 'current' : 'missing';
  return storedFingerprint(indexPath) === hash ? 'current' : 'behind';
}

export interface RefreshResult {
  state: IndexState;
  /** A detached rebuild was started by this call. */
  started: boolean;
  /** Why the last rebuild failed, when it did. */
  lastError?: string;
}

export type Launch = (args: string[], cwd: string) => void;

const launchDetached: Launch = (args, cwd) => {
  const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', cwd });
  child.on('error', () => {});
  child.unref();
};

/**
 * Start a detached rebuild when the index of a `files` backend is missing or behind. Returns
 * null for another backend or adapter. Never throws: a failure here blocks no query.
 */
export function refreshIndexIfBehind(
  projectRoot: string,
  launch: Launch = launchDetached,
): RefreshResult | null {
  try {
    if (loadKnowledgeConfig(projectRoot).backend !== DEFAULT_KNOWLEDGE_BACKEND) return null;
    if (loadRetrievalConfig(projectRoot).adapter !== 'sqlite') return null;
    const state = indexState(projectRoot);
    if (state === 'current') return { state, started: false };
    const lock = join(projectRoot, INDEX_LOCK_PATH);
    let lastError: string | undefined;
    const held = statSync(lock, { throwIfNoEntry: false });
    if (held) {
      lastError = readFileSync(lock, 'utf-8') || undefined;
      if (now().getTime() - held.mtimeMs < LOCK_TTL_MS) return { state, started: false, lastError };
      rmSync(lock, { force: true });
    }
    mkdirSync(dirname(lock), { recursive: true });
    // `wx`: of two sessions arriving together only one launches.
    writeFileSync(lock, '', { flag: 'wx' });
    launch([CLI_BIN, 'index', '--project-dir', projectRoot], projectRoot);
    return { state, started: true, lastError };
  } catch {
    return null;
  }
}

/** Release the lock after a rebuild; a failure keeps it, holding the error. */
export function recordRebuildOutcome(projectRoot: string, error?: string): void {
  try {
    const lock = join(projectRoot, INDEX_LOCK_PATH);
    if (error === undefined) {
      rmSync(lock, { force: true });
      return;
    }
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, error);
  } catch {
    // the lock is bookkeeping only
  }
}
