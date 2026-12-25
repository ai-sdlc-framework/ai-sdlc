/**
 * Skip the orchestrator-state check while its inputs are unchanged (AISDLC-1738).
 *
 * The check is some 20 processes and the dispatch tick ran it every 30 seconds in each project.
 * A fingerprint of its inputs costs three: the fetch the check itself would do (so the remote ref
 * stays fresh), `rev-parse`, and `status` (staged, unstaged and untracked paths). The symbolic
 * `HEAD`, the index, the repository config and the script itself are read from the filesystem.
 *
 * The check is skipped only when the fingerprint equals the one taken before its last clean run
 * (exit 0, no `WARN` or `ERROR` line) and that run is less than {@link UPKEEP_MAX_SKIP_MS} old.
 * Any doubt (a git command fails, the directory is not the main checkout) runs the check.
 *
 * @module steps/upkeep-fingerprint
 */

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Runner } from '../runtime/exec.js';

/** A clean run is trusted for at most this long. */
export const UPKEEP_MAX_SKIP_MS = 10 * 60_000;

/** The record of the last clean run, inside the git directory. */
export const UPKEEP_CLEAN_FILE = join('.git', 'ai-sdlc-upkeep-clean.json');

function fileMark(path: string): string {
  const s = statSync(path);
  return `${s.ino}:${s.size}:${s.mtimeMs}`;
}

/**
 * The state the check reads, or undefined when it cannot be told: the check then runs.
 */
export async function upkeepFingerprint(
  workDir: string,
  runner: Runner,
  scriptPath: string,
): Promise<string | undefined> {
  const git = (args: string[]) =>
    runner('git', args, { cwd: workDir, allowFailure: true, timeout: 120_000 });
  try {
    if ((await git(['fetch', '--quiet', 'origin', 'main'])).code !== 0) return undefined;
    const refs = await git(['rev-parse', '--git-common-dir', 'HEAD', 'refs/remotes/origin/main']);
    if (refs.code !== 0) return undefined;
    const [common, head, remote] = refs.stdout.split('\n').map((l) => l.trim());
    const gitDir = join(workDir, '.git');
    // The check works on the main checkout; from anywhere else these readings are not its inputs.
    if (!common || !head || !remote || resolve(workDir, common) !== resolve(gitDir))
      return undefined;
    const status = await git([
      '--no-optional-locks',
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=all',
    ]);
    if (status.code !== 0) return undefined;
    return JSON.stringify([
      readFileSync(join(gitDir, 'HEAD'), 'utf-8').trim(),
      head,
      remote,
      fileMark(join(gitDir, 'index')),
      fileMark(join(gitDir, 'config')),
      fileMark(scriptPath),
      status.stdout,
    ]);
  } catch {
    return undefined;
  }
}

/** True when the last clean run saw this fingerprint and is still recent. */
export function upkeepUnchanged(workDir: string, fingerprint: string, nowMs: number): boolean {
  try {
    const record = JSON.parse(readFileSync(join(workDir, UPKEEP_CLEAN_FILE), 'utf-8')) as {
      at?: number;
      fingerprint?: string;
    };
    if (record.fingerprint !== fingerprint || typeof record.at !== 'number') return false;
    const age = nowMs - record.at;
    return age >= 0 && age < UPKEEP_MAX_SKIP_MS;
  } catch {
    return false;
  }
}

/** True when the check's result counts as clean. */
export function isCleanRun(result: { code: number; stdout: string; stderr: string }): boolean {
  return result.code === 0 && !/\b(WARN|ERROR)\b/.test(`${result.stdout}\n${result.stderr}`);
}

/** Record a clean run with the fingerprint taken before it. Best effort. */
export function recordCleanRun(workDir: string, fingerprint: string, nowMs: number): void {
  try {
    writeFileSync(
      join(workDir, UPKEEP_CLEAN_FILE),
      JSON.stringify({ at: nowMs, fingerprint }) + '\n',
    );
  } catch {
    /* without a record the check runs again next tick */
  }
}
