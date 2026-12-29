/**
 * Which build of the CLI a long-lived process runs (AISDLC-1780). The reconcile scheduler and the
 * webhook receiver load their code once, so each records the build it started from and `status`
 * compares it with the build of the CLI that reads it.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { HierarchyDeps } from './types.js';

/** A process that does not run this build; absent means it does. */
export type CodeState = 'old' | 'unknown';

const CODE_FILE = /\.(js|mjs|cjs|ts)$/;
const NOT_LOADED = /\.d\.ts$|\.test\.|__test/;

/**
 * A hash of the code under `root` (by default the build this module was loaded from); undefined when
 * it cannot be read. Content, not modification time: a rebuild of the same source changes nothing.
 */
export function buildIdOf(root: string = BUILD_ROOT): string | undefined {
  try {
    const files = codeFiles(root);
    return idOf(
      files,
      files.map((f) => readFileSync(path.join(root, f))),
    );
  } catch {
    return undefined;
  }
}

/** {@link buildIdOf} without blocking: `status` hashes while its other reads run (AISDLC-1838). */
export async function buildIdOfAsync(root: string = BUILD_ROOT): Promise<string | undefined> {
  try {
    const files = codeFiles(root);
    const bodies: Buffer[] = [];
    // In batches, so a large build never runs out of file descriptors.
    for (let i = 0; i < files.length; i += 64) {
      const batch = files.slice(i, i + 64);
      bodies.push(...(await Promise.all(batch.map((f) => readFile(path.join(root, f))))));
    }
    return idOf(files, bodies);
  } catch {
    return undefined;
  }
}

const BUILD_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function codeFiles(root: string): string[] {
  return (readdirSync(root, { recursive: true }) as string[])
    .filter((f) => CODE_FILE.test(f) && !NOT_LOADED.test(f))
    .sort();
}

function idOf(files: string[], bodies: Buffer[]): string | undefined {
  if (files.length === 0) return undefined;
  const hash = createHash('sha256');
  files.forEach((f, i) => hash.update(f).update(bodies[i]!));
  return hash.digest('hex').slice(0, 16);
}

/** The fields a process writes into its state file when it starts. */
export function startedFrom(deps: HierarchyDeps, cli: string): { cli: string; build?: string } {
  const build = (deps.buildId ?? buildIdOf)();
  return { cli, ...(build ? { build } : {}) };
}

/** `{ code }` for a status object, from the build a state file records; empty when current. */
export function codeState(deps: HierarchyDeps, recorded: unknown): { code?: CodeState } {
  if (typeof recorded !== 'string' || !recorded) return { code: 'unknown' };
  const current = (deps.buildId ?? buildIdOf)();
  if (!current) return { code: 'unknown' };
  return current === recorded ? {} : { code: 'old' };
}

/** What a status line adds for a process that does not run this build. */
export function codeNote(code: CodeState | undefined): string {
  if (code === 'old') {
    return ', OLD CODE (another build than this CLI); run `cli-hierarchy restart --all`';
  }
  return code === 'unknown' ? ', code version unknown' : '';
}
