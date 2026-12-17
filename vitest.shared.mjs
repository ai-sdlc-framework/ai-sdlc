/**
 * Shared vitest preset (AISDLC-681). Imported by every workspace package's
 * vitest.config.ts so the worker policy is defined once:
 *
 * - `pool: 'forks'` (child processes, so a parent-death watchdog can run in
 *   each worker),
 * - a workspace-wide worker ceiling of min(4, ncpu / 2), overridable with
 *   AI_SDLC_VITEST_MAX_WORKERS,
 * - a setup file that makes each worker exit once its parent is gone.
 */
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

export function resolveMaxWorkers(env = process.env, ncpu = availableParallelism()) {
  const raw = env.AI_SDLC_VITEST_MAX_WORKERS;
  if (raw !== undefined && /^[1-9][0-9]*$/.test(raw.trim())) return Number(raw.trim());
  return Math.max(1, Math.min(4, Math.floor(ncpu / 2)));
}

export const sharedTestConfig = {
  pool: 'forks',
  maxWorkers: resolveMaxWorkers(),
  // AISDLC-1088: generous ceiling so contention never fails an untouched file;
  // tests themselves should stay under 2 s (use fake timers, not real waits).
  testTimeout: 30000,
  hookTimeout: 30000,
  // AISDLC-1647: fails the run when it created anything under ~/.ai-sdlc/board-backups.
  globalSetup: [
    fileURLToPath(new URL('./scripts/vitest-board-backups.global-setup.mjs', import.meta.url)),
  ],
  setupFiles: [
    // Incident 2026-10-30: strip inherited GIT_DIR & co. before any test shells out to git.
    fileURLToPath(new URL('./vitest.git-env.setup.mjs', import.meta.url)),
    fileURLToPath(new URL('./vitest.hierarchy-env.setup.mjs', import.meta.url)),
    fileURLToPath(new URL('./vitest.parent-watch.setup.mjs', import.meta.url)),
  ],
};
