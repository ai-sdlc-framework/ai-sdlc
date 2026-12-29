/**
 * A control service that came from a release archive (AISDLC-1848): the folder holds a Node runtime,
 * `control-service/`, `pipeline-cli/` and `service-release.json`. `service install` copies it to a
 * versioned folder in the user's data folder and the job runs from there, so the download can go.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** Written into the root of every release archive by `scripts/build-service-archive.mjs`. */
export const SERVICE_RELEASE_FILE = 'service-release.json';

export interface ServiceRelease {
  /** The folder that holds the archive's content. */
  root: string;
  version: string;
  platform: string;
  commit: string;
}

/** The marker of `dir`, or undefined when it has none that can be used in a folder name. */
function readRelease(dir: string): ServiceRelease | undefined {
  try {
    const m = JSON.parse(readFileSync(path.join(dir, SERVICE_RELEASE_FILE), 'utf-8')) as Record<
      string,
      unknown
    >;
    const { version, platform, commit } = m;
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
      return undefined;
    }
    return { root: dir, version, platform: String(platform), commit: String(commit) };
  } catch {
    return undefined;
  }
}

/** The release the running code is part of, found by walking up from `startDir`. */
export function findServiceRelease(
  startDir: string = path.dirname(fileURLToPath(import.meta.url)),
): ServiceRelease | undefined {
  for (let dir = path.resolve(startDir); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, SERVICE_RELEASE_FILE))) return readRelease(dir);
    if (path.dirname(dir) === dir) return undefined;
  }
}

/** `$XDG_DATA_HOME/ai-sdlc/service` when absolute, else `<home>/.local/share/ai-sdlc/service`. */
export function serviceDataDir(env: Record<string, string | undefined>, home: string): string {
  const xdg = env.XDG_DATA_HOME;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(home, '.local', 'share');
  return path.join(base, 'ai-sdlc', 'service');
}

/**
 * Puts the release at `<dataDir>/<version>`. A folder that already holds the same build is left as it
 * is; anything else there is replaced. The copy is made under a temporary name, so the versioned
 * folder is never half written. Symlinks stay relative: they must not point back into the download.
 */
export function placeServiceRelease(
  release: ServiceRelease,
  dataDir: string,
  /** Called before anything of an earlier copy is touched: Windows locks files in use. */
  beforeReplace: () => void = () => undefined,
): { root: string; copied: boolean } {
  const root = path.join(dataDir, release.version);
  const there = readRelease(root);
  if (
    path.resolve(release.root) === path.resolve(root) ||
    (there && there.commit === release.commit && there.platform === release.platform)
  ) {
    return { root, copied: false };
  }
  beforeReplace();
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const tmp = `${root}.${process.pid}.tmp`;
  rmSync(tmp, { recursive: true, force: true });
  cpSync(release.root, tmp, { recursive: true, verbatimSymlinks: true });
  // A process that was just ended can hold its files a moment longer on Windows.
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  renameSync(tmp, root);
  return { root, copied: true };
}
