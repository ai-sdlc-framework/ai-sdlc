/**
 * Backlog file walker React hook. The pure reader lives in `../../backlog/reader.ts`
 * (AISDLC-1557); it is re-exported here for the terminal UI until that is deleted.
 */

import { useEffect, useRef, useState } from 'react';

import {
  readBacklogTasks,
  type BacklogTask,
  type ReadBacklogTasksOpts,
  type ReadBacklogTasksResult,
} from '../../backlog/reader.js';
import type { SourceState } from '../../quality/source-types.js';

export { parseTaskFrontmatter, readBacklogTasks } from '../../backlog/reader.js';
export type { BacklogTask, ReadBacklogTasksOpts, ReadBacklogTasksResult };

/** Default poll cadence (30s per RFC §6.2). */
export const BACKLOG_WALKER_POLL_INTERVAL_MS = 30_000;

export interface UseBacklogTasksOpts extends ReadBacklogTasksOpts {
  /** Polling cadence in ms. Defaults `BACKLOG_WALKER_POLL_INTERVAL_MS` (30s). */
  intervalMs?: number;
  /** Inject walker (tests). Defaults `readBacklogTasks`. */
  walker?: (opts: ReadBacklogTasksOpts) => ReadBacklogTasksResult;
  /** Inject clock for `lastFetched`. Defaults `() => new Date()`. */
  clock?: () => Date;
}

/**
 * React hook — walks `backlog/tasks/` + `backlog/completed/` every 30s.
 *
 * Returns `{data, error, lastFetched}`:
 *  - `data` is the merged sorted task list.
 *  - `error` is null on success; sentinel when the top-level `backlog/`
 *    dir is missing or unreadable.
 *  - `lastFetched` updates on every refresh (success OR error).
 */
export function useBacklogTasks(opts: UseBacklogTasksOpts = {}): SourceState<BacklogTask[]> {
  const intervalMs = opts.intervalMs ?? BACKLOG_WALKER_POLL_INTERVAL_MS;
  const walker = opts.walker ?? readBacklogTasks;
  const clock = opts.clock ?? ((): Date => new Date());

  const walkerRef = useRef(walker);
  walkerRef.current = walker;
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const optsRef = useRef<ReadBacklogTasksOpts>(opts);
  optsRef.current = opts;

  const [state, setState] = useState<SourceState<BacklogTask[]>>({
    data: [],
    error: null,
    lastFetched: null,
  });

  useEffect(() => {
    let cancelled = false;
    const tick = (): void => {
      const result = walkerRef.current(optsRef.current);
      if (cancelled) return;
      setState({
        data: result.tasks,
        error: result.error,
        lastFetched: clockRef.current(),
      });
    };
    tick();
    const handle = setInterval(tick, intervalMs);
    return (): void => {
      cancelled = true;
      clearInterval(handle);
    };
  }, [intervalMs]);

  return state;
}
