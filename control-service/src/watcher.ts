import { watch, existsSync, readFileSync, statSync, type FSWatcher } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { EventSource } from '@ai-sdlc/control-contract';

export interface WatchTarget {
  source: EventSource;
  dir: string;
  /** Whether a change of this path (relative to `dir`) counts; default: every path. */
  accepts?: (relPath: string) => boolean;
  /** Its changes reach `onDirty` only: no event is made of them. */
  silent?: boolean;
}

/** Opens a recursive watcher on `dir`; `listener` gets the changed path relative to it. */
export type WatchDirectory = (
  dir: string,
  listener: (event: string, name: string | Buffer | null) => void,
) => Pick<FSWatcher, 'on' | 'close'>;

const watchDirectory: WatchDirectory = (dir, listener) =>
  watch(dir, { recursive: true, persistent: false }, listener);

export interface WatcherOptions {
  targets: WatchTarget[];
  /** Called once per burst of changes under a source. */
  onChange: (source: EventSource) => void;
  /** Called at every accepted notification, before the burst closes (cache invalidation). */
  onDirty?: (source: EventSource) => void;
  /** Quiet time that closes a burst. Default {@link DEFAULT_DEBOUNCE_MS} of the source. */
  debounceMs?: number;
  /** How often a missing directory is looked for. */
  retryMs?: number;
  /** Replaces the file system watcher (tests). */
  watch?: WatchDirectory;
}

export interface Watcher {
  /** Whether every directory of `source` is watched now. */
  watching(source: EventSource): boolean;
  close(): void;
}

export const DEFAULT_DEBOUNCE_MS: Record<EventSource, number> = {
  board: 300,
  decisions: 100,
  orchestrator: 100,
};

/** A file larger than this is compared by size and time, not by content. */
const MAX_HASHED_BYTES = 1024 * 1024;

/** What a path holds now; equal signatures mean a rewrite changed nothing. */
function signature(file: string): string {
  try {
    const s = statSync(file);
    if (s.isDirectory()) return 'dir';
    // Reading a FIFO would block the event loop and a device never ends: neither is opened.
    if (!s.isFile()) return `other:${s.mtimeMs}`;
    if (s.size > MAX_HASHED_BYTES) return `${s.size}:${s.mtimeMs}`;
    return createHash('sha1').update(readFileSync(file)).digest('base64');
  } catch {
    return 'gone';
  }
}

/**
 * Watches directories and reports which source changed, never what changed. A change counts when
 * its target accepts the path and the path's content differs from what was last seen there. A burst
 * under one source (an editor write is several notifications) becomes one call, made at the latest
 * two debounce times after the burst began, so steady writing cannot hold it back. A directory
 * that does not exist yet is looked for until it appears; its appearance counts as a change. The
 * watcher only reads: it creates no directory and no file.
 */
export function startWatcher(opts: WatcherOptions): Watcher {
  const retryMs = opts.retryMs ?? 1000;
  const open = opts.watch ?? watchDirectory;
  const watchers = new Map<string, ReturnType<WatchDirectory>>();
  const timers = new Map<EventSource, { timer: NodeJS.Timeout; deadline: number }>();
  const retries = new Map<string, NodeJS.Timeout>();
  const seen = new Map<string, string>();
  let closed = false;

  function notify({ source, silent }: WatchTarget): void {
    if (closed) return;
    opts.onDirty?.(source);
    if (silent) return;
    const wait = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS[source];
    const pending = timers.get(source);
    clearTimeout(pending?.timer);
    const deadline = pending?.deadline ?? performance.now() + wait * 2;
    const timer = setTimeout(
      () => {
        timers.delete(source);
        if (!closed) opts.onChange(source);
      },
      Math.max(0, Math.min(wait, deadline - performance.now())),
    );
    timers.set(source, { timer, deadline });
  }

  function changed(target: WatchTarget, dir: string, relPath: string | null): void {
    if (closed) return;
    if (relPath !== null) {
      if (target.accepts && !target.accepts(relPath)) return;
      const file = path.join(dir, relPath);
      const now = signature(file);
      // A file that changed and changed back before this notification reads as unchanged, yet
      // what was read in between is stale: caches are dropped, only the event is left out.
      if (seen.get(file) === now) return void opts.onDirty?.(target.source);
      seen.set(file, now);
    }
    notify(target);
  }

  function attach(target: WatchTarget, announce: boolean): void {
    if (closed) return;
    const key = path.resolve(target.dir);
    const later = (again: boolean): void => {
      const timer = setTimeout(() => {
        retries.delete(key);
        attach(target, again);
      }, retryMs);
      timer.unref();
      retries.set(key, timer);
    };
    if (!existsSync(key)) return later(true);
    try {
      const w = open(key, (_event, name) =>
        changed(target, key, name === null ? null : String(name)),
      );
      w.on('error', () => {
        w.close();
        watchers.delete(key);
        attach(target, true);
      });
      watchers.set(key, w);
      if (announce) notify(target);
    } catch {
      later(announce);
    }
  }

  for (const t of opts.targets) attach(t, false);

  return {
    watching(source) {
      return opts.targets
        .filter((t) => t.source === source && !t.silent)
        .every((t) => watchers.has(path.resolve(t.dir)));
    },
    close() {
      closed = true;
      for (const w of watchers.values()) w.close();
      for (const t of timers.values()) clearTimeout(t.timer);
      for (const t of retries.values()) clearTimeout(t);
      watchers.clear();
      timers.clear();
      retries.clear();
      seen.clear();
    },
  };
}
