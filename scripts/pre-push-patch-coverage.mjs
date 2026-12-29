#!/usr/bin/env node
/**
 * scripts/pre-push-patch-coverage.mjs — AISDLC-1119
 *
 * Pre-push early copy of the CI patch-coverage gate. It runs `test:coverage` only in
 * the workspace packages whose instrumentable files the diff against origin/main
 * touches, then runs scripts/check-pr-patch-coverage.mjs with the same base/head and
 * the same threshold file (.ai-sdlc/patch-coverage.yaml) CI uses. CI stays the only
 * merge gate; this only moves the signal earlier.
 *
 * Skip: AI_SDLC_SKIP_PATCH_COVERAGE_GATE=1 (or AI_SDLC_BYPASS_ALL_GATES=1).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isInstrumentableFile, listChangedFiles } from './check-pr-patch-coverage.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const MODS_COVERED_PREFIX = 'ai-sdlc-plugin/hooks/hierarchy/';
const MODS_PACKAGE = 'ai-sdlc-plugin/mods';

/** Map instrumentable changed files to the workspace package dirs that own a test:coverage script. */
export function packagesToCover(files, readPkg = defaultReadPkg) {
  const out = new Set();
  for (const file of files) {
    if (!isInstrumentableFile(file)) continue;
    // The hierarchy hooks module is covered by the mods package (its vitest config includes it).
    if (file.startsWith(MODS_COVERED_PREFIX)) {
      if (readPkg(MODS_PACKAGE)?.scripts?.['test:coverage']) out.add(MODS_PACKAGE);
      continue;
    }
    let dir = dirname(file);
    while (dir && dir !== '.') {
      const pkg = readPkg(dir);
      if (pkg) {
        if (pkg.scripts?.['test:coverage']) out.add(dir);
        break;
      }
      dir = dirname(dir);
    }
  }
  return [...out].sort();
}

function defaultReadPkg(dir) {
  const p = join(ROOT, dir, 'package.json');
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) : null;
}

/**
 * Git repository variables a hook inherits from the `git push` process. In a
 * linked worktree GIT_DIR is an absolute path into the SHARED `.git`; a test
 * suite spawned with it inherits it and every `git` call inside a temp fixture
 * then acts on the real repository (incident 2026-10-30: core.bare flipped,
 * branch moved, parent checkout and 45 worktrees deleted).
 */
export const GIT_REPO_ENV_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
];

/** A copy of `env` with every git repository variable removed (never mutates `env`). */
export function gitSafeEnv(env = process.env) {
  const out = { ...env };
  for (const k of GIT_REPO_ENV_VARS) delete out[k];
  // `git -c` overrides (e.g. a trusted push's core.hooksPath) travel via these (AISDLC-1233).
  for (const k of Object.keys(out)) {
    if (k === 'GIT_CONFIG_PARAMETERS' || k.startsWith('GIT_CONFIG_')) delete out[k];
  }
  return out;
}

/**
 * A copy of `env` without the executor session variables (AI_SDLC_EXECUTOR_TASK and
 * AI_SDLC_HIERARCHY_*), so the test child never depends on the ambient session (AISDLC-1137).
 */
export function sessionScrubbedEnv(env = process.env) {
  const out = gitSafeEnv(env);
  for (const k of Object.keys(out)) {
    if (k === 'AI_SDLC_EXECUTOR_TASK' || k.startsWith('AI_SDLC_HIERARCHY_')) delete out[k];
  }
  return out;
}

/**
 * How long the hook waits for a verify slot (AISDLC-1378, AISDLC-1413, AISDLC-1769). Bounded:
 * the coverage run never goes unslotted; it waits its turn, with the slot module naming the
 * holder every 30 s, and past this limit the push is refused with the holder named.
 */
export const SLOT_WAIT_MS = 30 * 60 * 1000;
const SLOTS_MODULE = join(ROOT, 'pipeline-cli', 'dist', 'runtime', 'verify-slots.js');

async function loadSlotsModule() {
  return import(pathToFileURL(SLOTS_MODULE).href);
}

/**
 * Take a host-wide verify slot (shared with the machine verify run, AISDLC-1087) for the coverage
 * run. Returns { env, release, heartbeat }, or { refused } when no slot could be taken: the suite
 * never runs unslotted.
 */
