import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { controlConfigDir, userHome } from '@ai-sdlc/pipeline-cli/control-registry';

/** The user's configuration directory for the service; the same rule as the CLI's. */
export function defaultConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  home?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return controlConfigDir(env, home ?? userHome(env, platform), platform);
}

/** Where the service writes its token. */
export function defaultTokenFile(configDir: string = defaultConfigDir()): string {
  return path.join(configDir, 'control-service.token');
}

/** A new token: 32 random bytes, URL-safe. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Runs a Windows system program and returns what it printed. */
export type RunProgram = (program: string, args: string[]) => string;

const runProgram: RunProgram = (program, args) =>
  execFileSync(program, args, { encoding: 'utf8', windowsHide: true });

/**
 * Windows ignores the file mode: replaces the access list of `file` with one that grants the current
 * user, the system and the administrators, and inherits nothing.
 */
export function restrictToOwner(
  file: string,
  run: RunProgram = runProgram,
  env: NodeJS.ProcessEnv = process.env,
): void {
  // By full path: a Unix `whoami` may come first on the PATH.
  const system = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32');
  const who = run(path.win32.join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh']);
  const sid = /"(S-1-[0-9-]+)"/.exec(who)?.[1];
  if (!sid) throw new Error('the account of the service could not be read');
  run(path.win32.join(system, 'icacls.exe'), [
    file,
    '/inheritance:r',
    '/grant:r',
    ...[sid, 'S-1-5-18', 'S-1-5-32-544'].map((s) => `*${s}:F`),
  ]);
}

/**
 * Writes `token` to `file` so that only the user can read it: the directory is 0700, the file is
 * created 0600 under a temporary name and renamed into place, so no reader sees a wider mode. On
 * Windows the access list is set while the file is still empty.
 */
export function writeTokenFile(
  file: string,
  token: string,
  platform: NodeJS.Platform = process.platform,
  restrict: (file: string) => void = restrictToOwner,
): void {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
  if (platform === 'win32') {
    writeFileSync(tmp, '', { flag: 'w' });
    try {
      restrict(tmp);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }
  writeFileSync(tmp, `${token}\n`, { mode: 0o600, flag: 'w' });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

/** Constant-time comparison: both sides are hashed to one length first, so length does not leak. */
export function tokenMatches(presented: string | undefined, expected: string): boolean {
  if (presented === undefined) return false;
  return timingSafeEqual(digest(presented), digest(expected));
}
