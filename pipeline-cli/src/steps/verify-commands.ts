/**
 * Step 6 (code gate, AISDLC-1078) — run the task's verify commands in the worktree and gate on
 * their exit status, not on the developer's self-reported `verifications`.
 *
 * The developer's claim is kept as `developerClaimed`; the code result is authoritative. A red
 * result is fed back to step 5 as developer feedback before any reviewer is built.
 *
 * @module steps/verify-commands
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, matchesGlob, relative } from 'node:path';
import { load as loadYaml } from 'js-yaml';
import { reviewsLedgerRelativePath } from '../attestation/reviews-ledger.js';
import { now } from '../clock.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { strippedSessionEnv } from '../hierarchy/session-env.js';
import {
  acquireVerifySlot,
  type VerifySlot,
  type VerifySlotDeps,
  VerifySlotWaitError,
  verifySlotsRoot,
} from '../runtime/verify-slots.js';
import { loadFullRuns } from './verification-config.js';
import { DEFAULT_VERIFY_COMMANDS } from './verify-defaults.js';
import { parseFailingItems, rootsOf } from './red-main-check.js';
import type { DeveloperReturn, VerificationStatus } from '../types.js';

export { DEFAULT_VERIFY_COMMANDS };
/** Per-command timeout default: 20 minutes. */
export const DEFAULT_VERIFY_TIMEOUT_MS = 20 * 60 * 1000;
export const VERIFY_TAIL_LINES = 60;

const KEYS = ['build', 'test', 'lint', 'format'] as const;
type VerifyKey = (typeof KEYS)[number];

export interface VerifyCommandResult {
  command: string;
  exitCode: number;
  timedOut: boolean;
  /** Last 60 lines of combined output. */
  tail: string;
  /** Outcome from the exit code, with the test count when the output holds a result line. */
  summary: string;
  /** Totals of the Vitest / `node --test` result lines of a test command; absent when none. */
  testCounts?: TestCounts;
  /** Failing test file paths or names parsed from a failing `pnpm test` / `node --test` run. */
  failures: string[];
  /** AISDLC-1751: every failing file or test of the whole output; absent when not attributable. */
  failingItems?: string[];
}

export interface TestCounts {
  passed: number;
  failed: number;
}

export interface VerifyRunResult {
  /**
   * AISDLC-1769: the slot wait was refused, so no command ran. Retryable: it says nothing about
   * the code under test. The reason names the holder.
   */
  refused?: { reason: string };
  ok: boolean;
  /** HEAD commit the run started on (AISDLC-1185). */
  headSha?: string;
  /** `origin/main` at the start of the run; the pre-push hook reuses the run only on a match (AISDLC-1187). */
  baseSha?: string;
  /** Tree object of `headSha`. */
  treeSha?: string;
  /** False when HEAD or the worktree status changed during the run. */
  clean?: boolean;
  /** ISO time the run finished. */
  finishedAt?: string;
  /** `full` or `affected` (AISDLC-1188, DEC-0372): what the test step covered. */
  scope?: 'full' | 'affected';
  /** Packages whose vitest suites ran when `scope` is `affected`. */
  scopePackages?: string[];
  /** `docs-only` when the manifest set `verifyCommands: []`. */
  skipped?: 'docs-only';
  results: VerifyCommandResult[];
  /** Authoritative per-key status computed from exit codes. */
  verifications: Record<VerifyKey, VerificationStatus>;
  /** What the developer reported, kept for the record. */
  developerClaimed?: DeveloperReturn['verifications'];
  failing?: VerifyCommandResult;
}

/** Map a command to the build/test/lint/format key it covers, if any. */
export function verifyKeyFor(command: string): VerifyKey | undefined {
  return KEYS.find((k) => new RegExp(`\\b${k}\\b`).test(command));
}

function tailOf(text: string, n: number): string {
  return text
    .split('\n')
    .filter((l, i, a) => l !== '' || i < a.length - 1)
    .slice(-n)
    .join('\n');
}

