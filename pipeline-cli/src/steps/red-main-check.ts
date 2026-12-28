/**
 * The "red on main" test (AISDLC-1751). After a failed verification command: does every failing
 * file or test lie outside the task's diff, and does the same command fail the same way on
 * `origin/main`? Every doubt answers "no", so the failure is handled as before.
 *
 * @module steps/red-main-check
 */

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { strippedSessionEnv } from '../hierarchy/session-env.js';
import type { Runner } from '../runtime/exec.js';
import { commandStages, type Scripts } from './command-stages.js';
import { failingFilesCommand, isFailingFilesCommand, itemFile } from './failing-files.js';
import { loadFullRuns } from './verification-config.js';
import { detectPackageManager } from './verify-defaults.js';
import { runVerifyCommands, type VerifyCommandResult } from './verify-commands.js';

// eslint-disable-next-line no-control-regex -- strips terminal colour codes
const ANSI = /\x1b\[[0-9;]*m/g;
const PNPM_PREFIX = /^[\w@./-]+ (?:build|lint|format:check|test(?::[\w-]+)?): /;
const PACKAGE_TEST = /^pnpm --filter \.\/(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]* test$/;

export type CommandKind = 'format' | 'lint' | 'build' | 'test';

export function commandKind(command: string): CommandKind {
  // The file arguments that follow may hold any of the words below.
  if (/\bvitest (?:related|run)\b|\s--test\s/.test(command)) return 'test';
  if (/\bformat\b|\bformat:/.test(command)) return 'format';
  if (/\blint\b/.test(command) && !/\btest\b/.test(command)) return 'lint';
  if (/\bbuild\b/.test(command) && !/\btest\b/.test(command)) return 'build';
  return 'test';
}

/**
 * The failing files (format, lint, build) or `file > test name` entries (test) of a failed
 * command's whole output, repository roots removed. `undefined` when a failure cannot be
 * attributed to a file or nothing is recognised.
 */
export function parseFailingItems(
  command: string,
  output: string,
  roots: readonly string[] = [],
): string[] | undefined {
  const kind = commandKind(command);
  const rel = (file: string): string => {
    const root = roots.find((r) => file.startsWith(`${r}/`));
    return root ? file.slice(root.length + 1) : file;
  };
  const found = new Set<string>();
  // What shows that a failure has no item of its own: `pnpm -r` packages that failed against
  // those that named one, and node:test's failure total against the tests it named.
  const failedPackages = new Set<string>();
  const namedPackages = new Set<string>();
  const nodeItems = new Set<string>();
  let nodeFailed = 0;
  let prefix = '';
  const add = (item: string): void => {
    found.add(item);
    namedPackages.add(prefix);
  };
  const addNode = (item: string): void => {
    add(item);
    nodeItems.add(`${prefix}${item}`);
  };
  let file: string | undefined;
  let pending: string | undefined;
  for (const text of output.split('\n')) {
    const clean = text.replace(ANSI, '');
    prefix = PNPM_PREFIX.exec(clean)?.[0] ?? '';
    const raw = clean.slice(prefix.length);
    const line = raw.trim();
    if (prefix && line === 'Failed') failedPackages.add(prefix);
    if (kind === 'format') {
      if (line.startsWith('[error]')) return undefined;
      const m = /^\[warn\] (?!Code style issues)(.+)$/.exec(line);
      if (m) add(rel(m[1]!));
    } else if (kind === 'lint') {
      if (line.startsWith('ESLint found too many warnings')) return undefined;
      if (/^\/\S.*\.\w+$/.test(raw.trimEnd())) file = rel(line);
      else if (/^\d+:\d+\s+error\s/.test(line)) {
        if (!file) return undefined;
        add(file);
      }
    } else if (kind === 'build') {
      const m = /^(\S+?)\(\d+,\d+\): error TS\d+/.exec(line);
      if (m) add(rel(m[1]!));
      else if (/\berror TS\d+/.test(line)) return undefined;
    } else {
      // A coverage threshold is not a failing test; it cannot be compared with main.
      if (/^ERROR: Coverage /.test(line)) return undefined;
      // An error vitest ties to no test.
      if (/^⎯+ (?:Unhandled|Uncaught|Startup Error)|^Errors\s+\d+ errors?$/.test(line))
        return undefined;
      nodeFailed += Number(/^(?:ℹ|#) fail (\d+)$/.exec(line)?.[1] ?? 0);
      const vitest = /^FAIL\s+(?:\|[^|]*\|\s+)?(\S+\.[cm]?[jt]sx?)(\s+>.*|\s+\[.*\])?$/.exec(line);
      if (vitest) {
        const name = vitest[2]?.trim().startsWith('>') ? ` ${vitest[2].trim()}` : '';
        add(`${rel(vitest[1]!)}${name}`);
        continue;
      }
      // node:test: the spec reporter names the file before the test, TAP after it.
      const at = /^test at (\S+?):\d+:\d+$/.exec(line);
      if (at) {
        file = rel(at[1]!);
        continue;
      }
      const spec = /^✖ (.+?) \([\d.]+ms\)$/.exec(line);
      if (spec && file) {
        addNode(`${file} > ${spec[1]}`);
        file = undefined;
        continue;
      }
      const tap = /^not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(line);
      if (tap) {
        if (pending !== undefined) return undefined;
        pending = tap[1];
        continue;
      }
      const loc = /^location: '(.+?):\d+:\d+'$/.exec(line);
      if (loc && pending !== undefined) {
        addNode(`${rel(loc[1]!)} > ${pending}`);
        pending = undefined;
      }
    }
  }
  const unattributed =
    pending !== undefined ||
    nodeFailed > nodeItems.size ||
    [...failedPackages].some((p) => !namedPackages.has(p));
  return !unattributed && found.size > 0 ? [...found] : undefined;
}

export { itemFile };

/** True when the item's file is one the task changed. Package-relative paths match by suffix. */
export function insideDiff(item: string, changed: readonly string[]): boolean {
  const file = itemFile(item).replace(/^\.\//, '');
  return changed.some((c) => c === file || c.endsWith(`/${file}`));
}

/**
 * The command to run on main for a failed step: the configured command itself, or the package's
 * or the repository's `test` for the steps a `pnpm test` is expanded into.
 */
export function mainCommandFor(command: string, configured: readonly string[]): string | undefined {
  if (configured.includes(command)) return command;
  if (!configured.includes('pnpm test')) return undefined;
  const pkg = /^pnpm --filter \.\/(\S+) (?:test:coverage$|exec vitest related )/.exec(command)?.[1];
  if (pkg) {
    const out = `pnpm --filter ./${pkg} test`;
    return PACKAGE_TEST.test(out) ? out : undefined;
  }
  const expanded =
    command.startsWith('pnpm -r --no-bail --filter ') ||
    command.startsWith('pnpm test:gates ') ||
    command.startsWith('node scripts/run-gate-tests.mjs ');
  return expanded ? 'pnpm test' : undefined;
}

/** True for a command the tick may run again: never an arbitrary string from a board file. */
export function isRecheckable(command: string, configured: readonly string[]): boolean {
  return (
    configured.includes(command) || PACKAGE_TEST.test(command) || isFailingFilesCommand(command)
  );
}

/** A refused slot wait (AISDLC-1769): no suite ran on main, so the question stays open. */
export interface MainRefused {
  refused: string;
}

/** Result of running one command on a checkout of main; `items` is set only for a comparable red. */
export type MainRun = { passed: true } | { passed: false; items: string[] } | MainRefused;

export interface MainRunOptions {
  repoRoot: string;
  command: string;
  sha: string;
  runner: Runner;
  /** Run every stage of the command, so no failure hides another (AISDLC-1828). */
  everyStage?: boolean;
}

/** `scripts` of every tracked `package.json` in `tree`, keyed by directory. */
async function packageScripts(runner: Runner, tree: string): Promise<Map<string, Scripts>> {
  const listed = await runner('git', ['ls-files', '--', 'package.json', '*/package.json'], {
    cwd: tree,
    allowFailure: true,
    env: strippedSessionEnv(),
  });
  if (listed.code !== 0) throw new Error('red-main: cannot list package.json files');
  const out = new Map<string, Scripts>();
  for (const file of listed.stdout.split('\n').filter(Boolean)) {
    const dir = path.dirname(file);
    const parsed = JSON.parse(readFileSync(path.join(tree, file), 'utf-8')) as {
      scripts?: Scripts;
    };
    out.set(dir === '.' ? '' : dir, parsed.scripts ?? {});
  }
  return out;
}

/**
 * Run `command` in a throwaway detached checkout of `sha`, after install (and build, for tests and
 * lint). `undefined` when the checkout or its setup fails, or a red run cannot be read. With
 * `everyStage` a red run whose stages cannot be run separately cannot be read either.
 */
export async function runOnMain(o: MainRunOptions): Promise<MainRun | undefined> {
  const dir = mkdtempSync(path.join(tmpdir(), 'ai-sdlc-red-main-'));
  const tree = path.join(dir, 'tree');
  const git = (args: string[]) =>
    o.runner('git', args, { cwd: o.repoRoot, allowFailure: true, env: strippedSessionEnv() });
  try {
    if ((await git(['worktree', 'add', '--detach', tree, o.sha])).code !== 0) return undefined;
    const setup: string[] = [];
    const pm = detectPackageManager((f) => existsSync(path.join(tree, f)));
    if (existsSync(path.join(tree, 'package.json'))) {
      setup.push(`${pm} install --frozen-lockfile`);
      const kind = commandKind(o.command);
      if (kind === 'test' || kind === 'lint') setup.push(`${pm} run build`);
    }
    const stages = o.everyStage
      ? commandStages(o.command, {
          packages: await packageScripts(o.runner, tree),
          exec: pm === 'npm' ? 'npm exec --' : `${pm} exec`,
        })
      : undefined;
    const run = await runVerifyCommands({
      commands: [...setup, ...(stages ?? [o.command])],
      cwd: tree,
      runner: o.runner,
      exact: true,
      ...(stages ? { stages: { from: setup.length, command: o.command } } : {}),
    });
    if (run.refused) return { refused: run.refused.reason };
    if (run.ok) return { passed: true };
    if (o.everyStage && !stages) return undefined;
    const failing = run.failing;
    if (!failing || failing.command !== o.command || failing.timedOut) return undefined;
    const items = failing.failingItems;
    return items ? { passed: false, items } : undefined;
  } catch {
    return undefined;
  } finally {
    await git(['worktree', 'remove', '--force', tree]).catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The roots a command's absolute paths start with. */
export function rootsOf(cwd: string): string[] {
  try {
    return [...new Set([cwd, realpathSync(cwd)])];
  } catch {
    return [cwd];
  }
}

/** `origin/main` after a fetch, or `''`. */
export async function fetchMainSha(runner: Runner, cwd: string): Promise<string> {
  const git = (args: string[]) =>
    runner('git', args, { cwd, allowFailure: true, env: strippedSessionEnv() });
  if ((await git(['fetch', 'origin', 'main'])).code !== 0) return '';
  const head = await git(['rev-parse', 'origin/main']);
  return head.code === 0 ? head.stdout.trim() : '';
}

/** Files the task changed against its base, uncommitted and untracked included. */
async function changedFiles(runner: Runner, cwd: string): Promise<string[] | undefined> {
  const git = (args: string[]) =>
    runner('git', args, { cwd, allowFailure: true, env: strippedSessionEnv() });
  const base = await git(['merge-base', 'origin/main', 'HEAD']);
  if (base.code !== 0 || !base.stdout.trim()) return undefined;
  const diff = await git(['diff', '--name-only', '--no-renames', base.stdout.trim()]);
  const untracked = await git(['ls-files', '--others', '--exclude-standard']);
  if (diff.code !== 0 || untracked.code !== 0) return undefined;
  return `${diff.stdout}\n${untracked.stdout}`
    .split('\n')
    .map((f) => f.trim())
    .filter(Boolean);
}

export interface RedOnMainInput {
  failing: VerifyCommandResult;
  /** The task worktree. */
  worktree: string;
  configured: readonly string[];
  runner: Runner;
  /** Test seam. */
  onMain?: typeof runOnMain;
}

export interface RedOnMain {
  command: string;
  /** The task's own failing items, all of which main has too. */
  items: string[];
  mainSha: string;
}

/**
 * The finding, `refused` when the run on main could not start, or `null` when the failure is the
 * task's own or cannot be shown to be main's.
 */
export async function checkRedOnMain(o: RedOnMainInput): Promise<RedOnMain | MainRefused | null> {
  const mine = o.failing.failingItems;
  if (!mine || o.failing.timedOut) return null;
  // AISDLC-1830: under `manual` a failed test step runs only its failing files on main.
  const filesOnly =
    commandKind(o.failing.command) === 'test' &&
    (await loadFullRuns(o.runner, o.worktree)) === 'manual';
  const command = filesOnly
    ? await failingFilesCommand({
        items: mine,
        command: o.failing.command,
        root: o.worktree,
        runner: o.runner,
      })
    : mainCommandFor(o.failing.command, o.configured);
  if (!command) return null;
  const changed = await changedFiles(o.runner, o.worktree);
  if (!changed || mine.some((item) => insideDiff(item, changed))) return null;
  const mainSha = await fetchMainSha(o.runner, o.worktree);
  if (!mainSha) return null;
  const onMain = o.onMain ?? runOnMain;
  // Tests run twice: a failure main shows only some of the time is flaky, not red.
  const runs = commandKind(command) === 'test' ? 2 : 1;
  for (let i = 0; i < runs; i++) {
    const run = await onMain({
      repoRoot: o.worktree,
      command,
      sha: mainSha,
      runner: o.runner,
      // One package's red files must not hide another's.
      ...(filesOnly && command.includes(' && ') ? { everyStage: true } : {}),
    });
    if (run && 'refused' in run) return run;
    if (!run || run.passed) return null;
    const seen = new Set(run.items);
    if (!mine.every((item) => seen.has(item))) return null;
  }
  // What main fails besides these is not this task's wait (AISDLC-1828).
  return { command, items: [...mine], mainSha };
}
