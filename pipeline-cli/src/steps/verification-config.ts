/**
 * Load the per-repo `verification:` block (AISDLC-1263). Steps 5, 6, 10 and 11 read it here;
 * a missing or unreadable file keeps the pnpm defaults.
 *
 * @module steps/verification-config
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { strippedSessionEnv } from '../hierarchy/session-env.js';
import type { Runner } from '../runtime/exec.js';
import {
  VERIFICATION_CONFIG_PATH,
  detectVerificationDefaults,
  renderVerificationYaml,
  resolveVerification,
  type VerificationCommands,
} from './verify-defaults.js';

export { detectPackageManager, type PackageManager } from './verify-defaults.js';

export function loadVerification(projectRoot: string): VerificationCommands {
  if (!projectRoot) return resolveVerification(undefined);
  const file = join(projectRoot, VERIFICATION_CONFIG_PATH);
  if (!existsSync(file)) return resolveVerification(undefined);
  try {
    const doc = yamlLoad(readFileSync(file, 'utf8')) as { verification?: unknown } | null;
    return resolveVerification(doc?.verification);
  } catch {
    return resolveVerification(undefined);
  }
}

/** `manual`: nothing starts a full local test run by itself (AISDLC-1830, DEC-0713). */
export type FullRuns = 'automatic' | 'manual';

function fullRunsOf(yaml: string): FullRuns {
  try {
    const doc = yamlLoad(yaml) as { verification?: { fullRuns?: unknown } } | null;
    return doc?.verification?.fullRuns === 'manual' ? 'manual' : 'automatic';
  } catch {
    return 'automatic';
  }
}

/**
 * `verification.fullRuns` as `origin/main` has it, so a task branch cannot change its own scope.
 * When git cannot read `origin/main`, the checkout's file decides: `manual` there can only stop a
 * run, because every narrowed scope needs `origin/main` too.
 */
export async function loadFullRuns(runner: Runner, cwd: string): Promise<FullRuns> {
  const git = (args: string[]) =>
    runner('git', args, { cwd, allowFailure: true, env: strippedSessionEnv() }).catch(() => ({
      code: 1,
      stdout: '',
      stderr: '',
    }));
  const listed = await git(['ls-tree', '--name-only', 'origin/main', VERIFICATION_CONFIG_PATH]);
  if (listed.code === 0) {
    if (!listed.stdout.trim()) return 'automatic';
    const shown = await git(['show', `origin/main:${VERIFICATION_CONFIG_PATH}`]);
    if (shown.code === 0) return fullRunsOf(shown.stdout);
  }
  try {
    return fullRunsOf(readFileSync(join(cwd, VERIFICATION_CONFIG_PATH), 'utf8'));
  } catch {
    return 'automatic';
  }
}

/**
 * `init`: write the block with detected defaults (`package.json` -> pnpm, `pyproject.toml` ->
 * uv). Never overwrites an existing file; returns the repo-relative path when written.
 */
export function scaffoldVerification(projectDir: string): string | undefined {
  const file = join(projectDir, VERIFICATION_CONFIG_PATH);
  if (existsSync(file)) return undefined;
  const detected = detectVerificationDefaults(
    (f) => existsSync(join(projectDir, f)),
    (f) => {
      try {
        return readFileSync(join(projectDir, f), 'utf8');
      } catch {
        return undefined;
      }
    },
  );
  if (!detected) return undefined;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, renderVerificationYaml(detected), 'utf8');
  return VERIFICATION_CONFIG_PATH;
}
