import { watch, existsSync, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { EventSource } from '@ai-sdlc/control-contract';

export interface WatchTarget {
  source: EventSource;
  dir: string;
}

export interface WatcherOptions {
  targets: WatchTarget[];
  /** Called once per burst of changes under a source. */
  onChange: (source: EventSource) => void;
  /** Quiet time that closes a burst. */
  debounceMs?: number;
  /** How often a missing directory is looked for. */
  retryMs?: number;
}

export interface Watcher {
  close(): void;
}

/**
 * Watches directories and reports which source changed, never what changed. A burst of file
 * system notifications under one source (an editor write is several) becomes one call. A directory
 * that does not exist yet is looked for until it appears; its appearance counts as a change. The
 * watcher only reads: it creates no directory and no file.
 */
export function startWatcher(opts: WatcherOptions): Watcher {
  const debounceMs = opts.debounceMs ?? 100;
  const retryMs = opts.retryMs ?? 1000;
  const watchers = new Map<string, FSWatcher>();
  const timers = new Map<string, NodeJS.Timeout>();
  const retries = new Map<string, NodeJS.Timeout>();
  let closed = false;

  function notify(source: EventSource): void {
    if (closed) return;
    const key = `notify:${source}`;
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        if (!closed) opts.onChange(source);
      }, debounceMs),
    );
  }

  function attach(target: WatchTarget, announce: boolean): void {
    if (closed) return;
    const key = path.resolve(target.dir);
    if (!existsSync(key)) {
      const timer = setTimeout(() => {
        retries.delete(key);
        attach(target, true);
      }, retryMs);
      timer.unref();
      retries.set(key, timer);
      return;
    }
    try {
      const w = watch(key, { recursive: true, persistent: false }, () => notify(target.source));
      w.on('error', () => {
        w.close();
        watchers.delete(key);
        attach(target, true);
      });
      watchers.set(key, w);
      if (announce) notify(target.source);
    } catch {
      const timer = setTimeout(() => {
        retries.delete(key);
        attach(target, announce);
      }, retryMs);
      timer.unref();
      retries.set(key, timer);
    }
  }

  for (const t of opts.targets) attach(t, false);

  return {
    close() {
      closed = true;
      for (const w of watchers.values()) w.close();
      for (const t of [...timers.values(), ...retries.values()]) clearTimeout(t);
      watchers.clear();
      timers.clear();
      retries.clear();
    },
  };
}