async function takeSlot({ loadSlots, slotDeps, now, sleep, waitMs }) {
  let mod;
  try {
    mod = await loadSlots();
  } catch {
    mod = null;
  }
  if (typeof mod?.verifySlotsRoot !== 'function') {
    return {
      refused:
        'verify-slots module not built or out of date; run `pnpm build` so the coverage run can take a slot',
    };
  }
  const started = now();
  const wait = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  try {
    const slot = await mod.acquireVerifySlot(mod.verifySlotsRoot(), {
      now,
      maxWaitMs: waitMs,
      // the module's wait lines name the holder; they must reach the pushing terminal
      log: (line) => console.error(line),
      ...slotDeps,
      sleep: async (ms) => {
        // backstop for a module without its own bound
        if (now() - started >= waitMs) throw new Error('slot wait timed out');
        await wait(ms);
      },
    });
    return {
      env: { AI_SDLC_VITEST_MAX_WORKERS: String(slot.workers) },
      release: () => slot.release(),
      heartbeat: () => slot.heartbeat?.(),
    };
  } catch (e) {
    if (e instanceof Error && e.name === 'VerifySlotWaitError') return { refused: e.message };
    const timedOut = e instanceof Error && e.message === 'slot wait timed out';
    return { refused: timedOut ? 'no verify slot within the wait' : 'verify slot unavailable' };
  }
}

/** The pass record's threshold input, relative to the repository root. */
const THRESHOLD_FILE = '.ai-sdlc/patch-coverage.yaml';

/**
 * Paths the pipeline rewrites between verification and push (task status, task-file move,
 * review ledger). Nothing under them is instrumentable, so they are not part of what a pass
 * is bound to.
 */
export const LIFECYCLE_PATHS = ['backlog/', '.ai-sdlc/reviews/'];

/**
 * What a passing gate run is bound to (AISDLC-1845): the HEAD tree without LIFECYCLE_PATHS,
 * the merge base with origin/main and the threshold file. `dir` holds the records inside the
 * git common dir, so no branch content can supply one. null (uncommitted change outside
 * LIFECYCLE_PATHS, any failure) means: run the gate and record nothing.
 */
export function gateFacts(env = sessionScrubbedEnv(), root = ROOT) {
  try {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: root,
        encoding: 'utf-8',
        env,
        maxBuffer: 64 * 1024 * 1024,
      }).trim();
    const outside = LIFECYCLE_PATHS.map((p) => `:(exclude)${p}`);
    if (git('status', '--porcelain', '--untracked-files=all', '--', '.', ...outside) !== '') {
      return null;
    }
    // `<mode> <type> <sha>\t<path>` per file
    const entries = git('ls-tree', '-r', '-z', '--full-tree', 'HEAD')
      .split('\0')
      .filter((e) => !LIFECYCLE_PATHS.some((p) => e.slice(e.indexOf('\t') + 1).startsWith(p)));
    return {
      tree: createHash('sha256').update(entries.join('\0')).digest('hex'),
      mergeBase: git('merge-base', 'origin/main', 'HEAD'),
      thresholds: createHash('sha256')
        .update(readFileSync(join(root, THRESHOLD_FILE)))
        .digest('hex'),
      dir: join(
        git('rev-parse', '--path-format=absolute', '--git-common-dir'),
        'ai-sdlc',
        'patch-gate',
      ),
    };
  } catch {
    return null;
  }
}

/**
 * Why no record stands for this run, or null when one does. `scope` = { packages, full }:
 * the packages under coverage, and whether they must run whole. Fails closed.
 */
export function passMismatch(facts, scope) {
  if (!facts) return 'worktree is dirty or its state is unknown';
  let rec;
  try {
    rec = JSON.parse(readFileSync(join(facts.dir, `${facts.tree}.json`), 'utf-8'));
  } catch {
    return 'no readable pass record for this tree';
  }
  if (rec?.tree !== facts.tree) return 'tree differs';
  if (rec.mergeBase !== facts.mergeBase) return 'merge base differs';
  if (rec.thresholds !== facts.thresholds) return 'threshold file differs';
  if (String(rec.packages) !== String(scope.packages)) return 'covered packages differ';
  if (scope.full && rec.full !== true) return 'full scope asked, the recorded run was narrower';
  return null;
}