const MAX_FAILURES = 50;
// eslint-disable-next-line no-control-regex -- strips terminal colour codes
const ANSI = /\x1b\[[0-9;]*m/g;

/**
 * Failing test files (vitest `FAIL <path>` and `❯ <path> (n tests | m failed)` lines) or test
 * names (node --test `not ok N - name` lines) from a test command's output. Unique, in order of
 * appearance; empty when nothing recognisable is found.
 */
export function parseTestFailures(output: string): string[] {
  const found = new Set<string>();
  for (const raw of output.split('\n')) {
    const line = raw.replace(ANSI, '').trim();
    let m = /^FAIL\s+(?:\[[^\]]*\]\s+)?(\S+?)(?:\s+>.*)?$/.exec(line);
    if (!m) m = /^❯\s+(\S+\.[cm]?[jt]sx?)\s+\(\d+ tests?\s*\|\s*\d+ failed/.exec(line);
    if (m?.[1]) {
      found.add(m[1]);
    } else {
      const n = /^not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(line);
      if (n?.[1]) found.add(n[1]);
    }
    if (found.size >= MAX_FAILURES) break;
  }
  return [...found];
}

function isTestCommand(command: string): boolean {
  return /\btest\b|--test\b/.test(command);
}

/** Optional `pnpm -r` prefix (`<pkg> <script>: `) ahead of a result line. */
const LINE_PREFIX = String.raw`^(?:.*?: )?\s*`;
const VITEST_TOTALS = new RegExp(
  `${LINE_PREFIX}Tests\\s+(\\d+ (?:failed|passed|skipped|todo)\\b.*?)\\(\\d+\\)$`,
);
const NODE_TEST_TOTAL = new RegExp(`${LINE_PREFIX}(?:ℹ|#) (pass|fail) (\\d+)$`);

/** Sum of the Vitest and `node --test` result lines; `undefined` when the output holds none. */
export function parseTestCounts(output: string): TestCounts | undefined {
  const total: TestCounts = { passed: 0, failed: 0 };
  let found = false;
  for (const raw of output.split('\n')) {
    const line = raw.replace(ANSI, '').trimEnd();
    const vitest = VITEST_TOTALS.exec(line)?.[1];
    if (vitest) {
      found = true;
      total.passed += Number(/(\d+) passed/.exec(vitest)?.[1] ?? 0);
      total.failed += Number(/(\d+) failed/.exec(vitest)?.[1] ?? 0);
      continue;
    }
    const node = NODE_TEST_TOTAL.exec(line);
    if (node) {
      found = true;
      total[node[1] === 'pass' ? 'passed' : 'failed'] += Number(node[2]);
    }
  }
  return found ? total : undefined;
}

function summaryOf(outcome: VerificationStatus, counts?: TestCounts): string {
  if (!counts) return outcome;
  const failed = counts.failed > 0 ? `, ${counts.failed} failed` : '';
  return `${outcome} (${counts.passed} passed${failed})`;
}

/** Per-key summaries: the recorded outcome, plus the test count summed over the key's commands. */
export function verifySummaries(run: VerifyRunResult): Record<VerifyKey, string> {
  const out = {} as Record<VerifyKey, string>;
  for (const key of KEYS) {
    const counted = run.results
      .filter((r) => verifyKeyFor(r.command) === key)
      .flatMap((r) => (r.testCounts ? [r.testCounts] : []));
    const total =
      counted.length > 0
        ? counted.reduce((a, b) => ({ passed: a.passed + b.passed, failed: a.failed + b.failed }))
        : undefined;
    out[key] = summaryOf(run.verifications[key], total);
  }
  return out;
}

export interface RunVerifyOptions {
  commands: readonly string[];
  cwd: string;
  runner?: Runner;
  timeoutMs?: number;
  developerClaimed?: DeveloperReturn['verifications'];
  /** Root of the host-wide verify slots (default `verifySlotsRoot()`, AISDLC-1769). */
  slotsRoot?: string;
  slotDeps?: VerifySlotDeps;
  /**
   * Path of the previous verify record for this task. Set only on rounds after the first
   * (AISDLC-1188, DEC-0372); omitted means a full run.
   */
  narrowFrom?: string;
  /** Run `commands` as given, without expanding `pnpm test` (AISDLC-1751: the run on main). */
  exact?: boolean;
  /**
   * From this index on the commands are the stages of `command` (AISDLC-1828): each runs whatever
   * the earlier ones did, and `failing` is `command` with the items of all that failed, or none
   * when one of them cannot be read.
   */
  stages?: { from: number; command: string };
}

const ROOT_TEST_CHAIN_REST =
  'pnpm test:gates && pnpm rfc:check && pnpm dark-code:check && pnpm parity:check && pnpm git-env-hygiene:check && pnpm lint:publishable && pnpm knowledge:check';

/** Patch gate command, run after the tests (AISDLC-1185). */
export function patchGateCommand(headSha: string): string {
  return `node scripts/check-pr-patch-coverage.mjs --base origin/main --head ${headSha}`;
}

/** What a first verify round needs to run (DEC-0423): packages, related test files, gate base. */
export interface FirstRoundScope {
  /** Package dirs whose vitest suites run: changed packages plus their dependents. */
  packages: string[];
  /** Changed files per package dir (relative to the package) handed to `vitest related`. */
  related: Record<string, string[]>;
  /** Merge-base with origin/main; the gate runner selects gates from the diff against it. */
  base: string;
  /** `fullRuns: manual` only: a top-level change outside every gate runs all root checks. */
  allRootChecks?: boolean;
}

/**
 * Paths whose change can alter every package's behaviour or the gate runner itself: a first
 * round that touches one runs the full suite (DEC-0423 forced-full triggers).
 */
const FORCE_FULL =
  /(^|\/)(package\.json|tsconfig[^/]*\.json|vitest\.[^/]*)$|^(pnpm-lock\.yaml|pnpm-workspace\.yaml|\.husky\/|\.ai-sdlc\/|scripts\/run-gate-tests\.mjs$|\.github\/(?!workflows\/__tests__\/))/;

/** A package's own setup: under `fullRuns: manual` it runs that whole package. */
const PACKAGE_CONFIG = /(^|\/)(package\.json|tsconfig[^/]*\.json|vitest\.[^/]*)$/;

/** Paths outside a package that only gate tests, or nothing, depend on. */
const GATE_OR_DOC = /^(scripts\/|\.github\/workflows\/__tests__\/|docs\/|backlog\/|spec\/)|\.md$/;

/** Single-quote a path for `sh -c`. */
function shQuote(f: string): string {
  return `'${f.replace(/'/g, "'\\''")}'`;
}

/** Command for one touched package: related test files under coverage, else the whole package. */
export function coverageCommand(pkg: string, related?: readonly string[]): string {
  if (!related || related.length === 0) return `pnpm --filter ./${pkg} test:coverage`;
  // CI keeps the package-wide floors; a related-only run cannot meet them.
  return `pnpm --filter ./${pkg} exec vitest related --run --passWithNoTests --coverage --coverage.thresholds.lines=0 --coverage.thresholds.functions=0 --coverage.thresholds.branches=0 --coverage.thresholds.statements=0 ${related.map(shQuote).join(' ')}`;
}

/** The gate runner invocation that runs only the gates related to the diff against `base`. */
export function gateCommand(base: string): string {
  return `node scripts/run-gate-tests.mjs --affected-from ${base}`;
}

function owningPackageDir(cwd: string, file: string): string {
  let dir = dirname(file);
  while (dir !== '.' && !existsSync(join(cwd, dir, 'package.json'))) dir = dirname(dir);
  return dir;
}

/**
 * Whether a directory is a member per `pnpm-workspace.yaml`. Without a readable `packages` list
 * every directory with a `package.json` counts, so a miss in pnpm's answer is never ignored.
 */
function workspaceMembership(cwd: string): (dir: string) => boolean {
  let patterns: string[] = [];
  try {
    const doc = loadYaml(readFileSync(join(cwd, 'pnpm-workspace.yaml'), 'utf8')) as {
      packages?: unknown;
    } | null;
    if (Array.isArray(doc?.packages)) {
      patterns = doc.packages.filter((p): p is string => typeof p === 'string');
    }
  } catch {
    // unreadable: strict
  }
  if (patterns.length === 0) return () => true;
  const clean = (p: string) => p.replace(/^\.\//, '').replace(/\/$/, '');
  const include = patterns.filter((p) => !p.startsWith('!')).map(clean);
  const exclude = patterns.filter((p) => p.startsWith('!')).map((p) => clean(p.slice(1)));
  return (dir) =>
    include.some((p) => matchesGlob(dir, p)) && !exclude.some((p) => matchesGlob(dir, p));
}

/** Workspace packages (not the root) that own a changed file; Markdown selects no package. */
function changedMembers(cwd: string, files: readonly string[]): string[] {
  const isMember = workspaceMembership(cwd);
  const out = new Set<string>();
  for (const file of files) {
    if (file.endsWith('.md')) continue;
    let dir = owningPackageDir(cwd, file);
    while (dir !== '.' && !isMember(dir)) dir = owningPackageDir(cwd, dir);
    if (dir !== '.') out.add(dir);
  }
  return [...out].sort();
}

/** Git that never throws: a spawn failure reads as a non-zero exit. */
function quietGit(runner: Runner, cwd: string) {
  return (args: string[]) =>
    runner('git', args, { cwd, allowFailure: true, env: strippedSessionEnv() }).catch(() => ({
      code: 1,
      stdout: '',
      stderr: '',
    }));
}

/**
 * Tracked changes since `ref` plus untracked files, without the task's own review ledger: the
 * review step writes it into the worktree between rounds (AISDLC-1817). `undefined` on a git
 * failure.
 */
async function changedFiles(
  runner: Runner,
  cwd: string,
  ref: string,
  ledger?: string,
): Promise<string[] | undefined> {
  const git = quietGit(runner, cwd);
  const diff = await git(['diff', '--name-only', ref]);
  const untracked = await git(['ls-files', '--others', '--exclude-standard']);
  if (diff.code !== 0 || untracked.code !== 0) return undefined;
  return `${diff.stdout}\n${untracked.stdout}`
    .split('\n')
    .map((f) => f.trim())
    .filter((f) => f !== '' && f !== ledger);
}

/** A forced-full path, or an unowned path that is neither gate-guarded nor documentation. */
function forcesFull(cwd: string, file: string): boolean {
  if (FORCE_FULL.test(file)) return true;
  return owningPackageDir(cwd, file) === '.' && !GATE_OR_DOC.test(file);
}

/**
 * Scope of a first verify round (DEC-0423, extends DEC-0372): changed packages plus dependents,
 * related test files per touched package, gates selected from the diff. `undefined` means run
 * everything; it fails closed on every doubt (no merge-base, git or pnpm failure, a forced-full
 * path, an unowned path that is neither gate-guarded nor documentation, or AI_SDLC_VERIFY_FULL=1).
 *
 * Under `manual` (AISDLC-1830) no changed path means run everything; `undefined` then means that
 * git or pnpm could not say what changed (or AI_SDLC_VERIFY_FULL=1).
 */
export async function firstRoundScope(
  runner: Runner,
  cwd: string,
  touched: readonly string[],
  ledger?: string,
  manual = false,
): Promise<FirstRoundScope | undefined> {
  if (process.env['AI_SDLC_VERIFY_FULL'] === '1') return undefined;
  const mb = await quietGit(runner, cwd)(['merge-base', 'origin/main', 'HEAD']);
  const base = mb.stdout.trim();
  if (mb.code !== 0 || !base) return undefined;
  const files = await changedFiles(runner, cwd, base, ledger);
  if (!files) return undefined;
  if (!manual && (files.length === 0 || files.some((f) => forcesFull(cwd, f)))) return undefined;
  const packages = await pnpmAffected(runner, cwd, files);
  if (!packages) return undefined;
  const whole = new Set(
    manual ? files.filter((f) => PACKAGE_CONFIG.test(f)).map((f) => owningPackageDir(cwd, f)) : [],
  );
  const allRootChecks =
    manual && files.some((f) => owningPackageDir(cwd, f) === '.' && forcesFull(cwd, f));
  const related: Record<string, string[]> = {};
  for (const pkg of touched) {
    if (whole.has(pkg)) continue;
    const own = files
      .filter((f) => f.startsWith(`${pkg}/`) && !f.endsWith('.md') && existsSync(join(cwd, f)))
      .map((f) => f.slice(pkg.length + 1));
    if (own.length > 0) related[pkg] = own;
  }
  return { packages, related, base, ...(allRootChecks ? { allRootChecks } : {}) };
}

/**
 * The packages owning `files` plus their dependents. pnpm gets the directories, not a git ref:
 * its `[<ref>]` filter resolves the changed paths against the main checkout when run in a
 * worktree and returns nothing with exit 0 (AISDLC-2004). `undefined` on a pnpm failure or when
 * a changed package is missing from the answer.
 */
async function pnpmAffected(
  runner: Runner,
  cwd: string,
  files: readonly string[],
): Promise<string[] | undefined> {
  const changed = changedMembers(cwd, files);
  if (changed.length === 0) return [];
  try {
    const r = await runner(
      'pnpm',
      [
        'ls',
        '-r',
        '--depth',
        '-1',
        '--json',
        ...changed.flatMap((d) => ['--filter', `...{./${d}}`]),
      ],
      {
        cwd,
        allowFailure: true,
        env: strippedSessionEnv(),
      },
    );
    if (r.code !== 0) return undefined;
    const parsed: unknown = JSON.parse(r.stdout);
    if (!Array.isArray(parsed)) return undefined;
    const real = (p: string) => (existsSync(p) ? realpathSync(p) : p);
    const root = real(cwd);
    const found = parsed
      .map((x) => (x as { path?: unknown }).path)
      .filter((x): x is string => typeof x === 'string')
      .map((x) => relative(root, real(x)))
      .filter((x) => x !== '' && !x.startsWith('..'))
      .sort();
    return changed.every((d) => found.includes(d)) ? found : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Replace `pnpm test` with: touched packages under `test:coverage` (once each), the untouched
 * packages' plain tests, the root gate chain, then the patch gate (AISDLC-1185). No touched
 * package: the commands are returned unchanged and no gate runs.
 */
export function expandVerifyCommands(
  commands: readonly string[],
  packages: readonly string[],
  headSha: string,
  affected?: readonly string[],
  first?: FirstRoundScope,
): string[] {
  const i = commands.indexOf('pnpm test');
  if (i < 0 || (packages.length === 0 && !affected)) return [...commands];
  const filters = (list: readonly string[]) => list.map((p) => `--filter './${p}'`).join(' ');
  const plain = affected ? affected.filter((p) => !packages.includes(p)) : [];
  const plainCmd = affected
    ? plain.length > 0
      ? [`pnpm -r --no-bail ${filters(plain)} test`]
      : []
    : [`pnpm -r --no-bail ${packages.map((p) => `--filter '!./${p}'`).join(' ')} test`];
  return [
    ...commands.slice(0, i),
    ...packages.map((p) => coverageCommand(p, first?.related[p])),
    ...plainCmd,
    first?.allRootChecks
      ? `${ROOT_TEST_CHAIN_REST} && pnpm lint:runtime-deps`
      : first
        ? ROOT_TEST_CHAIN_REST.replace('pnpm test:gates', gateCommand(first.base))
        : ROOT_TEST_CHAIN_REST,
    ...(packages.length > 0 ? [patchGateCommand(headSha)] : []),
    ...commands.slice(i + 1),
  ];
}

/**
 * Scope of a later round (AISDLC-1188, DEC-0372). After a clean pass, `packages` holds those
 * changed since it plus their dependents; a readable record that is not a clean pass gives the
 * scope of a first round (AISDLC-1817). `undefined` means run everything; it fails closed on an
 * unreadable record, on git or pnpm failure and on every path a first round would run in full.
 * Under `manual` (AISDLC-1830) each of those takes the first round scope instead.
 */
async function laterRoundScope(
  runner: Runner,
  cwd: string,
  recordFile: string,
  touched: readonly string[],
  manual: boolean,
): Promise<{ packages: string[]; first?: FirstRoundScope } | undefined> {
  if (process.env['AI_SDLC_VERIFY_FULL'] === '1') return undefined;
  // The record is `verify-runs/<task-id>.json`; ledger names are the lower-cased task id.
  const ledger = reviewsLedgerRelativePath(basename(recordFile, '.json'));
  const asFirst = async () => {
    const first = await firstRoundScope(runner, cwd, touched, ledger, manual);
    return first ? { packages: first.packages, first } : undefined;
  };
  const everything = async () => (manual ? asFirst() : undefined);
  let rec: Partial<VerifyRunResult>;
  try {
    const parsed: unknown = JSON.parse(readFileSync(recordFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return everything();
    rec = parsed;
  } catch {
    return everything();
  }
  if (rec.ok !== true || rec.clean !== true || !rec.headSha) return asFirst();
  const git = quietGit(runner, cwd);
  if ((await git(['merge-base', '--is-ancestor', rec.headSha, 'HEAD'])).code !== 0)
    return everything();
  const files = await changedFiles(runner, cwd, rec.headSha, ledger);
  if (!files || files.some((f) => forcesFull(cwd, f))) return everything();
  const packages = await pnpmAffected(runner, cwd, files);
  return packages ? { packages } : everything();
}

async function gitOut(runner: Runner, cwd: string, args: string[]): Promise<string> {
  try {
    const r = await runner('git', args, { cwd, allowFailure: true, env: strippedSessionEnv() });
    return r.code === 0 ? r.stdout.trim() : '';
  } catch {
    return '';
  }
}

async function snapshot(runner: Runner, cwd: string) {
  const headSha = await gitOut(runner, cwd, ['rev-parse', 'HEAD']);
  const treeSha = await gitOut(runner, cwd, ['rev-parse', 'HEAD^{tree}']);
  const status = await gitOut(runner, cwd, ['status', '--porcelain']);
  const baseSha = await gitOut(runner, cwd, ['rev-parse', 'origin/main']);
  return { headSha, treeSha, status, baseSha };
}

/** `undefined` when the list cannot be worked out. */
async function coveragePackages(runner: Runner, cwd: string): Promise<string[] | undefined> {
  try {
    const r = await runner('node', ['scripts/list-coverage-packages.mjs'], {
      cwd,
      allowFailure: true,
      env: strippedSessionEnv(),
    });
    if (r.code !== 0) return undefined;
    const parsed: unknown = JSON.parse(r.stdout.trim().split('\n').pop() ?? '');
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return undefined;
  }
}

/**
 * Let the pre-push gate skip a tree this run already covered (AISDLC-1845). The script records
 * nothing for a dirty worktree; a failure here only costs the push a repeated run.
 */
async function recordGatePass(runner: Runner, cwd: string, whole: boolean): Promise<void> {
  const script = 'scripts/record-patch-gate-pass.mjs';
  if (!existsSync(join(cwd, script))) return;
  await runner('node', [script, ...(whole ? ['--whole-packages'] : [])], {
    cwd,
    allowFailure: true,
    env: strippedSessionEnv(),
  }).catch(() => undefined);
}

/** Run every command in order, stopping at the first failure. */
export async function runVerifyCommands(opts: RunVerifyOptions): Promise<VerifyRunResult> {
  const runner = opts.runner ?? defaultRunner;
  const timeout = opts.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS;
  const verifications: Record<VerifyKey, VerificationStatus> = {
    build: 'skipped',
    test: 'skipped',
    lint: 'skipped',
    format: 'skipped',
  };
  const base = opts.developerClaimed ? { developerClaimed: opts.developerClaimed } : {};
  if (opts.commands.length === 0) {
    return { ok: true, skipped: 'docs-only', results: [], verifications, ...base };
  }
  let slot: VerifySlot | undefined;
  // AISDLC-1845: set when the expansion holds the patch gate, so a pass can serve the push.
  let gate: { whole: boolean } | undefined;
  try {
    const before = await snapshot(runner, opts.cwd);
    let commands = opts.commands;
    let affected: string[] | undefined;
    if (!opts.exact && commands.includes('pnpm test')) {
      // Only a repo with the framework's own script gets the chain and patch gate (AISDLC-1360).
      const hasFrameworkScripts = existsSync(join(opts.cwd, 'scripts/list-coverage-packages.mjs'));
      const manual =
        hasFrameworkScripts &&
        process.env['AI_SDLC_VERIFY_FULL'] !== '1' &&
        (await loadFullRuns(runner, opts.cwd)) === 'manual';
      // AISDLC-1830: without a scope `manual` runs no test; the caller retries.
      const noScope = (): VerifyRunResult => {
        const reason =
          'git or pnpm could not say what changed and fullRuns is manual; no test was run (retryable)';
        (opts.slotDeps?.log ?? ((l: string) => console.error(l)))(`[verify] ${reason}`);
        return { ok: false, results: [], verifications, refused: { reason }, ...base };
      };
      if (manual && !before.headSha) return noScope();
      if (before.headSha) {
        const listed = await coveragePackages(runner, opts.cwd);
        if (manual && !listed) return noScope();
        const touched = listed ?? [];
        let first: FirstRoundScope | undefined;
        if (opts.narrowFrom && hasFrameworkScripts) {
          const later = await laterRoundScope(runner, opts.cwd, opts.narrowFrom, touched, manual);
          affected = later?.packages;
          first = later?.first;
        } else if (hasFrameworkScripts) {
          first = await firstRoundScope(runner, opts.cwd, touched, undefined, manual);
          affected = first?.packages;
        }
        if (manual && !affected) return noScope();
        commands = expandVerifyCommands(commands, touched, before.headSha, affected, first);
        if (touched.length > 0) gate = { whole: touched.every((p) => !first?.related[p]) };
      }
    }
    // A full-scope run holds the machine alone; an affected-scope run shares (AISDLC-1378).
    try {
      slot = await acquireVerifySlot(opts.slotsRoot ?? verifySlotsRoot(), opts.slotDeps, {
        exclusive: !affected && opts.commands.includes('pnpm test'),
      });
    } catch (e) {
      const log = opts.slotDeps?.log ?? ((l: string) => console.error(l));
      // AISDLC-1769: a refused wait never starts the suite; the caller retries later.
      if (e instanceof VerifySlotWaitError) {
        const reason = `${e.message}; the suite was not started (retryable)`;
        log(`[verify-slots] ${reason}`);
        return { ok: false, results: [], verifications, refused: { reason }, ...base };
      }
      // best effort: an unwritable slot directory never blocks the gate
      log(`[verify-slots] slot directory unusable (${String(e)}); running this verify unlimited`);
    }
    const run = await runAll({ ...opts, commands }, runner, timeout, verifications, base, slot);
    const after = await snapshot(runner, opts.cwd);
    if (run.ok && gate && before.headSha === after.headSha) {
      await recordGatePass(runner, opts.cwd, gate.whole);
    }
    return {
      ...run,
      scope: affected ? 'affected' : 'full',
      ...(affected ? { scopePackages: affected } : {}),
      headSha: before.headSha,
      baseSha: before.baseSha,
      treeSha: before.treeSha,
      clean: before.headSha === after.headSha && before.status === after.status,
      finishedAt: now().toISOString(),
    };
  } finally {
    slot?.release();
  }
}

async function runAll(
  opts: RunVerifyOptions,
  runner: Runner,
  timeout: number,
  verifications: Record<VerifyKey, VerificationStatus>,
  base: object,
  slot: VerifySlot | undefined,
): Promise<VerifyRunResult> {
  const env = slot ? { AI_SDLC_VITEST_MAX_WORKERS: String(slot.workers) } : undefined;
  const results: VerifyCommandResult[] = [];
  const red: VerifyCommandResult[] = [];
  for (const [index, command] of opts.commands.entries()) {
    const stageOf = opts.stages && index >= opts.stages.from ? opts.stages.command : undefined;
    slot?.heartbeat(); // progress: a run stuck past the stale threshold is reported (AISDLC-1413)
    const started = now().getTime();
    const r = await runner('sh', ['-c', command], {
      cwd: opts.cwd,
      timeout,
      allowFailure: true,
      env: { ...strippedSessionEnv(), ...env },
    });
    // A child that traps SIGTERM exits 0 although the timeout cut it off (AISDLC-1830.1).
    const timedOut = now().getTime() - started >= timeout;
    const passed = r.code === 0 && !timedOut;
    const output = `${r.stdout}${r.stderr ? '\n' + r.stderr : ''}`;
    const tail = tailOf(output, VERIFY_TAIL_LINES);
    const testCounts = isTestCommand(command) ? parseTestCounts(output) : undefined;
    const failingItems =
      r.code !== 0 ? parseFailingItems(stageOf ?? command, output, rootsOf(opts.cwd)) : undefined;
    const res: VerifyCommandResult = {
      command,
      exitCode: r.code,
      timedOut,
      tail,
      summary: summaryOf(passed ? 'passed' : 'failed', testCounts),
      ...(testCounts ? { testCounts } : {}),
      ...(failingItems ? { failingItems } : {}),
      failures: !passed && isTestCommand(command) ? parseTestFailures(output) : [],
    };
    results.push(res);
    const key = verifyKeyFor(command);
    if (key) verifications[key] = passed ? 'passed' : 'failed';
    if (!passed) {
      if (stageOf === undefined) {
        return { ok: false, results, verifications, failing: res, ...base };
      }
      red.push(res);
    }
  }
  if (red.length > 0) {
    const readable = red.every((x) => x.failingItems && !x.timedOut);
    const { failingItems: _, ...first } = red[0]!;
    const failing: VerifyCommandResult = {
      ...first,
      command: opts.stages!.command,
      timedOut: red.some((x) => x.timedOut),
      ...(readable ? { failingItems: [...new Set(red.flatMap((x) => x.failingItems ?? []))] } : {}),
    };
    return { ok: false, results, verifications, failing, ...base };
  }
  return { ok: true, results, verifications, ...base };
}

/** Replace the developer's claimed verifications with the machine-written run result. */
export function applyVerifyRun(dev: DeveloperReturn, run: VerifyRunResult): DeveloperReturn {
  return {
    ...dev,
    verifications: { ...run.verifications },
    verificationSummaries: verifySummaries(run),
    ...(run.scope
      ? {
          verificationScope:
            run.scope === 'affected'
              ? `affected packages: ${run.scopePackages?.join(', ') || 'none'}`
              : 'full',
        }
      : {}),
  };
}

/** True when the developer claimed every non-skipped key green but code found red. */
export function claimedGreenButRed(run: VerifyRunResult): boolean {
  if (run.ok || !run.developerClaimed) return false;
  return KEYS.every((k) => run.developerClaimed![k] !== 'failed');
}

/** Developer feedback for step 5 built from the failing command. */
export function formatVerifyFeedback(run: VerifyRunResult): string {
  const f = run.failing;
  if (!f) return '';
  return [
    `The orchestrator ran \`${f.command}\` in your worktree and it ${
      f.timedOut ? 'timed out' : `exited ${f.exitCode}`
    }. Your reported verifications were not accepted; fix the failure and re-run it yourself.`,
    '',
    ...(f.failures.length > 0 ? ['Failing tests:', ...f.failures.map((x) => `  - ${x}`), ''] : []),
    `Last ${VERIFY_TAIL_LINES} lines of output:`,
    f.tail,
  ].join('\n');
}

/** Persist the run state (best effort) under the artifacts directory. */
export function writeVerifyRunState(
  artifactsDir: string,
  taskId: string,
  run: VerifyRunResult,
): void {
  try {
    const file = join(artifactsDir, 'verify-runs', `${taskId}.json`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(run, null, 2) + '\n');
  } catch {
    // best effort: the gate result already drove the run
  }
}

/** Log a developer-honesty event in the usage ledger (best effort). */
export function recordDeveloperHonestyEvent(
  projectRoot: string,
  taskId: string,
  run: VerifyRunResult,
): void {
  try {
    const file = join(projectRoot, '.ai-sdlc', 'usage', 'developer-honesty.jsonl');
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(
      file,
      JSON.stringify({
        at: now().toISOString(),
        taskId,
        event: 'developer-honesty',
        claimed: run.developerClaimed,
        actual: run.verifications,
        failingCommand: run.failing?.command,
      }) + '\n',
    );
  } catch {
    // best effort
  }
}
