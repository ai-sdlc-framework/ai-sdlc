/**
 * The command that runs only the failing test files (AISDLC-1830, DEC-0713), used by the main
 * check under `fullRuns: manual`. It is written without quotes, so only paths that need none are
 * accepted, and `isFailingFilesCommand` accepts exactly what `failingFilesCommand` writes.
 *
 * @module steps/failing-files
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { strippedSessionEnv } from '../hierarchy/session-env.js';
import type { Runner } from '../runtime/exec.js';

const SEGMENT = '(?!\\.\\.?(?:[/ ]|$))[A-Za-z0-9_.@][A-Za-z0-9_.@-]*';
const PATH = `${SEGMENT}(?:/${SEGMENT})*`;
const FILES = `${PATH}(?: ${PATH})*`;
const GATE_PREFIX = 'node --import ./vitest.git-env.setup.mjs --test';
const GATE_RUN = new RegExp(`^node --import \\./vitest\\.git-env\\.setup\\.mjs --test ${FILES}$`);
const PACKAGE_RUN = new RegExp(`^pnpm --filter \\./${PATH} exec vitest run ${FILES}$`);
const SAFE_PATH = new RegExp(`^${PATH}$`);
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** The file part of a failing item. */
export const itemFile = (item: string): string => item.split(' > ')[0]!;

export function isFailingFilesCommand(command: string): boolean {
  return command.split(' && ').every((part) => GATE_RUN.test(part) || PACKAGE_RUN.test(part));
}

export interface FailingFilesInput {
  items: readonly string[];
  /** The command that failed; it limits where a package-relative path is looked up. */
  command: string;
  /** Repository root the paths are looked up in. */
  root: string;
  runner: Runner;
}

function usesVitest(root: string, pkg: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(join(root, pkg, 'package.json'), 'utf8')) as {
      scripts?: { test?: string };
    };
    return /^vitest\b/.test(parsed.scripts?.test ?? '');
  } catch {
    return false;
  }
}

/** The package directories the failed command could have run; `''` stands for the root gates. */
async function placesOf(o: FailingFilesInput): Promise<string[] | undefined> {
  if (/^(?:pnpm test:gates |node scripts\/run-gate-tests\.mjs )/.test(o.command)) return [''];
  const filtered = [...o.command.matchAll(/--filter '?\.\/([^\s']+)/g)].map((m) => m[1]!);
  if (filtered.length > 0) return filtered;
  const listed = await o.runner('git', ['ls-files', '--', '*/package.json'], {
    cwd: o.root,
    allowFailure: true,
    env: strippedSessionEnv(),
  });
  if (listed.code !== 0) return undefined;
  return ['', ...listed.stdout.split('\n').filter(Boolean).map(dirname)];
}

/**
 * `undefined` when an item cannot be tied to exactly one test file: the failure then counts as
 * the task's own.
 */
export async function failingFilesCommand(o: FailingFilesInput): Promise<string | undefined> {
  const places = await placesOf(o);
  if (!places || o.items.length === 0) return undefined;
  const byPlace = new Map<string, Set<string>>();
  for (const item of o.items) {
    const file = itemFile(item).replace(/^\.\//, '');
    if (!SAFE_PATH.test(file) || !TEST_FILE.test(file)) return undefined;
    const found: Array<[string, string]> = [];
    for (const place of places) {
      // A path already under the package directory is taken relative to it.
      const local = place && file.startsWith(`${place}/`) ? file.slice(place.length + 1) : file;
      if (!existsSync(join(o.root, place, local))) continue;
      // A root match inside a vitest package is that package's own match.
      if (place === '') {
        if (places.some((p) => p && file.startsWith(`${p}/`) && usesVitest(o.root, p))) continue;
      } else if (!usesVitest(o.root, place)) continue;
      found.push([place, local]);
    }
    if (found.length !== 1) return undefined;
    const [place, local] = found[0]!;
    byPlace.set(place, (byPlace.get(place) ?? new Set()).add(local));
  }
  const command = [...byPlace.keys()]
    .sort()
    .map((place) => {
      const files = [...byPlace.get(place)!].sort().join(' ');
      return place
        ? `pnpm --filter ./${place} exec vitest run ${files}`
        : `${GATE_PREFIX} ${files}`;
    })
    .join(' && ');
  return isFailingFilesCommand(command) ? command : undefined;
}