/** Record a passing run. Best effort: a failed write only costs a repeated run. */
export function writePass(facts, { packages, full }) {
  if (!facts) return;
  const { dir, ...key } = facts;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${key.tree}.json`), JSON.stringify({ ...key, packages, full }));
  } catch {
    // the next push runs the gate
  }
}

/** Package-level changes that must keep the whole package under test:coverage (DEC-0423). */
const FORCE_FULL_FILE = /(^|\/)(package\.json|tsconfig[^/]*\.json|vitest\.[^/]*)$/;

/**
 * Per package, the changed files `vitest related` should start from (relative to the package),
 * or nothing for a package that must run in full (config change, or no surviving file).
 */
export function relatedFilesByPackage(packages, files, exists = (f) => existsSync(join(ROOT, f))) {
  const out = {};
  for (const pkg of packages) {
    const own = files.filter((f) => f.startsWith(`${pkg}/`));
    if (own.some((f) => FORCE_FULL_FILE.test(f))) continue;
    const alive = own
      .filter((f) => !f.endsWith('.md') && exists(f))
      .map((f) => f.slice(pkg.length + 1));
    if (alive.length > 0) out[pkg] = alive;
  }
  return out;
}

/** The pnpm arguments for one package: related files under coverage, else the whole package. */
export function coverageArgs(pkg, related) {
  if (!related || related.length === 0) return ['--filter', `./${pkg}`, 'test:coverage'];
  return [
    '--filter',
    `./${pkg}`,
    'exec',
    'vitest',
    'related',
    '--run',
    '--passWithNoTests',
    '--coverage',
    // A related-only run covers a slice of the package, so every global floor is
    // zeroed here; the patch gate below and CI's full run enforce coverage.
    '--coverage.thresholds.lines=0',
    '--coverage.thresholds.functions=0',
    '--coverage.thresholds.branches=0',
    '--coverage.thresholds.statements=0',
    ...related,
  ];
}

export async function main({
  facts = gateFacts,
  run = spawnSync,
  changed = listChangedFiles,
  log = console.log,
  loadSlots = loadSlotsModule,
  slotDeps = {},
  now = Date.now,
  sleep,
  waitMs = SLOT_WAIT_MS,
} = {}) {
  if (
    process.env.AI_SDLC_SKIP_PATCH_COVERAGE_GATE === '1' ||
    process.env.AI_SDLC_BYPASS_ALL_GATES === '1'
  ) {
    log('[patch-coverage] skipped by env');
    return 0;
  }
  // Children get cwd-based repository discovery only; see GIT_REPO_ENV_VARS.
  const baseEnv = sessionScrubbedEnv();
  const head = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf-8',
    env: baseEnv,
  }).trim();
  const base = 'origin/main';
  const changedFiles = changed({ base, head, cwd: ROOT });
  const packages = packagesToCover(changedFiles);
  const related =
    process.env.AI_SDLC_VERIFY_FULL === '1' ? {} : relatedFilesByPackage(packages, changedFiles);
  if (packages.length === 0) {
    log('[patch-coverage] no instrumentable code changed vs origin/main; skipping coverage run');
    return 0;
  }
  const full = process.env.AI_SDLC_VERIFY_FULL === '1';
  const before = facts(baseEnv);
  const mismatch = passMismatch(before, { packages, full });
  if (mismatch === null) {
    log('[patch-coverage] this tree already passed the gate (AISDLC-1845); no test run');
    return 0;
  }
  log(`[patch-coverage] running the gate: ${mismatch}`);
  const taken = await takeSlot({ loadSlots, slotDeps, now, sleep, waitMs });
  if (taken.refused) {
    log(`[patch-coverage] ${taken.refused}; refusing to run the coverage suite unslotted`);
    return 1;
  }
  const slot = taken;
  const env = { ...baseEnv, ...slot.env };
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    slot.release();
  };
  const onSignal = (sig) => () => {
    release();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  const handlers = ['SIGINT', 'SIGTERM'].map((sig) => [sig, onSignal(sig)]);
  for (const [sig, h] of handlers) process.on(sig, h);
  try {
    const code = runCoverage({
      run,
      packages,
      env,
      base,
      head,
      log,
      related,
      beat: slot.heartbeat,
    });
    // recorded only when nothing moved during the run
    if (code === 0 && before && facts(baseEnv)?.tree === before.tree) {
      writePass(before, { packages, full: Object.keys(related).length === 0 });
    }
    return code;
  } finally {
    release();
    for (const [sig, h] of handlers) process.off(sig, h);
  }
}

function runCoverage({ run, packages, env, base, head, log, related = {}, beat }) {
  for (const pkg of packages) {
    beat?.(); // progress for the slot holder record (AISDLC-1413)
    log(`[patch-coverage] running test:coverage in ${pkg}`);
    const r = run('pnpm', coverageArgs(pkg, related[pkg]), {
      cwd: ROOT,
      stdio: 'inherit',
      env,
    });
    if (r.status !== 0) {
      log(`[patch-coverage] FAIL: test:coverage failed in ${pkg}`);
      return 1;
    }
  }
  const r = run(
    process.execPath,
    [join(ROOT, 'scripts/check-pr-patch-coverage.mjs'), '--base', base, '--head', head],
    { cwd: ROOT, stdio: 'inherit', env },
  );
  return r.status === 0 ? 0 : 1;
}

const isMain =
  process.argv[1] != null && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(await main());
