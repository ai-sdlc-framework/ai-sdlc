/**
 * The Vitest worker ceiling and test timeout of the shared preset. `vitest.shared.mjs` enforces
 * them and `resources.limits` reports them (AISDLC-1736). Plain JavaScript, because the preset is
 * loaded before any package is built.
 */
import { availableParallelism } from 'node:os';

export const VITEST_TEST_TIMEOUT_MS = 30_000;

/** min(4, ncpu / 2), overridable with AI_SDLC_VITEST_MAX_WORKERS. */
export function resolveMaxWorkers(env = process.env, ncpu = availableParallelism()) {
  const raw = env.AI_SDLC_VITEST_MAX_WORKERS;
  if (raw !== undefined && /^[1-9][0-9]*$/.test(raw.trim())) return Number(raw.trim());
  return Math.max(1, Math.min(4, Math.floor(ncpu / 2)));
}
