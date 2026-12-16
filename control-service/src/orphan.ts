import { existsSync } from 'node:fs';

export interface ServedPaths {
  project?: string;
  registry?: string;
}

/** True when nothing the service was started for is left on disk. */
export function isOrphaned(paths: ServedPaths): boolean {
  const given = [paths.project, paths.registry].filter((p): p is string => p !== undefined);
  return given.length > 0 && !given.some((p) => existsSync(p));
}

/**
 * Calls `onOrphaned` once when the project folder and the registry the service was started with are
 * gone at two checks in a row. A service left behind by a removed worktree or temporary project
 * would otherwise run, and use CPU, until someone kills it (AISDLC-1638). Returns the stop.
 */
export function watchForOrphaning(
  paths: ServedPaths,
  onOrphaned: () => void,
  everyMs = 5000,
): () => void {
  let missed = 0;
  const timer = setInterval(() => {
    missed = isOrphaned(paths) ? missed + 1 : 0;
    if (missed < 2) return;
    clearInterval(timer);
    onOrphaned();
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
