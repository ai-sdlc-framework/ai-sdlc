/**
 * Argv parsing and the base commit lookup shared by the hand-rolled CLIs. A leaf module with no
 * heavy imports (AISDLC-1658).
 *
 * @module cli/argv
 */

import { execFileSync } from 'node:child_process';

/**
 * Minimal argv parser — yargs would be overkill for a JSON-out CLI.
 * Returns `{ subcommand, flags }`. Flags: any token starting with `--`
 * consumes the next token as its value; bare flags (no `=`) become `'true'`.
 */
export function parseArgv(argv: readonly string[]): {
  subcommand: string;
  flags: Record<string, string>;
} {
  const [subcommand = '', ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token || !token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = 'true';
    } else {
      flags[key] = next;
      i++;
    }
  }
  return { subcommand, flags };
}

/** Commit the manifests of a batch are based on: `origin/main`, else `HEAD`. */
export function resolveBaseSha(workDir: string): string {
  for (const ref of ['origin/main', 'HEAD']) {
    try {
      return execFileSync('git', ['rev-parse', ref], { cwd: workDir, encoding: 'utf-8' }).trim();
    } catch {
      /* try the next ref */
    }
  }
  throw new Error('cannot resolve a base commit; pass --base-sha <sha>');
}
