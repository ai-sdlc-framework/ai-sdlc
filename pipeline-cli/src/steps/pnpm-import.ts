/**
 * The `package-import-method` of worktree installs (AISDLC-1646): `clone` where
 * the filesystem can clone from the pnpm store, `hardlink` otherwise. Never
 * `auto` or `clone-or-copy`, which fall back to full copies without saying so.
 *
 * @module steps/pnpm-import
 */

import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type ImportMethod = 'clone' | 'hardlink';

export interface ImportProbe {
  platform: NodeJS.Platform;
  /** The pnpm store directory seen from `cwd`; null when pnpm cannot say. */
  storeDir: (cwd: string) => string | null;
  /** Both paths are on one volume. */
  sameDevice: (a: string, b: string) => boolean;
  /** The filesystem holding `dir` can clone files. */
  canClone: (dir: string, platform: NodeJS.Platform) => boolean;
  warn: (msg: string) => void;
}

/** The type of the mount holding `dir`, from `mount` output (macOS). */
export function mountType(mountOutput: string, dir: string): string | null {
  let best: { at: string; type: string } | null = null;
  for (const line of mountOutput.split('\n')) {
    const m = /^.+? on (.+) \(([^,)]+)/.exec(line);
    if (!m) continue;
    const at = m[1]!;
    const inside = at === '/' || dir === at || dir.startsWith(`${at}/`);
    if (inside && (!best || at.length > best.at.length)) best = { at, type: m[2]! };
  }
  return best?.type ?? null;
}

/** macOS: APFS. Elsewhere: a forced reflink copy of a scratch file succeeds. */
function canCloneOn(dir: string, platform: NodeJS.Platform): boolean {
  try {
    if (platform === 'darwin') {
      return mountType(execFileSync('/sbin/mount', { encoding: 'utf8' }), dir) === 'apfs';
    }
    const tmp = mkdtempSync(join(dir, '.clone-probe-'));
    try {
      writeFileSync(join(tmp, 'a'), 'x');
      copyFileSync(join(tmp, 'a'), join(tmp, 'b'), constants.COPYFILE_FICLONE_FORCE);
      return true;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  } catch {
    return false;
  }
}

export const defaultImportProbe: ImportProbe = {
  platform: process.platform,
  storeDir: (cwd) => {
    try {
      const out = execFileSync('pnpm', ['store', 'path'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 30_000,
      }).trim();
      return out === '' ? null : out;
    } catch {
      return null;
    }
  },
  sameDevice: (a, b) => {
    try {
      return statSync(a).dev === statSync(b).dev;
    } catch {
      return false;
    }
  },
  canClone: canCloneOn,
  warn: (m) => console.warn(m),
};

export function resolveImportMethod(
  worktreePath: string,
  probe: ImportProbe = defaultImportProbe,
): ImportMethod {
  const store = probe.storeDir(worktreePath);
  if (store !== null && !probe.sameDevice(store, worktreePath)) {
    probe.warn(
      `[pnpm-import] the pnpm store ${store} is on another volume than ${worktreePath}: the install makes full copies`,
    );
    return 'hardlink';
  }
  return probe.canClone(worktreePath, probe.platform) ? 'clone' : 'hardlink';
}
