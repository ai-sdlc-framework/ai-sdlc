import type { CallName, EventSource } from '@ai-sdlc/control-contract';
import { now } from './clock.js';

/**
 * The reads answered from the watched directories alone (plus task files, covered by the age
 * limit). A call that reads tmux, git or the home directory is never listed. One input is not
 * watched: the file-overlap hold of `hierarchy.boardItems` also depends on the diffs of inflight
 * worktrees, so `held` and `heldReason` can lag by up to {@link MAX_CACHED_MS}.
 */
const CACHED: ReadonlySet<CallName> = new Set<CallName>([
  'hierarchy.boardItems',
  'hierarchy.boardCounts',
  'hierarchy.heldPrs',
  'hierarchy.escalations',
  'decisions.list',
]);

/** An answer older than this is read again: a cool-down or a hold can end with no file change. */
export const MAX_CACHED_MS = 5 * 60_000;
const MAX_ENTRIES = 64;

/**
 * The answers of one project's board reads, kept until the watcher reports a change. The app reads
 * every project again at every event, so a project that did not change costs nothing.
 */
export function createReadCache(clock: () => number = () => now().getTime()) {
  const entries = new Map<string, { at: number; value: unknown }>();
  return {
    read(call: CallName, params: unknown, load: () => unknown): unknown {
      if (!CACHED.has(call)) return load();
      const key = `${call}\0${JSON.stringify(params)}`;
      const hit = entries.get(key);
      if (hit && clock() - hit.at < MAX_CACHED_MS) return hit.value;
      const value = load();
      if (entries.size >= MAX_ENTRIES) entries.clear();
      entries.set(key, { at: clock(), value });
      return value;
    },
    /**
     * Forgets the answers a change under `source` can alter (all of them with no source). No
     * cached call reads the orchestrator event files.
     */
    clear(source?: EventSource): void {
      if (source === 'orchestrator') return;
      for (const key of entries.keys()) {
        if (source === undefined || key.startsWith('decisions.') === (source === 'decisions')) {
          entries.delete(key);
        }
      }
    },
  };
}

export type ReadCache = ReturnType<typeof createReadCache>;
