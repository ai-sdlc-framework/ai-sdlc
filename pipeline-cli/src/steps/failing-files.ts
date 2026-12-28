/**
 * The command that runs only the failing test files (AISDLC-1830, DEC-0713), used by the main
 * check under `fullRuns: manual`. It is written without quotes, so only paths that need none are
 * accepted, and `isFailingFilesCommand` accepts exactly what `failingFilesCommand` writes.
 *
 * @module steps/failing-files
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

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

/** The places the command itself names; `undefined` when it may have run any of them. */
function filteredPlaces(command: string): string[] | undefined {
  if (/^(?:pnpm test:gates |node scripts\/run-gate-tests\.mjs )/.test(command)) return [''];
  const filtered = [...command.matchAll(/--filter '?\.\/([^\s']+)/g)].map((m) => m[1]!);
  return filtered.length > 0 ? filtered : undefined;
}

/** The package directories the failed command could have run; `''` stands for the root gates. */
async function placesOf(o: FailingFilesInput): Promise<string[] | undefined> {
  const filtered = filteredPlaces(o.command);
  if (filtered) return filtered;
  const listed = await o.runner('git', ['ls-files', '--', '*/package.json'], {
    cwd: o.root,
    allowFailure: true,
    env: strippedSessionEnv(),
  });
  if (listed.code !== 0) return undefined;
  return ['', ...listed.stdout.split('\n').filter(Boolean).map(dirname)];
}

/** A path already under the package directory is taken relative to it. */
const localPath = (place: string, file: string): string =>
  place && file.startsWith(`${place}/`) ? file.slice(place.length + 1) : file;

function canRun(root: string, places: readonly string[], place: string, file: string): boolean {
  if (place !== '') return usesVitest(root, place);
  // A root match inside a vitest package is that package's own match.
  return !places.some((p) => p && file.startsWith(`${p}/`) && usesVitest(root, p));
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
    const found = places
      .map((place) => [place, localPath(place, file)] as const)
      .filter(
        ([place, local]) =>
          existsSync(join(o.root, place, local)) && canRun(o.root, places, place, file),
      );
    if (found.length !== 1) return undefined;
    addFile(byPlace, ...found[0]!);
  }
  return render(byPlace);
}

function addFile(byPlace: Map<string, Set<string>>, place: string, file: string): void {
  byPlace.set(place, (byPlace.get(place) ?? new Set()).add(file));
}

/** The command that runs these files; `undefined` when there are none or a path is refused. */
function render(byPlace: ReadonlyMap<string, ReadonlySet<string>>): string | undefined {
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

export interface FailingOnMain {
  /** What to run on main; absent when no recorded file is left to run. */
  command?: string;
  /** Items whose file is on main but cannot be tied to one test: they count as still failing. */
  unresolved: string[];
}

/**
 * The recheck of a recorded failure against the files of `sha`. A file main no longer has does not
 * fail any more. `undefined` when the files of `sha` cannot be listed.
 */
export async function failingFilesOnMain(
  o: FailingFilesInput & { sha: string },
): Promise<FailingOnMain | undefined> {
  const listed = await o.runner('git', ['ls-tree', '-r', '--name-only', o.sha], {
    cwd: o.root,
    allowFailure: true,
    env: strippedSessionEnv(),
  });
  if (listed.code !== 0) return undefined;
  const tree = new Set(listed.stdout.split('\n').filter(Boolean));
  const byPlace = new Map<string, Set<string>>();
  const unresolved: string[] = [];
  if (isFailingFilesCommand(o.command)) {
    for (const part of o.command.split(' && ')) {
      const words = part.split(' ');
      const gate = GATE_RUN.test(part);
      const place = gate ? '' : words[2]!.slice('./'.length);
      for (const file of words.slice(gate ? GATE_PREFIX.split(' ').length : 6)) {
        if (tree.has(posix.join(place, file))) addFile(byPlace, place, file);
      }
    }
  } else {
    const filtered = filteredPlaces(o.command);
    const places =
      filtered ?? [...tree].filter((f) => f.endsWith('/package.json')).map((f) => posix.dirname(f));
    if (!filtered) places.push('');
    for (const item of new Set(o.items)) {
      const file = itemFile(item).replace(/^\.\//, '');
      if (!SAFE_PATH.test(file)) {
        unresolved.push(item);
        continue;
      }
      const present = places
        .map((place) => [place, localPath(place, file)] as const)
        .filter(([place, local]) => tree.has(posix.join(place, local)));
      if (present.length === 0) continue;
      const found = present.filter(([place]) => canRun(o.root, places, place, file));
      if (found.length === 1 && TEST_FILE.test(file)) addFile(byPlace, ...found[0]!);
      else unresolved.push(item);
    }
  }
  const command = render(byPlace);
  return { ...(command ? { command } : {}), unresolved };
}
