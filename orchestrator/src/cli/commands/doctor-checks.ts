/**
 * `ai-sdlc doctor` check registry (AISDLC-578).
 *
 * Extends the single attestation-governance check shipped in AISDLC-560
 * (`checkAttestationGovernance` in `doctor.ts`) into a REGISTRY of
 * independent checks. Each check is a pure function of `{ projectDir,
 * adapters }` that returns one or more typed `DoctorCheckResult`s — no
 * console output, no `process.exit`, so every check is hermetically
 * testable with `mkdtemp` fixtures and stubbed adapters.
 *
 * ## Adding a check (the documented extension point)
 *
 * 1. Write a `run(ctx: DoctorRunContext): DoctorCheckResult | DoctorCheckResult[]`
 *    function. Use `ctx.adapters` for every filesystem/subprocess touch —
 *    never import `node:fs`/`node:child_process` directly in a check body,
 *    or it can't be driven hermetically in tests.
 * 2. Optionally write a `fix(ctx): { applied: boolean; detail: string }`
 *    for the SAFE/MECHANICAL subset only (re-syncing a pin, writing a
 *    missing snippet). Never force anything, never touch `.ai-sdlc/**`
 *    content the check didn't itself flag, and make it idempotent —
 *    running `--fix` twice in a row must be a no-op the second time.
 * 3. Append a `{ id, description, run, fix? }` object to `DOCTOR_CHECKS`
 *    below. `id` must be unique and stable — it's the join key for
 *    `--json` consumers and for a future `--report-upstream` (RFC-0045,
 *    NOT built here — this registry's typed result shape is the seam).
 *
 * ## Reuse contract (do NOT reimplement — see AISDLC-578 task body)
 *
 * - Check `plugin-version` shells out to the EXISTING
 *   `ai-sdlc-plugin/hooks/check-plugin-version.js --print` and parses its
 *   own printed status line — it does not re-fetch or re-compare versions
 *   itself. Do not add a third version checker (see also
 *   `mcp-advisor/src/version-check.ts`, which serves a different purpose —
 *   scanning `package.json` dependency versions, not the plugin install).
 * - Check `runtime-deps-pins` shells out to the EXISTING
 *   `ai-sdlc-plugin/scripts/check-stale-runtime-deps.mjs` (AISDLC-580) for
 *   the "does the pin still resolve to what's installed" half of its
 *   answer; the caret-trap detection (`^0.x.y` excludes the next minor,
 *   AISDLC-574) is a few lines of regex, not a parallel resolver.
 * - Check `attestation-governance` wraps `checkAttestationGovernance`
 *   (AISDLC-560) verbatim — it does not re-derive the three-state
 *   classification.
 */

import {
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  mkdirSync,
  unlinkSync,
} from 'node:fs';
import {
  CLIENT_SIDE_ONLY_MESSAGE,
  fetchBranchProtectionStatus,
  isContextPosted,
  postedContextsFromWorkflows,
} from './branch-protection-shared.js';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { parse as parseYaml } from 'yaml';
import {
  createBuiltInJudgmentProvider,
  getJudgmentDefinition,
  isLoopbackUrl,
  isModelAlias,
  judgmentEnforceDowngradeReason,
  loadJudgmentConfig,
  readEnvFileKey,
  loadRequiredCapabilities,
  readCapabilityState,
  resolveJudgmentProvider,
  SCHEMAS,
} from '@ai-sdlc/reference';
import { codexModelsNeeded, codexPreflight } from '@ai-sdlc/pipeline-cli/codex-preflight';
import { resolveMemoryDir } from '@ai-sdlc/pipeline-cli/memory-dir';
import {
  controlConfigDir,
  controlServiceJobInstalled,
  readRegistry,
  readServiceState,
  registryFilePath,
  serviceStateFilePath,
} from '@ai-sdlc/pipeline-cli/control-registry';
import {
  collectDiskReport,
  describeMetric,
  isCrossed,
  type DiskReport,
} from '@ai-sdlc/pipeline-cli/disk-report';
import { resolveWebhookSecret } from '@ai-sdlc/pipeline-cli/webhook-secret';
import { watchdogLabel, watchdogPlistPath } from '@ai-sdlc/pipeline-cli/watchdog-job';
import { now as clockNow } from '../../clock.js';
import {
  RUNTIME_GITIGNORE_PATHS,
  RUNTIME_GITIGNORE_SENTINEL,
  gitCheckIgnoreArgs,
  gitignoreCovers,
  hasSentinelLine,
  insertIntoSentinelBlock,
  interpretCheckIgnoreExit,
  missingRuntimeGitignorePaths,
} from '../../runtime-gitignore.js';
import { checkDecisionRubricShadow } from './doctor-check-skill-shadow.js';
import { diagnoseLegacyWorkflows, migrateLegacyWorkflows } from './init-legacy-workflows.js';
import {
  AI_SDLC_GATE_WORKFLOW,
  HUSKY_PREPUSH_SIGN_SNIPPET,
  hasStaleAttestationSignReference,
  stripStaleAttestationSignBlock,
} from './init-templates.js';
import {
  buildProductionDoctorAdapters,
  checkAttestationGovernance,
  type DoctorAdapters,
} from './doctor.js';

// ── Types ────────────────────────────────────────────────────────────────

export type CheckSeverity = 'pass' | 'warn' | 'fail';

/**
 * One finding. `anonymizableEvidence` is the extension seam for a future
 * `--report-upstream` (separate RFC extending RFC-0025's anonymized
 * pre-filled-issue flow, NOT implemented here) — it must never contain
 * operator-identifying data (paths under the user's home dir, repo slugs,
 * tokens), only shape/version/count facts safe to share verbatim.
 */
export interface DoctorCheckResult {
  id: string;
  severity: CheckSeverity;
  title: string;
  remediation?: string;
  anonymizableEvidence?: Record<string, unknown>;
}

export interface DoctorCheckAdapters extends DoctorAdapters {
  /** Read a file as utf-8; `null` on any failure (missing, unreadable, etc). Never throws. */
  readFile: (path: string) => string | null;
  /**
   * Write a file (creating parent dirs as needed). Only ever called by a
   * check's `fix()` — never by `run()`. Silently swallows failures (the
   * caller reports `applied: false` via its own try/catch if it needs to
   * surface the error).
   */
  writeFile: (path: string, content: string) => void;
  /** Delete a file; only ever called by a check's `fix()`. Optional so existing fixtures stay valid. */
  removeFile?: (path: string) => void;
  /** Delete a directory tree; only ever called by a check's `fix()` (AISDLC-1578). */
  removeDir?: (path: string) => void;
  /** List immediate subdirectory names of `path`; `[]` if missing/unreadable. Never throws. */
  listDir: (path: string) => string[];
  /**
   * Paths of Claude Code transcripts modified since `sinceMs`, newest first
   * (idle-sessions check). Optional so existing adapter fixtures stay valid;
   * absent means the check passes with nothing to inspect.
   */
  recentTranscripts?: (homeDir: string, sinceMs: number) => string[];
  /** List immediate file names of `path`; `[]` if missing/unreadable. Never throws. Optional so older fixtures compile. */
  listFiles?: (path: string) => string[];
  /** Modification time of a file in milliseconds; `null` if missing. Optional so older fixtures compile. */
  fileMtimeMs?: (path: string) => number | null;
  /** Permission bits (`mode & 0o777`) of a file; `null` if missing. Optional so older fixtures compile. */
  fileMode?: (path: string) => number | null;
  /** Whether a process is alive (`kill -0`). Optional so older fixtures compile; absent means dead. */
  isPidAlive?: (pid: number) => boolean;
  /** The `codex` to run for the Codex check; production = `codex`. Absent means not checked. */
  codexBin?: string;
  /** Running Node version, e.g. `22.23.2`. Optional; production = `process.versions.node`. */
  nodeVersion?: () => string;
  /** Production = `node:os.homedir()`. Injectable for hermetic tests. */
  homeDir: () => string;
  /** Production = `process.env`. Injectable so tests don't depend on the real environment. */
  env: NodeJS.ProcessEnv;
}

export function buildProductionCheckAdapters(): DoctorCheckAdapters {
  return {
    ...buildProductionDoctorAdapters(),
    readFile: (p) => {
      try {
        return readFileSync(p, 'utf-8');
      } catch {
        return null;
      }
    },
    writeFile: (p, content) => {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content, 'utf-8');
    },
    removeFile: (p) => unlinkSync(p),
    removeDir: (p) => rmSync(p, { recursive: true, force: true }),
    listDir: (p) => {
      try {
        return readdirSync(p, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name);
      } catch {
        return [];
      }
    },
    recentTranscripts: listRecentTranscripts,
    listFiles: (p) => {
      try {
        return readdirSync(p, { withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => e.name);
      } catch {
        return [];
      }
    },
    fileMtimeMs: (p) => {
      try {
        return statSync(p).mtimeMs;
      } catch {
        return null;
      }
    },
    fileMode: (p) => {
      try {
        return statSync(p).mode & 0o777;
      } catch {
        return null;
      }
    },
    isPidAlive: (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    codexBin: 'codex',
    nodeVersion: () => process.versions.node,
    homeDir: () => homedir(),
    env: process.env,
  };
}

/** Transcripts under `<home>/.claude/projects` touched since `sinceMs`, newest first. */
function listRecentTranscripts(home: string, sinceMs: number): string[] {
  const found: { p: string; m: number }[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl')) {
        try {
          const m = statSync(p).mtimeMs;
          if (m > sinceMs) found.push({ p, m });
        } catch {
          /* skip */
        }
      }
    }
  };
  walk(join(home, '.claude', 'projects'));
  return found.sort((a, b) => b.m - a.m).map((f) => f.p);
}

export interface DoctorRunContext {
  projectDir: string;
  adapters: DoctorCheckAdapters;
  /** Task id for task-scoped checks such as `lease-push-preflight` (`doctor --task <id>`). */
  taskId?: string;
  /** `doctor --codex-denied-call`: also make the call that uses the user's Codex plan. */
  codexDeniedCall?: boolean;
}

export interface DoctorFixResult {
  id: string;
  applied: boolean;
  detail: string;
}

export interface DoctorCheck {
  id: string;
  description: string;
  run: (ctx: DoctorRunContext) => DoctorCheckResult | DoctorCheckResult[];
  /** Present only for checks with a safe, mechanical, idempotent auto-fix. */
  fix?: (ctx: DoctorRunContext) => DoctorFixResult;
}

// ── Shared helpers ──────────────────────────────────────────────────────

/** Minimal semver-triple comparator. Returns >0 if a>b, <0 if a<b, 0 if equal or unparseable. */
function compareSemver(a: string, b: string): number {
  const norm = (s: string) =>
    s
      .replace(/^v/, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10));
  const [aMaj, aMin, aPat] = norm(a);
  const [bMaj, bMin, bPat] = norm(b);
  if (![aMaj, aMin, aPat, bMaj, bMin, bPat].every(Number.isFinite)) return 0;
  if (aMaj !== bMaj) return aMaj - bMaj;
  if (aMin !== bMin) return aMin - bMin;
  return aPat - bPat;
}

function readJson(ctx: DoctorRunContext, path: string): unknown {
  const raw = ctx.adapters.readFile(path);
  if (raw == null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function readPluginVersion(ctx: DoctorRunContext, pluginDir: string): string | undefined {
  const manifest = readJson(ctx, join(pluginDir, 'plugin.json')) as
    { version?: string } | undefined;
  return manifest?.version;
}

/** Which resolution branch produced a `ResolvedPluginInstall`. */
export type PluginInstallSource = 'env' | 'marketplace' | 'node_modules' | 'repo-local';

export interface ResolvedPluginInstall {
  path: string;
  version?: string;
  source: PluginInstallSource;
}

/** One `ai-sdlc@*` entry of `~/.claude/plugins/installed_plugins.json` (AISDLC-1327). */
export interface PluginInstallEntry {
  scope: string;
  projectPath?: string;
  installPath: string;
  version?: string;
}

/** Read the `ai-sdlc@*` install entries; `undefined` when the registry file is missing or unreadable. */
function readPluginInstallEntries(ctx: DoctorRunContext): PluginInstallEntry[] | undefined {
  const registry = readJson(
    ctx,
    join(ctx.adapters.homeDir(), '.claude', 'plugins', 'installed_plugins.json'),
  ) as { plugins?: Record<string, unknown> } | undefined;
  if (!registry || typeof registry.plugins !== 'object' || registry.plugins === null) {
    return undefined;
  }
  const entries: PluginInstallEntry[] = [];
  for (const [key, list] of Object.entries(registry.plugins)) {
    if (!key.startsWith('ai-sdlc@') || !Array.isArray(list)) continue;
    for (const raw of list) {
      const e = raw as Record<string, unknown> | null;
      if (!e || typeof e.installPath !== 'string') continue;
      entries.push({
        scope: typeof e.scope === 'string' ? e.scope : '',
        projectPath: typeof e.projectPath === 'string' ? e.projectPath : undefined,
        installPath: e.installPath,
        version: typeof e.version === 'string' ? e.version : undefined,
      });
    }
  }
  return entries;
}

/**
 * The install entry of the project: the `project`/`local` entry whose
 * `projectPath` is the project dir or its nearest ancestor, else the `user`
 * entry (AISDLC-1327).
 */
function selectPluginInstallEntry(
  entries: PluginInstallEntry[],
  projectDir: string,
): PluginInstallEntry | undefined {
  const dir = resolve(projectDir);
  let best: PluginInstallEntry | undefined;
  for (const e of entries) {
    if ((e.scope !== 'project' && e.scope !== 'local') || !e.projectPath) continue;
    const base = resolve(e.projectPath);
    if (dir !== base && !dir.startsWith(base.endsWith('/') ? base : `${base}/`)) continue;
    if (!best || resolve(best.projectPath!).length < base.length) best = e;
  }
  return best ?? entries.find((e) => e.scope === 'user');
}

function findRegisteredInstall(ctx: DoctorRunContext): ResolvedPluginInstall | undefined {
  const entries = readPluginInstallEntries(ctx);
  if (!entries) return undefined;
  const entry = selectPluginInstallEntry(entries, ctx.projectDir);
  if (!entry || !ctx.adapters.exists(entry.installPath)) return undefined;
  return {
    path: entry.installPath,
    version: entry.version ?? readPluginVersion(ctx, entry.installPath),
    source: 'marketplace',
  };
}

/**
 * Scan `~/.claude/plugins/cache/*&#47;ai-sdlc/*` for the marketplace-installed
 * cache, picking the SEMVER-highest version directory (AISDLC-586: a lexical
 * string sort previously picked "0.9.0" over "0.18.0" because `9 > 1` as
 * characters — this cost an adopter a doctor run that audited a plugin
 * version 9 releases stale). Returns `undefined` when the cache root doesn't
 * exist or no version directory has a `plugin.json`.
 */
function findMarketplaceInstall(ctx: DoctorRunContext): ResolvedPluginInstall | undefined {
  const { adapters } = ctx;
  const cacheRoot = join(adapters.homeDir(), '.claude', 'plugins', 'cache');
  const marketplaceDirs = adapters.listDir(cacheRoot);

  let best: { version: string; dir: string } | undefined;
  for (const marketplace of marketplaceDirs) {
    const aiSdlcRoot = join(cacheRoot, marketplace, 'ai-sdlc');
    const versionDirs = adapters.listDir(aiSdlcRoot);
    for (const version of versionDirs) {
      const candidate = join(aiSdlcRoot, version);
      if (!adapters.exists(join(candidate, 'plugin.json'))) continue;
      if (!best || compareSemver(version, best.version) > 0) {
        best = { version, dir: candidate };
      }
    }
  }
  if (!best) return undefined;
  return { path: best.dir, version: best.version, source: 'marketplace' };
}

/**
 * Resolve the installed `ai-sdlc-plugin` package tree (the directory
 * containing `plugin.json`, `.claude-plugin/plugin.json`, and `hooks/`),
 * along with which resolution branch produced it and its declared version.
 *
 * Resolution order (AISDLC-586 — reordered to audit the plugin Claude Code
 * actually LOADED instead of a stale dev checkout that happens to share a
 * project root):
 *
 *   1. `CLAUDE_PLUGIN_ROOT` / `CLAUDE_PLUGIN_DIR` env var — set by Claude
 *      Code when running inside a plugin context, or exported manually.
 *      This is the harness's own signal for "this is what got loaded" and
 *      always wins when present.
 *   2. The install entry of the project in
 *      `~/.claude/plugins/installed_plugins.json` (AISDLC-1327), then, as the
 *      last resort, the marketplace cache (`~/.claude/plugins/cache/*&#47;ai-sdlc/*`),
 *      SEMVER-highest version directory. This is the real install for the
 *      overwhelming majority of operators and adopters.
 *   3. `<projectDir>/node_modules/ai-sdlc-plugin` — an adopter that vendored
 *      the plugin as an npm dependency.
 *   4. `<projectDir>/ai-sdlc-plugin` — the ai-sdlc monorepo itself, or an
 *      adopter using a `directory`-source marketplace pointed at a checked-
 *      out copy. Demoted to LAST resort: previously this ranked #2, so
 *      running `ai-sdlc doctor` from (or near) a monorepo checkout silently
 *      shadowed the marketplace install Claude Code had actually loaded.
 *
 * Returns `undefined` when none of the candidates look like a real plugin
 * install (checked via presence of `plugin.json`).
 */
export function resolvePluginInstall(ctx: DoctorRunContext): ResolvedPluginInstall | undefined {
  const { adapters, projectDir } = ctx;

  const envRoot = adapters.env.CLAUDE_PLUGIN_ROOT || adapters.env.CLAUDE_PLUGIN_DIR;
  if (envRoot && adapters.exists(join(envRoot, 'plugin.json'))) {
    return { path: envRoot, version: readPluginVersion(ctx, envRoot), source: 'env' };
  }

  const marketplace = findRegisteredInstall(ctx) ?? findMarketplaceInstall(ctx);
  if (marketplace) return marketplace;

  const nodeModulesDir = join(projectDir, 'node_modules', 'ai-sdlc-plugin');
  if (adapters.exists(join(nodeModulesDir, 'plugin.json'))) {
    return {
      path: nodeModulesDir,
      version: readPluginVersion(ctx, nodeModulesDir),
      source: 'node_modules',
    };
  }

  const repoLocalDir = join(projectDir, 'ai-sdlc-plugin');
  if (adapters.exists(join(repoLocalDir, 'plugin.json'))) {
    return {
      path: repoLocalDir,
      version: readPluginVersion(ctx, repoLocalDir),
      source: 'repo-local',
    };
  }

  return undefined;
}

/** Backward-compat convenience wrapper — every existing check only needs the path. */
export function resolvePluginDir(ctx: DoctorRunContext): string | undefined {
  return resolvePluginInstall(ctx)?.path;
}

// ── Check 1: plugin version ─────────────────────────────────────────────

export function checkPluginVersion(ctx: DoctorRunContext): DoctorCheckResult {
  const pluginDir = resolvePluginDir(ctx);
  if (!pluginDir) {
    return {
      id: 'plugin-version',
      severity: 'warn',
      title: 'ai-sdlc plugin install not detected on this machine',
      remediation: '/plugin marketplace add ai-sdlc-framework/ai-sdlc && /plugin install ai-sdlc',
    };
  }

  const scriptPath = join(pluginDir, 'hooks', 'check-plugin-version.js');
  if (!ctx.adapters.exists(scriptPath)) {
    return {
      id: 'plugin-version',
      severity: 'warn',
      title: `plugin found at ${pluginDir} but hooks/check-plugin-version.js is missing — install looks incomplete`,
      remediation: 'Reinstall: /plugin uninstall ai-sdlc && /plugin install ai-sdlc',
    };
  }

  const result = ctx.adapters.runCommand('node', [scriptPath, '--print']);
  const output = result.stdout || '';
  const installed = output.match(/Installed:\s*v?(\S+)/i)?.[1];
  const latestRaw = output.match(/Latest:\s*v?(\S+)/i)?.[1];
  const latest = latestRaw && latestRaw !== 'unknown' ? latestRaw : undefined;

  if (/✓ up to date/.test(output)) {
    return {
      id: 'plugin-version',
      severity: 'pass',
      title: `ai-sdlc plugin up to date (v${installed ?? 'unknown'})`,
      anonymizableEvidence: { installed, latest },
    };
  }
  if (/⚠ stale/.test(output)) {
    return {
      id: 'plugin-version',
      severity: 'warn',
      title: `ai-sdlc plugin v${installed ?? 'unknown'} installed, v${latest ?? 'unknown'} available`,
      remediation: '/plugin update ai-sdlc && /reload-plugins',
      anonymizableEvidence: { installed, latest },
    };
  }
  return {
    id: 'plugin-version',
    severity: 'warn',
    title:
      'could not determine plugin version staleness (marketplace unreachable or version unknown)',
    remediation: 'Check network connectivity, then re-run `ai-sdlc doctor`',
    anonymizableEvidence: { installed, latest },
  };
}

// ── Check 2: runtimeDependencies pins ────────────────────────────────────

const CARET_ZERO_TRAP = /^\^0\.\d+\.\d+/;

export function checkRuntimeDepsPins(ctx: DoctorRunContext): DoctorCheckResult[] {
  const pluginDir = resolvePluginDir(ctx);
  if (!pluginDir) {
    return [
      {
        id: 'runtime-deps-pins',
        severity: 'warn',
        title: 'plugin install not found — skipped runtimeDependencies pin check',
      },
    ];
  }

  const manifest = readJson(ctx, join(pluginDir, 'plugin.json')) as
    { runtimeDependencies?: Record<string, string> } | undefined;
  if (!manifest) {
    return [
      {
        id: 'runtime-deps-pins',
        severity: 'fail',
        title: `${join(pluginDir, 'plugin.json')} missing or invalid JSON`,
        remediation: 'Reinstall the plugin',
      },
    ];
  }

  const results: DoctorCheckResult[] = [];
  const deps = manifest.runtimeDependencies ?? {};

  for (const [name, pin] of Object.entries(deps)) {
    if (typeof pin === 'string' && CARET_ZERO_TRAP.test(pin)) {
      // Caret semantics differ within 0.x: `^0.m.p` (m>0) locks to the
      // minor and excludes the next minor (^0.19.0 excludes 0.20.0),
      // whereas `^0.0.p` locks to the exact patch and excludes the next
      // patch too. Render an accurate example for each subset.
      const caretDetail = /^\^0\.0\./.test(pin)
        ? 'a caret-0.0.x range — locks to the exact patch (e.g. ^0.0.5 excludes 0.0.6)'
        : 'a caret-0.x range — excludes the next minor (e.g. ^0.19.0 excludes 0.20.0)';
      results.push({
        id: `runtime-deps-caret-trap:${name}`,
        severity: 'warn',
        title: `${name} pin "${pin}" is ${caretDetail}`,
        remediation: `Verify compatibility, then widen the pin for ${name} (AISDLC-574)`,
        anonymizableEvidence: { package: name, pin },
      });
    }
  }

  const staleScript = join(pluginDir, 'scripts', 'check-stale-runtime-deps.mjs');
  if (ctx.adapters.exists(staleScript)) {
    const out = ctx.adapters.runCommand('node', [staleScript, pluginDir]);
    const lines = out.stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      const [name, installed, target, pin] = line.split('\t');
      if (!name) continue;
      results.push({
        id: `runtime-deps-stale:${name}`,
        severity: 'warn',
        title: `${name} installed v${installed}, but pin ${pin} now resolves to v${target}`,
        remediation: `bash "${join(pluginDir, 'scripts', 'install-runtime-deps.sh')}"`,
        anonymizableEvidence: { package: name, installed, target, pin },
      });
    }
  }

  if (results.length === 0) {
    results.push({
      id: 'runtime-deps-pins',
      severity: 'pass',
      title: 'runtimeDependencies pins resolve and no caret-0.x traps detected',
    });
  }
  return results;
}

export function fixRuntimeDepsPins(ctx: DoctorRunContext): DoctorFixResult {
  const pluginDir = resolvePluginDir(ctx);
  if (!pluginDir) {
    return { id: 'runtime-deps-pins', applied: false, detail: 'plugin install not found' };
  }
  const installScript = join(pluginDir, 'scripts', 'install-runtime-deps.sh');
  if (!ctx.adapters.exists(installScript)) {
    return {
      id: 'runtime-deps-pins',
      applied: false,
      detail: `${installScript} not found — nothing to run`,
    };
  }
  const result = ctx.adapters.runCommand('bash', [installScript]);
  return {
    id: 'runtime-deps-pins',
    applied: result.exitCode === 0,
    detail:
      result.exitCode === 0
        ? `re-ran ${installScript} to re-sync runtime dep pins`
        : `install-runtime-deps.sh exited ${result.exitCode}`,
  };
}

// ── Check 3: manifest agreement ───────────────────────────────────────────

export function checkManifestsAgree(ctx: DoctorRunContext): DoctorCheckResult {
  const pluginDir = resolvePluginDir(ctx);
  if (!pluginDir) {
    return {
      id: 'manifests-agree',
      severity: 'warn',
      title: 'plugin install not found — skipped manifest-agreement check',
    };
  }

  const rootPath = join(pluginDir, 'plugin.json');
  const nestedPath = join(pluginDir, '.claude-plugin', 'plugin.json');
  const root = readJson(ctx, rootPath) as
    { version?: string; runtimeDependencies?: Record<string, string> } | undefined;
  const nested = readJson(ctx, nestedPath) as
    { version?: string; runtimeDependencies?: Record<string, string> } | undefined;

  if (!root || !nested) {
    return {
      id: 'manifests-agree',
      severity: 'fail',
      title: `one or both plugin manifests missing/invalid: ${rootPath}, ${nestedPath}`,
      remediation: 'Reinstall the plugin',
    };
  }

  const diffs: string[] = [];
  if (root.version !== nested.version) {
    diffs.push(`version (${root.version ?? 'unset'} vs ${nested.version ?? 'unset'})`);
  }
  if (
    JSON.stringify(root.runtimeDependencies ?? {}) !==
    JSON.stringify(nested.runtimeDependencies ?? {})
  ) {
    diffs.push('runtimeDependencies');
  }

  if (diffs.length > 0) {
    return {
      id: 'manifests-agree',
      severity: 'fail',
      title: `plugin.json and .claude-plugin/plugin.json disagree on: ${diffs.join(', ')}`,
      remediation:
        '`ai-sdlc doctor --fix` copies plugin.json → .claude-plugin/plugin.json (AISDLC-558)',
      anonymizableEvidence: { diffs },
    };
  }

  return {
    id: 'manifests-agree',
    severity: 'pass',
    title: 'plugin.json and .claude-plugin/plugin.json agree',
  };
}

export function fixManifestsAgree(ctx: DoctorRunContext): DoctorFixResult {
  const pluginDir = resolvePluginDir(ctx);
  if (!pluginDir) {
    return { id: 'manifests-agree', applied: false, detail: 'plugin install not found' };
  }
  const rootPath = join(pluginDir, 'plugin.json');
  const nestedPath = join(pluginDir, '.claude-plugin', 'plugin.json');
  const rootRaw = ctx.adapters.readFile(rootPath);
  if (rootRaw == null) {
    return { id: 'manifests-agree', applied: false, detail: `${rootPath} missing — cannot sync` };
  }
  // `doctor --fix` never writes outside the repository root (AISDLC-1240): a
  // plugin install under ~/.claude/plugins/cache is the operator's to change.
  const rel = relative(resolve(ctx.projectDir), resolve(nestedPath));
  if (rel.startsWith('..') || isAbsolute(rel)) {
    const cmd = `cp "${rootPath}" "${nestedPath}"`;
    return {
      id: 'manifests-agree',
      applied: false,
      detail: `not writing outside the repository: ${nestedPath}. Run this yourself: ${cmd}`,
    };
  }
  // Root `plugin.json` is treated as the source of truth: it's the one
  // release-please's `extra-files` config bumps directly (AISDLC-574).
  // Idempotent — re-running with already-synced manifests is a no-op write.
  ctx.adapters.writeFile(nestedPath, rootRaw);
  return {
    id: 'manifests-agree',
    applied: true,
    detail: `copied ${rootPath} → ${nestedPath}`,
  };
}

// ── Check 7: attestation governance (reuse of AISDLC-560) ────────────────

export function checkAttestationGovernanceCheck(ctx: DoctorRunContext): DoctorCheckResult {
  const gov = checkAttestationGovernance(ctx.projectDir, ctx.adapters);

  if (gov.reviewPairingError) {
    return {
      id: 'attestation-governance',
      severity: 'fail',
      title: gov.reviewPairingError,
      remediation:
        'Require 1 or more approving reviews on the protected branch, or set spec.governance.allowMerge: onGreenClean in .ai-sdlc/agent-role.yaml with ai-sdlc/pr-ready required',
      anonymizableEvidence: { state: gov.state, allowMerge: gov.allowMerge, approvingReviews: 0 },
    };
  }

  if (
    gov.state === 'fully-configured' &&
    gov.branchProtection.requiresBacklogDrift === false &&
    ctx.adapters.exists(join(ctx.projectDir, 'backlog'))
  ) {
    return {
      id: 'attestation-governance',
      severity: 'warn',
      title:
        'branch protection requires `ai-sdlc/pr-ready` but not the `Backlog Drift` context — the AISDLC-388 contract needs both',
      remediation:
        'Add `Backlog Drift` to the required status checks on the protected branch (Settings > Branches), or re-run `ai-sdlc init --add branch-protection`',
      anonymizableEvidence: { state: gov.state, requiresBacklogDrift: false },
    };
  }

  if (gov.state === 'fully-configured') {
    return {
      id: 'attestation-governance',
      severity: 'pass',
      title: gov.branchProtection.requiresApprovingReview
        ? 'Attestation artifacts installed and branch protection enforces ai-sdlc/pr-ready + approving review'
        : 'Attestation artifacts installed and branch protection enforces ai-sdlc/pr-ready as the review control (0 approving reviews with allowMerge: onGreenClean)',
    };
  }

  const evidence: Record<string, unknown> = {
    state: gov.state,
    artifactsPresent: gov.artifactsPresent,
    branchProtectionChecked: gov.branchProtection.checked,
  };

  if (gov.artifactsPresent && gov.branchProtection.apiUnavailable) {
    return {
      id: 'attestation-governance',
      severity: 'fail',
      title: CLIENT_SIDE_ONLY_MESSAGE,
      remediation:
        'Branch protection is unavailable (HTTP 403, GitHub Free private repo). Merge only through cli-merge-if-eligible, or make the repo public / upgrade the plan and run `ai-sdlc init --add branch-protection`.',
      anonymizableEvidence: { ...evidence, enforcement: 'client-side' },
    };
  }

  if (gov.branchProtection.requiresAttestationDirectly) {
    return {
      id: 'attestation-governance',
      severity: 'fail',
      title:
        'branch protection requires `ai-sdlc/attestation` directly — it is audit-only by design (AISDLC-388) and should not gate merges on its own',
      remediation: 'Require `ai-sdlc/pr-ready` instead of `ai-sdlc/attestation` directly',
      anonymizableEvidence: evidence,
    };
  }

  return {
    id: 'attestation-governance',
    severity: 'warn',
    title:
      gov.state === 'neither'
        ? 'No attestation infrastructure installed'
        : 'Attestation artifacts present but not enforced (audit-only)',
    remediation: gov.closingCommand,
    anonymizableEvidence: evidence,
  };
}

// ── Check: required contexts are posted by a workflow (AISDLC-1352) ──────

/**
 * Compares the live required status contexts on the protected branch with
 * the names the repository's workflows post (job names, plus `codecov/*`
 * when a workflow uses `codecov/codecov-action`). A required context nobody
 * posts can never pass. Reports `warn` "not checked" (never pass) when the
 * comparison cannot run.
 */
export function checkRequiredContextsPosted(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'required-contexts-posted';
  const prot = fetchBranchProtectionStatus(ctx.adapters, ctx.projectDir);
  if (!prot.checked) {
    return {
      id,
      severity: 'warn',
      title: `required contexts not checked: ${prot.error ?? 'branch protection unreadable'}`,
      anonymizableEvidence: { checked: false },
    };
  }
  const dir = join(ctx.projectDir, '.github', 'workflows');
  const files = (ctx.adapters.listFiles?.(dir) ?? []).filter((f) => /\.ya?ml$/.test(f));
  const texts = files
    .map((f) => ctx.adapters.readFile(join(dir, f)))
    .filter((t): t is string => t !== null);
  if (texts.length === 0) {
    return {
      id,
      severity: 'warn',
      title: 'required contexts not checked: no workflow files found in .github/workflows',
      anonymizableEvidence: { checked: false },
    };
  }
  const posted = postedContextsFromWorkflows(texts);
  const missing = (prot.requiredContexts ?? []).filter((c) => !isContextPosted(c, posted));
  if (missing.length > 0) {
    return {
      id,
      severity: 'fail',
      title: `branch protection requires ${missing.map((c) => `\`${c}\``).join(', ')} but no workflow posts it, so no pull request can satisfy protection`,
      remediation:
        'Remove the context from the required status checks (Settings > Branches), add a workflow job with that name, or upload coverage with codecov/codecov-action for codecov contexts',
      anonymizableEvidence: { missing },
    };
  }
  return {
    id,
    severity: 'pass',
    title: 'every required status context is posted by a workflow',
  };
}

// ── Check: reviewer-attribution resolver reachability (AISDLC-623) ───────

/**
 * Verifies `resolve-transcript-task-id.sh` — the reviewer-attribution
 * resolver the Bash-capable reviewer subagents (code-reviewer, test-
 * reviewer, correctness-reviewer, and their -codex variants) invoke at
 * Step 0 — is actually bundled into the resolved plugin install's
 * `scripts/` directory.
 *
 * This is read-only / advisory (WARN, never FAIL): AISDLC-623 made the
 * resolver fail-SOFT when it's missing entirely (each reviewer synthesizes
 * its own unique unattributed id inline rather than refusing), so a broken
 * bundle no longer bricks review — but an operator should still know their
 * plugin install is missing this file, since it means every review from
 * this install runs unattributed until the bundle is repaired.
 */
export function checkReviewerAttributionResolver(ctx: DoctorRunContext): DoctorCheckResult {
  const install = resolvePluginInstall(ctx);
  if (!install) {
    return {
      id: 'reviewer-attribution-resolver',
      severity: 'pass',
      title: 'no plugin install detected — reviewer-attribution resolver check skipped',
    };
  }

  const resolverPath = join(install.path, 'scripts', 'resolve-transcript-task-id.sh');
  if (ctx.adapters.exists(resolverPath)) {
    return {
      id: 'reviewer-attribution-resolver',
      severity: 'pass',
      title:
        'reviewer-attribution resolver (resolve-transcript-task-id.sh) is bundled with the plugin install',
    };
  }

  return {
    id: 'reviewer-attribution-resolver',
    severity: 'warn',
    title: `resolve-transcript-task-id.sh not found under ${resolverPath} — reviewer subagents will run with unattributed transcripts`,
    remediation:
      'Reinstall or update the plugin: /plugin uninstall ai-sdlc && /plugin install ai-sdlc',
    anonymizableEvidence: { installSource: install.source, resolverPath },
  };
}

// ── Check: stale plugin install entries (AISDLC-1327) ─────────────────────

/**
 * Read-only: reports `ai-sdlc@*` install entries pinned below the newest
 * cached version, and fails when the current project's entry points at a
 * missing folder. It never deletes a cache folder or edits the registry.
 */
export function checkPluginInstallEntries(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'plugin-install-entries';
  const entries = readPluginInstallEntries(ctx);
  if (!entries) {
    return { id, severity: 'pass', title: 'no plugin install registry found' };
  }

  const current = selectPluginInstallEntry(entries, ctx.projectDir);
  if (current && !ctx.adapters.exists(current.installPath)) {
    return {
      id,
      severity: 'fail',
      title: `install entry of this project points at a missing folder ${current.installPath}`,
      remediation: 'Reinstall the plugin: /plugin uninstall ai-sdlc && /plugin install ai-sdlc',
      anonymizableEvidence: { installPath: current.installPath },
    };
  }

  const newest = findMarketplaceInstall(ctx)?.version;
  if (!newest) {
    return {
      id,
      severity: 'pass',
      title: 'no cached plugin version to compare install entries to',
    };
  }
  const stale = entries.filter((e) => {
    const v = e.version ?? basename(e.installPath);
    return compareSemver(v, newest) < 0;
  });
  if (stale.length === 0) {
    return {
      id,
      severity: 'pass',
      title: `every install entry is at the newest version (v${newest})`,
    };
  }
  const described = stale.map(
    (e) => `${e.projectPath ?? `(${e.scope})`} at v${e.version ?? basename(e.installPath)}`,
  );
  return {
    id,
    severity: 'warn',
    title: `install entries pinned below the newest cached v${newest}: ${described.join('; ')}`,
    remediation:
      'Update the plugin in each listed project (/plugin update ai-sdlc); doctor never deletes cache folders or edits the registry',
    anonymizableEvidence: { newest, staleCount: stale.length },
  };
}

// ── Check: multi-install ambiguity (AISDLC-586) ───────────────────────────

/**
 * Detects the exact situation that motivated AISDLC-586: a repo-local dev
 * checkout (`<projectDir>/ai-sdlc-plugin`) coexisting with a marketplace
 * cache install that disagree on version. `resolvePluginInstall` now audits
 * the marketplace install in that case (see its docstring), but a silent
 * "wrong one used to be audited" bug deserves a visible signal, not just a
 * quiet behavior change.
 */
export function checkPluginInstallAmbiguity(ctx: DoctorRunContext): DoctorCheckResult {
  const { adapters, projectDir } = ctx;
  const repoLocalDir = join(projectDir, 'ai-sdlc-plugin');
  const repoLocalPresent = adapters.exists(join(repoLocalDir, 'plugin.json'));
  const marketplace = findMarketplaceInstall(ctx);

  if (!repoLocalPresent || !marketplace) {
    return {
      id: 'plugin-install-ambiguity',
      severity: 'pass',
      title: 'no ambiguous multi-install situation detected',
    };
  }

  const repoLocalVersion = readPluginVersion(ctx, repoLocalDir);
  if (repoLocalVersion === marketplace.version) {
    return {
      id: 'plugin-install-ambiguity',
      severity: 'pass',
      title: `repo-local dev checkout and marketplace install agree (v${marketplace.version ?? 'unknown'})`,
    };
  }

  return {
    id: 'plugin-install-ambiguity',
    severity: 'warn',
    title:
      `multiple plugin installs detected and disagree on version — ` +
      `repo-local ${repoLocalDir} (v${repoLocalVersion ?? 'unknown'}) vs. ` +
      `marketplace ${marketplace.path} (v${marketplace.version ?? 'unknown'}); ` +
      'doctor audits the marketplace install (the one Claude Code actually loaded)',
    remediation:
      'Reconcile the dev checkout with the marketplace version, or remove it if it is stale',
    anonymizableEvidence: {
      repoLocalVersion,
      marketplaceVersion: marketplace.version,
    },
  };
}

// ── Check 11: marketplace-catalog-vs-source version drift ────────────────

function deepFindNamedVersion(node: unknown, name: string, depth = 0): string | undefined {
  if (node == null || depth > 6) return undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = deepFindNamedVersion(item, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (obj.name === name && typeof obj.version === 'string') return obj.version;
    for (const value of Object.values(obj)) {
      const found = deepFindNamedVersion(value, name, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

export function checkMarketplaceCatalogDrift(ctx: DoctorRunContext): DoctorCheckResult {
  const catalogPath = join(
    ctx.adapters.homeDir(),
    '.claude',
    'plugins',
    'plugin-catalog-cache.json',
  );
  const catalog = readJson(ctx, catalogPath);
  if (catalog === undefined) {
    return {
      id: 'marketplace-catalog-drift',
      severity: 'pass',
      title: 'no marketplace catalog cache found — nothing to compare',
    };
  }

  const catalogVersion = deepFindNamedVersion(catalog, 'ai-sdlc');
  const pluginDir = resolvePluginDir(ctx);
  const scriptPath = pluginDir && join(pluginDir, 'hooks', 'check-plugin-version.js');

  if (!catalogVersion || !scriptPath || !ctx.adapters.exists(scriptPath)) {
    return {
      id: 'marketplace-catalog-drift',
      severity: 'warn',
      title: 'insufficient data to compare marketplace catalog cache vs. source-of-truth version',
    };
  }

  const result = ctx.adapters.runCommand('node', [scriptPath, '--print']);
  const latestRaw = result.stdout.match(/Latest:\s*v?(\S+)/i)?.[1];
  const sourceLatest = latestRaw && latestRaw !== 'unknown' ? latestRaw : undefined;

  if (!sourceLatest) {
    return {
      id: 'marketplace-catalog-drift',
      severity: 'warn',
      title:
        'could not resolve source-of-truth latest version to compare against the catalog cache',
    };
  }

  if (compareSemver(sourceLatest, catalogVersion) > 0) {
    return {
      id: 'marketplace-catalog-drift',
      severity: 'fail',
      title: `marketplace catalog cache reports v${catalogVersion} but the source serves v${sourceLatest} — /plugin will misreport "already at latest"`,
      remediation:
        '/plugin marketplace update <name>, then /plugin update ai-sdlc && /reload-plugins',
      anonymizableEvidence: { catalogVersion, sourceLatest },
    };
  }

  return {
    id: 'marketplace-catalog-drift',
    severity: 'pass',
    title: 'marketplace catalog cache matches source-of-truth version',
    anonymizableEvidence: { catalogVersion, sourceLatest },
  };
}

// ── Check 12: npm dist-tag vs. plugin-pin reachability ────────────────────

export function checkNpmDistTagReachability(ctx: DoctorRunContext): DoctorCheckResult[] {
  const pluginDir = resolvePluginDir(ctx);
  if (!pluginDir) {
    return [
      {
        id: 'npm-dist-tag-reachability',
        severity: 'warn',
        title: 'plugin install not found — skipped npm dist-tag reachability check',
      },
    ];
  }

  const manifest = readJson(ctx, join(pluginDir, 'plugin.json')) as
    { runtimeDependencies?: Record<string, string> } | undefined;
  if (!manifest) {
    return [
      {
        id: 'npm-dist-tag-reachability',
        severity: 'fail',
        title: `${join(pluginDir, 'plugin.json')} missing or invalid JSON`,
      },
    ];
  }

  const results: DoctorCheckResult[] = [];
  const deps = manifest.runtimeDependencies ?? {};

  for (const [name, pin] of Object.entries(deps)) {
    if (typeof pin !== 'string') continue;
    // `--` stops npm option parsing so a name/pin that begins with '-'
    // (from a hand-edited manifest) is never mistaken for a flag.
    const out = ctx.adapters.runCommand('npm', ['view', '--', `${name}@${pin}`, 'version']);
    const resolved = out.stdout.trim().split('\n').filter(Boolean).pop();
    if (out.exitCode !== 0 || !resolved) {
      // Distinguish a genuine "the registry replied and this version does
      // not exist" (E404 → a real pin bug, `fail`) from "npm could not
      // reach the registry at all" (offline / DNS / timeout / rate-limit →
      // a transient environment condition, `warn`). Failing closed on the
      // latter would flip doctor's default exit code to 1 on an air-gapped
      // CI runner or during a brief npm outage — a false positive unrelated
      // to repo config. This mirrors the fail-open stance of the other
      // network-touching checks (plugin-version, marketplace-catalog-drift).
      const stderr = out.stderr ?? '';
      const notFound = /\bE404\b|404 Not Found|is not in this registry|no such package/i.test(
        stderr,
      );
      if (out.exitCode !== 0 && !notFound) {
        results.push({
          id: `npm-dist-tag:${name}`,
          severity: 'warn',
          title: `${name}@${pin} could not be checked — npm registry unreachable (offline, DNS failure, timeout, or rate-limited)`,
          remediation: `Re-run with network access: npm view ${name}@${pin} version`,
          anonymizableEvidence: { package: name, pin },
        });
        continue;
      }
      results.push({
        id: `npm-dist-tag:${name}`,
        severity: 'fail',
        title: `${name}@${pin} did not resolve on the npm registry — pin references an unpublished/non-existent version`,
        remediation: `npm view ${name}@${pin} version`,
        anonymizableEvidence: { package: name, pin },
      });
      continue;
    }
    results.push({
      id: `npm-dist-tag:${name}`,
      severity: 'pass',
      title: `${name}@${pin} resolves to v${resolved}`,
      anonymizableEvidence: { package: name, pin, resolved },
    });
  }

  if (results.length === 0) {
    results.push({
      id: 'npm-dist-tag-reachability',
      severity: 'pass',
      title: 'no runtimeDependencies pins to check',
    });
  }
  return results;
}

// ── Check: usage ingest liveness (RFC-0050) ───────────────────────────────

interface UsageIngestRecord {
  lastOutcome?: string;
  lastLiveAt?: string;
  lastDegradedReason?: string;
}

/**
 * Reports the time of the last successful usage ingest, read from the
 * capability state file the ingester writes (`_capabilities/state.json`) under
 * `$ARTIFACTS_DIR` or the machine usage directory only; a copy committed under
 * the repository is never read. A
 * degraded last outcome warns; a repo that has never ingested passes with a
 * hint, since ingestion is additive and optional.
 */
export function checkUsageIngest(ctx: DoctorRunContext): DoctorCheckResult {
  const { env } = ctx.adapters;
  // The ingester reports into $ARTIFACTS_DIR when set, else into the
  // machine-level usage directory (it often runs detached with no repo cwd).
  const usageDir = env.AI_SDLC_USAGE_DIR ?? join(ctx.adapters.homeDir(), '.ai-sdlc', 'usage');
  const candidates = [...(env.ARTIFACTS_DIR ? [env.ARTIFACTS_DIR] : []), usageDir];
  let rec: UsageIngestRecord | undefined;
  for (const dir of candidates) {
    const raw = ctx.adapters.readFile(join(dir, '_capabilities', 'state.json'));
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as { capabilities?: Record<string, UsageIngestRecord> };
      const caps = parsed.capabilities;
      rec = caps && Object.hasOwn(caps, 'usage.ingest') ? caps['usage.ingest'] : undefined;
    } catch {
      rec = undefined;
    }
    if (rec) break;
  }
  const last = rec?.lastLiveAt ? `last successful ingest ${rec.lastLiveAt}` : undefined;
  if (rec?.lastOutcome === 'degraded') {
    const reason = rec.lastDegradedReason ? ` (${rec.lastDegradedReason})` : '';
    return {
      id: 'usage-ingest',
      severity: 'warn',
      title: `usage ingest degraded${reason}${last ? `; ${last}` : '; no successful ingest recorded'}`,
      remediation: 'Run `cli-usage ingest` and check the reason above.',
      anonymizableEvidence: { lastOutcome: 'degraded', lastLiveAt: rec.lastLiveAt ?? null },
    };
  }
  if (last) {
    return { id: 'usage-ingest', severity: 'pass', title: `usage ingest live; ${last}` };
  }
  return {
    id: 'usage-ingest',
    severity: 'pass',
    title: 'usage ingest has not run yet (run `cli-usage ingest` to build the usage ledger)',
  };
}

// ── Idle polling sessions (AISDLC-765) ───────────────────────────────────

export const IDLE_POLL_WARN_MINUTES = 30;
const IDLE_POLL_MAX_CALLS = 4;

/**
 * Minutes a transcript has been polling empty: the trailing run of turns that
 * each end in a noop `ScheduleWakeup` within a few model calls. 0 when the
 * session's last turn did real work. Only timestamps and tool names are read.
 */
export function idlePollingMinutes(transcript: string): number {
  let runStart: number | undefined;
  let last = 0;
  let calls = 0;
  let noop = false;
  const closeTurn = (): void => {
    if (calls === 0) return;
    if (noop && calls <= IDLE_POLL_MAX_CALLS) runStart ??= firstTs;
    else runStart = undefined;
  };
  let firstTs = 0;
  for (const line of transcript.split('\n')) {
    if (!line) continue;
    let j: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (j.type === 'user') {
      const raw = j.message?.content;
      const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
      if (!/tool_result/.test(text.slice(0, 200))) {
        closeTurn();
        calls = 0;
        noop = false;
      }
      continue;
    }
    if (j.type !== 'assistant' || !j.message?.usage) continue;
    const t = Date.parse(j.timestamp);
    if (!Number.isFinite(t)) continue;
    if (calls === 0) firstTs = t;
    calls++;
    last = t;
    if (
      (Array.isArray(j.message.content) ? j.message.content : []).some(
        (b: any) => b?.type === 'tool_use' && b.name === 'ScheduleWakeup' && !!b.input?.noop, // eslint-disable-line @typescript-eslint/no-explicit-any
      )
    )
      noop = true;
  }
  closeTurn();
  return runStart === undefined ? 0 : Math.round((last - runStart) / 60_000);
}

/**
 * Warns when a recently active session has polled empty (noop wakeups with no
 * real work) for over 30 minutes. A session counts as live when its transcript
 * changed in the last hour. Passes silently-worded when none is found.
 */
export function checkIdleSessions(ctx: DoctorRunContext): DoctorCheckResult {
  const list = ctx.adapters.recentTranscripts;
  const now = clockNow().getTime();
  const paths = list ? list(ctx.adapters.homeDir(), now - 60 * 60_000) : [];
  const idle: number[] = [];
  for (const p of paths.slice(0, 20)) {
    const text = ctx.adapters.readFile(p);
    if (text === null) continue;
    const mins = idlePollingMinutes(text);
    if (mins > IDLE_POLL_WARN_MINUTES) idle.push(mins);
  }
  if (idle.length === 0) {
    return { id: 'idle-sessions', severity: 'pass', title: 'no session is polling empty' };
  }
  return {
    id: 'idle-sessions',
    severity: 'warn',
    title: `${idle.length} session(s) polling empty for over ${IDLE_POLL_WARN_MINUTES} minutes (longest ${Math.max(...idle)} min)`,
    remediation:
      'Stop the idle loop or lengthen its interval; run `cli-usage audit --days 7` to see what idle polling costs.',
    anonymizableEvidence: { idleSessionCount: idle.length, longestIdleMinutes: Math.max(...idle) },
  };
}

// ── Context retrieval hook that only fails (AISDLC-1766) ─────────────────

export const CONTEXT_FAILURE_MIN_ROWS = 20;
const CONTEXT_FAILURE_WINDOW_MS = 7 * 24 * 60 * 60_000;

/** The `cli-context` the surfacing hook would run; mirrors `resolveCli` in the plugin hook. */
function resolveHookContextCli(ctx: DoctorRunContext): string | undefined {
  const { env } = ctx.adapters;
  if (env.AI_SDLC_CONTEXT_CLI) return env.AI_SDLC_CONTEXT_CLI;
  const bin = 'cli-context.mjs';
  const pluginDir = resolvePluginDir(ctx);
  const candidates = [
    ...(env.PIPELINE_CLI_BIN ? [join(env.PIPELINE_CLI_BIN, bin)] : []),
    ...(pluginDir
      ? [
          join(pluginDir, 'node_modules', '@ai-sdlc', 'pipeline-cli', 'bin', bin),
          join(pluginDir, '..', 'pipeline-cli', 'bin', bin),
        ]
      : []),
  ];
  return candidates.find((c) => ctx.adapters.exists(c));
}

/**
 * The surfacing hook fails open, so a broken `cli-context` is otherwise invisible. Warns when
 * every load row of the last 7 days (at least 20 of them) is `error` or `timeout`.
 */
export function checkContextRetrieval(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'context-retrieval';
  const dir = join(ctx.projectDir, '.ai-sdlc', 'context', 'sessions');
  const since = clockNow().getTime() - CONTEXT_FAILURE_WINDOW_MS;
  const counts = { error: 0, timeout: 0, other: 0 };
  for (const name of ctx.adapters.listFiles?.(dir) ?? []) {
    if (!name.endsWith('.jsonl')) continue;
    for (const line of (ctx.adapters.readFile(join(dir, name)) ?? '').split('\n')) {
      let row: { kind?: unknown; at?: unknown; outcome?: unknown } | null;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (!row || (row.kind !== undefined && row.kind !== 'load')) continue;
      if (!(Date.parse(String(row.at)) >= since)) continue;
      if (row.outcome === 'error' || row.outcome === 'timeout') counts[row.outcome]++;
      else counts.other++;
    }
  }
  const failed = counts.error + counts.timeout;
  if (counts.other > 0 || failed < CONTEXT_FAILURE_MIN_ROWS) {
    return { id, severity: 'pass', title: 'context retrieval: no sign of a hook that only fails' };
  }
  const cli = resolveHookContextCli(ctx);
  return {
    id,
    severity: 'warn',
    title: `context retrieval: all ${failed} load rows of the last 7 days failed (${counts.error} error, ${counts.timeout} timeout)`,
    remediation: cli
      ? `The hook resolves cli-context to ${cli}; run \`node ${cli} query test\` to see why it fails.`
      : 'No cli-context was found. Run `ai-sdlc-plugin/scripts/install-runtime-deps.sh` or set AI_SDLC_CONTEXT_CLI.',
    anonymizableEvidence: { ...counts, cliFound: cli !== undefined },
  };
}

// ── Orphaned vitest workers (AISDLC-681) ─────────────────────────────────

/** Parse `ps` etime (`[[dd-]hh:]mm:ss`) to seconds; `undefined` if unparseable. */
export function parseEtimeSeconds(etime: string): number | undefined {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(etime.trim());
  if (!m) return undefined;
  const [, d, h, mi, se] = m;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(mi) * 60 + Number(se);
}

const ORPHAN_MIN_AGE_SECONDS = 120;
/**
 * vitest sets its process title to `node (vitest N)` / `node (vitest)` on both
 * macOS and Linux; forks workers can also show their `vitest/dist/workers/`
 * entrypoint. Anything else merely mentioning "vitest" (vitest.config.ts args,
 * launchd jobs) is NOT matched.
 */
const VITEST_WORKER_COMMAND = /\(vitest(?: \d+)?\)|[\\/]vitest[\\/]dist[\\/]workers[\\/]/;

/**
 * Warns on vitest pool workers whose parent is pid 1 (orphaned by a killed
 * test run) older than two minutes, and prints the kill command. Returns NO
 * result when there are none, so a healthy machine sees nothing.
 */
export function checkOrphanedVitestWorkers(ctx: DoctorRunContext): DoctorCheckResult[] {
  const ps = ctx.adapters.runCommand('ps', ['-axo', 'pid=,ppid=,etime=,command=']);
  if (ps.exitCode !== 0)
    return [
      {
        id: 'orphaned-vitest-workers',
        severity: 'warn',
        title: 'the process table was not read (`ps` failed)',
        remediation: 'Run `ps -axo pid=,ppid=,etime=,command=` to see the error.',
      },
    ];
  const orphans: number[] = [];
  for (const line of ps.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const [, pid, ppid, etime, command] = m;
    if (ppid !== '1' || !VITEST_WORKER_COMMAND.test(command)) continue;
    const age = parseEtimeSeconds(etime);
    if (age !== undefined && age > ORPHAN_MIN_AGE_SECONDS) orphans.push(Number(pid));
  }
  if (orphans.length === 0)
    return [
      { id: 'orphaned-vitest-workers', severity: 'pass', title: 'no orphaned vitest workers' },
    ];
  return [
    {
      id: 'orphaned-vitest-workers',
      severity: 'warn',
      title: `${orphans.length} orphaned vitest worker process(es) (parent pid 1, older than 2 minutes)`,
      remediation: `Verify these pids are orphaned vitest workers (ps -p <pid>), then kill them: kill ${orphans.join(' ')}`,
      anonymizableEvidence: { orphanCount: orphans.length },
    },
  ];
}

// ── Runtime ignore entries ──────────────────────────────────────────────

/** Whether git (or, when it cannot answer, the .gitignore text) ignores `entry`. */
function runtimeEntryIgnored(
  ctx: DoctorRunContext,
  gitignore: string | null,
  entry: string,
): boolean {
  // git is the authority (it sees broader lines, `.ai-sdlc/*` with a later `!`, nested
  // .gitignore files); the text reading is the fallback when git cannot be asked.
  const git = interpretCheckIgnoreExit(
    ctx.adapters.runCommand('git', gitCheckIgnoreArgs(ctx.projectDir, entry)).exitCode,
  );
  return git ?? (gitignore !== null && gitignoreCovers(gitignore, entry));
}

/**
 * Every path in RUNTIME_GITIGNORE_PATHS is written by the framework and never
 * reviewed (AISDLC-1331). One that git does not ignore shows up as untracked and
 * makes Step 0.5 refuse to dispatch, so a missing entry is a `fail`.
 */
export function checkRuntimeGitignore(ctx: DoctorRunContext): DoctorCheckResult {
  const gitignore = ctx.adapters.readFile(join(ctx.projectDir, '.gitignore'));
  const missing = RUNTIME_GITIGNORE_PATHS.filter(
    (entry) => !runtimeEntryIgnored(ctx, gitignore, entry),
  );
  if (missing.length === 0) {
    return {
      id: 'runtime-gitignore',
      severity: 'pass',
      title: '.gitignore ignores every AI-SDLC runtime path',
    };
  }
  return {
    id: 'runtime-gitignore',
    severity: 'fail',
    title: `${gitignore === null ? 'no .gitignore found' : '.gitignore'}: runtime paths not ignored (untracked, they block Step 0.5): ${missing.join(', ')}`,
    remediation:
      'Run `ai-sdlc doctor --fix` (or `ai-sdlc init`, or `ai-sdlc execute`) to add them to the runtime block, and remove any later `!` line that re-includes them.',
    anonymizableEvidence: { gitignorePresent: gitignore !== null, missingCount: missing.length },
  };
}

/** `doctor --fix`: add the missing entries the way `init` does. Idempotent. */
export function fixRuntimeGitignore(ctx: DoctorRunContext): DoctorFixResult {
  const existing = ctx.adapters.readFile(join(ctx.projectDir, '.gitignore')) ?? '';
  const missing = missingRuntimeGitignorePaths(existing, (entry) =>
    runtimeEntryIgnored(ctx, existing, entry),
  );
  if (missing.length === 0) {
    return { id: 'runtime-gitignore', applied: false, detail: 'every runtime path is ignored' };
  }
  let next: string;
  if (hasSentinelLine(existing)) {
    next = insertIntoSentinelBlock(existing, missing);
  } else {
    const block = `${RUNTIME_GITIGNORE_SENTINEL}\n${missing.join('\n')}\n`;
    next = existing.length > 0 ? `${existing.trimEnd()}\n${block}` : block;
  }
  ctx.adapters.writeFile(join(ctx.projectDir, '.gitignore'), next);
  return {
    id: 'runtime-gitignore',
    applied: true,
    detail: `added to .gitignore: ${missing.join(', ')}`,
  };
}

// ── Worktree git hooks (AISDLC-693) ─────────────────────────────────────

interface HooksState {
  dir: string | null;
  hasPrePush: boolean;
}

/**
 * Ask git where hooks live for the checkout at `checkout` (never assuming
 * `.husky`) and whether that directory holds an executable `pre-push`.
 */
function readHooksState(ctx: DoctorRunContext, checkout: string): HooksState {
  const r = ctx.adapters.runCommand('git', ['-C', checkout, 'rev-parse', '--git-path', 'hooks']);
  const out = r.stdout.trim();
  if (r.exitCode !== 0 || out === '') return { dir: null, hasPrePush: false };
  const dir = resolve(checkout, out);
  const exec = ctx.adapters.runCommand('test', ['-x', join(dir, 'pre-push')]);
  return { dir, hasPrePush: exec.exitCode === 0 };
}

/** Worktrees under `<project>/.worktrees/` whose hooks directory has no executable pre-push. */
function findWorktreesWithoutHooks(ctx: DoctorRunContext): string[] {
  const root = join(ctx.projectDir, '.worktrees');
  return ctx.adapters
    .listDir(root)
    .map((name) => join(root, name))
    .filter((wt) => !readHooksState(ctx, wt).hasPrePush);
}

/**
 * A worktree whose hooks directory is missing runs no pre-commit, commit-msg or
 * pre-push hook, silently (husky's `.husky/_` is generated by `prepare`). Reports
 * the affected worktrees when the main checkout HAS a pre-push hook; quiet when it
 * has none (no hook expected, e.g. an adopter without husky) or when every
 * worktree is fine. Severity is `warn`, like the other local-state findings with a
 * mechanical fix: nothing is broken until someone commits from such a worktree.
 */
export function checkWorktreeHooks(ctx: DoctorRunContext): DoctorCheckResult[] {
  const main = readHooksState(ctx, ctx.projectDir);
  if (!main.hasPrePush)
    return [
      {
        id: 'worktree-hooks',
        severity: 'pass',
        title: 'not applicable: the main checkout has no pre-push hook',
      },
    ];
  const affected = findWorktreesWithoutHooks(ctx);
  if (affected.length === 0)
    return [
      { id: 'worktree-hooks', severity: 'pass', title: 'every worktree has its pre-push hook' },
    ];
  const names = affected.map((wt) => basename(wt));
  return [
    {
      id: 'worktree-hooks',
      severity: 'warn',
      title: `${affected.length} worktree(s) have no executable pre-push hook (main checkout has one at ${main.dir}): ${names.join(', ')}`,
      remediation:
        'Run `ai-sdlc doctor --fix` (runs `pnpm run prepare` in each affected worktree that has node_modules), or run `pnpm run prepare` in the worktree yourself. A worktree with no hooks directory runs no gate at all.',
      anonymizableEvidence: { affectedCount: affected.length },
    },
  ];
}

/**
 * `--fix`: run `pnpm run prepare` in each affected worktree that has
 * `node_modules`; report those without one as skipped (an install is a heavier
 * action than a doctor fix should take). Idempotent: a repaired worktree is no
 * longer affected.
 */
export function fixWorktreeHooks(ctx: DoctorRunContext): DoctorFixResult {
  if (!readHooksState(ctx, ctx.projectDir).hasPrePush) {
    return { id: 'worktree-hooks', applied: false, detail: 'no pre-push hook expected' };
  }
  const fixed: string[] = [];
  const failed: string[] = [];
  const skipped: string[] = [];
  for (const wt of findWorktreesWithoutHooks(ctx)) {
    const name = basename(wt);
    if (!ctx.adapters.exists(join(wt, 'node_modules'))) {
      skipped.push(name);
      continue;
    }
    ctx.adapters.runCommand('pnpm', ['--dir', wt, 'run', 'prepare']);
    (readHooksState(ctx, wt).hasPrePush ? fixed : failed).push(name);
  }
  const parts = [
    fixed.length ? `prepared: ${fixed.join(', ')}` : '',
    failed.length ? `prepare did not create hooks: ${failed.join(', ')}` : '',
    skipped.length ? `skipped (no node_modules, install first): ${skipped.join(', ')}` : '',
  ].filter(Boolean);
  return {
    id: 'worktree-hooks',
    applied: fixed.length > 0,
    detail: parts.length ? parts.join('; ') : 'no affected worktrees',
  };
}

/** AISDLC-799: GitHub Actions queue pressure thresholds for the `ci-queue` check. */
export const CI_QUEUE_MAX_QUEUED = 40;
export const CI_QUEUE_MAX_OLDEST_MINUTES = 15;

/**
 * AISDLC-799: warns when the Actions job queue is saturated (queued runs above
 * {@link CI_QUEUE_MAX_QUEUED} or the oldest queued run older than
 * {@link CI_QUEUE_MAX_OLDEST_MINUTES} minutes). The 2026-10-10 incident showed
 * saturation only as missing merges. Read-only; quiet when `gh` is unavailable,
 * unauthenticated or returns something unparseable.
 */
export function checkCiQueue(ctx: DoctorRunContext): DoctorCheckResult[] {
  const r = ctx.adapters.runCommand('gh', [
    'run',
    'list',
    '--status',
    'queued',
    '--json',
    'createdAt',
    '--limit',
    '500',
  ]);
  if (r.exitCode !== 0)
    return [
      {
        id: 'ci-queue',
        severity: 'warn',
        title: 'the GitHub Actions queue was not read: `gh run list` failed',
        remediation: 'Run `gh auth login` and check the repository remote.',
      },
    ];
  let runs: unknown;
  try {
    runs = JSON.parse(r.stdout);
  } catch {
    runs = undefined;
  }
  if (!Array.isArray(runs))
    return [
      {
        id: 'ci-queue',
        severity: 'warn',
        title: 'the GitHub Actions queue was not read: unexpected gh output',
        remediation: 'Run `gh run list` to see the error.',
      },
    ];
  const times = (runs as Array<{ createdAt?: unknown }>)
    .map((x) => (typeof x.createdAt === 'string' ? Date.parse(x.createdAt) : NaN))
    .filter((t) => !Number.isNaN(t));
  const oldestMin =
    times.length === 0
      ? 0
      : Math.max(0, Math.floor((clockNow().getTime() - Math.min(...times)) / 60_000));
  const tooMany = runs.length > CI_QUEUE_MAX_QUEUED;
  const tooOld = oldestMin > CI_QUEUE_MAX_OLDEST_MINUTES;
  if (!tooMany && !tooOld)
    return [{ id: 'ci-queue', severity: 'pass', title: 'GitHub Actions queue is healthy' }];
  return [
    {
      id: 'ci-queue',
      severity: 'warn',
      title: `GitHub Actions queue is saturated: ${runs.length} queued (limit ${CI_QUEUE_MAX_QUEUED}), oldest queued ${oldestMin} min (limit ${CI_QUEUE_MAX_OLDEST_MINUTES})`,
      remediation:
        'Run `node pipeline-cli/bin/cli-ci.mjs queue` to see the per-workflow breakdown, then `node pipeline-cli/bin/cli-ci.mjs sweep --dry-run` (drop `--dry-run` to cancel stale-head and duplicate queued runs).',
      anonymizableEvidence: { queued: runs.length, oldestQueuedMinutes: oldestMin },
    },
  ];
}

/**
 * AISDLC-1061: the dispatch host's hierarchy hooks module must report `loaded` in
 * `<board>/handoff/module-<name>.json`, refreshed every tick (30 s). A refused, absent or stale
 * module means no ticks, wakes or rotations while `status` shows every session healthy.
 */
export function checkHierarchyModule(ctx: DoctorRunContext): DoctorCheckResult[] {
  const board = join(ctx.projectDir, '.ai-sdlc', 'dispatch');
  const id = 'hierarchy-module';
  const raw = ctx.adapters.readFile(join(board, 'hierarchy.json'));
  if (raw === null) {
    return [
      {
        id,
        severity: 'warn',
        title: 'not set up yet: no hierarchy roster (.ai-sdlc/dispatch/hierarchy.json)',
        remediation: 'Run `cli-hierarchy up` to start the dispatch host.',
      },
    ];
  }
  let sessions: unknown;
  try {
    sessions = (JSON.parse(raw) as { sessions?: unknown }).sessions;
  } catch {
    sessions = undefined;
  }
  if (!Array.isArray(sessions)) {
    return [
      {
        id,
        severity: 'fail',
        title:
          'the hierarchy roster (.ai-sdlc/dispatch/hierarchy.json) is unreadable or has no sessions list',
        remediation:
          'Inspect or delete the file, then run `cli-hierarchy down` and `cli-hierarchy up`.',
      },
    ];
  }
  const bad: string[] = [];
  let running = 0;
  for (const e of sessions as Array<Record<string, unknown>>) {
    if (e.role !== 'operator-dispatch' || e.status !== 'running') continue;
    if (typeof e.name !== 'string') continue;
    running++;
    let h: { state?: unknown; reason?: unknown; at?: unknown } = {};
    try {
      const text = ctx.adapters.readFile(join(board, 'handoff', `module-${e.name}.json`));
      if (text !== null) h = JSON.parse(text) as typeof h;
    } catch {
      /* unreadable counts as absent */
    }
    const at = typeof h.at === 'string' ? Date.parse(h.at) : NaN;
    const reason = typeof h.reason === 'string' && h.reason ? `: ${h.reason}` : '';
    if (h.state === 'refused') bad.push(`${e.name} refused${reason}`);
    else if (h.state === 'failing') bad.push(`${e.name} failing${reason}`);
    else if (h.state !== 'loaded') bad.push(`${e.name} absent`);
    else if (Number.isNaN(at) || clockNow().getTime() - at > 120_000)
      bad.push(`${e.name} stale (no heartbeat)`);
  }
  if (running === 0) {
    return [
      {
        id,
        severity: 'warn',
        title: 'the roster has no running dispatch session, so nothing ticks or wakes',
        remediation: 'Run `cli-hierarchy up` to start the dispatch host.',
      },
    ];
  }
  if (bad.length === 0) {
    return [{ id, severity: 'pass', title: 'the dispatch host hierarchy hooks module is loaded' }];
  }
  return [
    {
      id: 'hierarchy-module',
      severity: 'fail',
      title: `the dispatch host's hierarchy hooks module is not loaded, so there are no ticks, wakes or rotations: ${bad.join('; ')}`,
      remediation:
        "Fix the module error (see docs/operations/cli-hierarchy.md, 'Module absent'), rebuild, then run `cli-hierarchy down --role operator-dispatch` and `cli-hierarchy up`.",
      anonymizableEvidence: { affectedCount: bad.length },
    },
  ];
}

/**
 * AISDLC-1524: a repository with a hierarchy configured (a roster under `.ai-sdlc/dispatch`) expects its
 * gap-watchdog launchd job to be installed and loaded; without it a stall of the host is silent.
 * Not applicable (a pass, never a warning) when no hierarchy is configured, and off macOS (no launchd).
 */
export function checkWatchdogJob(ctx: DoctorRunContext): DoctorCheckResult[] {
  const board = join(ctx.projectDir, '.ai-sdlc', 'dispatch');
  const id = 'watchdog-job';
  if (ctx.adapters.readFile(join(board, 'hierarchy.json')) === null) {
    return [{ id, severity: 'pass', title: 'not applicable: no hierarchy is configured here' }];
  }
  if (process.platform !== 'darwin') {
    return [{ id, severity: 'pass', title: 'not applicable: no launchd on this platform' }];
  }
  const label = watchdogLabel(board);
  const plist = watchdogPlistPath(ctx.adapters.homeDir(), label);
  const fix = 'Run `cli-hierarchy up` to install the watchdog job.';
  if (!ctx.adapters.exists(plist)) {
    return [
      {
        id,
        severity: 'warn',
        title: `the gap watchdog job ${label} is not installed`,
        remediation: fix,
      },
    ];
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  const r = ctx.adapters.runCommand('launchctl', ['print', `gui/${uid}/${label}`]);
  if (r.exitCode !== 0) {
    return [
      {
        id,
        severity: 'warn',
        title: `the gap watchdog job ${label} is installed but not loaded`,
        remediation: fix,
      },
    ];
  }
  return [{ id, severity: 'pass', title: `the gap watchdog job ${label} is loaded` }];
}

/** The token file the service writes beside its registry (RFC-0066). */
const CONTROL_TOKEN_FILE = 'control-service.token';

/**
 * AISDLC-1571 (RFC-0066): the local control service is opt-in. With its launchd job not installed there
 * is nothing to check and nothing fails. With the job installed: the service answers (its state file
 * names a live pid, the way the watchdog reads it; no connection is opened), the token file has mode
 * 0600, and this project is in the registry.
 */
export function checkControlService(ctx: DoctorRunContext): DoctorCheckResult[] {
  const id = 'control-service';
  const home = ctx.adapters.homeDir();
  const env = { ...ctx.adapters.env, HOME: home };
  if (!controlServiceJobInstalled(env)) {
    return [
      { id, severity: 'pass', title: 'not applicable: the control service is not installed' },
    ];
  }
  const configDir = controlConfigDir(env, home);
  const out: DoctorCheckResult[] = [];
  const state = readServiceState(serviceStateFilePath(configDir));
  if (!state || !(ctx.adapters.isPidAlive?.(state.pid) ?? false)) {
    out.push({
      id,
      severity: 'warn',
      title: 'the control service job is installed and the service is not answering',
      remediation:
        'Run `cli-hierarchy service status`; if it stays down, see the Troubleshooting section of docs/operations/control-service-runbook.md.',
    });
  }
  const token = join(configDir, CONTROL_TOKEN_FILE);
  const mode = ctx.adapters.fileMode?.(token) ?? null;
  if (mode === null) {
    out.push({
      id,
      severity: 'warn',
      title: `the control service token file ${token} is missing`,
      remediation: 'Restart the service: it writes a new token at every start.',
    });
  } else if (mode !== 0o600 && process.platform !== 'win32') {
    // Windows has no mode bits; the service sets the file's access list when it writes it.
    out.push({
      id,
      severity: 'warn',
      title: `the control service token file ${token} has mode ${mode.toString(8).padStart(3, '0')}, not 600`,
      remediation: `Run \`chmod 600 ${token}\`, then restart the service (the token changes at each start).`,
    });
  }
  const project = resolve(ctx.projectDir);
  const registered = readRegistry(registryFilePath(configDir)).some(
    (root) => project === root || project.startsWith(root + sep),
  );
  if (!registered) {
    out.push({
      id,
      severity: 'warn',
      title: `this project is not registered with the control service (${project})`,
      remediation: 'Run `cli-hierarchy up` in this project, or add it from the desktop app.',
    });
  }
  if (out.length === 0) {
    return [
      {
        id,
        severity: 'pass',
        title: 'the control service answers, its token file is 0600 and this project is registered',
      },
    ];
  }
  return out;
}

const LAUNCHD_JOB_PREFIX = 'com.ai-sdlc.';

/** The loaded `com.ai-sdlc.*` jobs whose plist file no longer exists (AISDLC-1578). */
function orphanedLaunchdJobs(
  ctx: DoctorRunContext,
): { label: string; plist: string; uid: number }[] {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  const list = ctx.adapters.runCommand('launchctl', ['list']);
  if (list.exitCode !== 0) return [];
  const labels = list.stdout
    .split('\n')
    .map((l) => l.trim().split(/\s+/)[2])
    .filter((l): l is string => !!l && l.startsWith(LAUNCHD_JOB_PREFIX));
  const orphans: { label: string; plist: string; uid: number }[] = [];
  for (const label of labels) {
    const printed = ctx.adapters.runCommand('launchctl', ['print', `gui/${uid}/${label}`]);
    const plist = /^\s*path = (.+)$/m.exec(printed.stdout)?.[1]?.trim();
    if (plist && !ctx.adapters.exists(plist)) orphans.push({ label, plist, uid });
  }
  return orphans;
}

/** The `ai-sdlc-bootstrap-*` temp directory a leaked smoke job was loaded from, or undefined. */
function bootstrapTempDir(plist: string): string | undefined {
  const m = /^(.*[\\/]ai-sdlc-bootstrap-[^\\/]+)[\\/]/.exec(plist);
  return m?.[1];
}

/**
 * AISDLC-1578: a loaded `com.ai-sdlc.*` launchd job whose plist file is gone keeps firing forever (the
 * bootstrap smoke leaked 156 of them). Lists each; `--fix` boots it out. A job whose plist exists is
 * never touched.
 */
export function checkOrphanedLaunchdJobs(ctx: DoctorRunContext): DoctorCheckResult[] {
  const id = 'orphaned-launchd-jobs';
  if (process.platform !== 'darwin') {
    return [{ id, severity: 'pass', title: 'not applicable: no launchd on this platform' }];
  }
  const orphans = orphanedLaunchdJobs(ctx);
  if (orphans.length === 0) {
    return [{ id, severity: 'pass', title: 'no loaded com.ai-sdlc job has a missing plist' }];
  }
  return [
    {
      id,
      severity: 'warn',
      title: `${orphans.length} loaded com.ai-sdlc job(s) have no plist file: ${orphans
        .slice(0, 5)
        .map((o) => o.label)
        .join(', ')}${orphans.length > 5 ? ', ...' : ''}`,
      remediation: 'Run `ai-sdlc doctor --fix` to boot them out.',
      anonymizableEvidence: { affectedCount: orphans.length },
    },
  ];
}

/** Boot out each orphaned job and delete its `ai-sdlc-bootstrap-*` temp directory. Idempotent. */
export function fixOrphanedLaunchdJobs(ctx: DoctorRunContext): DoctorFixResult {
  const id = 'orphaned-launchd-jobs';
  if (process.platform !== 'darwin') {
    return { id, applied: false, detail: 'no launchd on this platform' };
  }
  const orphans = orphanedLaunchdJobs(ctx);
  let booted = 0;
  let dirs = 0;
  for (const o of orphans) {
    const r = ctx.adapters.runCommand('launchctl', ['bootout', `gui/${o.uid}/${o.label}`]);
    if (r.exitCode === 0) booted++;
    const dir = bootstrapTempDir(o.plist);
    if (dir && ctx.adapters.removeDir) {
      try {
        ctx.adapters.removeDir(dir);
        dirs++;
      } catch {
        /* best effort */
      }
    }
  }
  return {
    id,
    applied: booted > 0,
    detail: `booted out ${booted} of ${orphans.length} orphaned job(s), removed ${dirs} temp director(ies)`,
  };
}

/**
 * AISDLC-791: a running hierarchy session must have been launched with
 * `AI_SDLC_HIERARCHY_SESSION=<name>` and `AI_SDLC_HIERARCHY_ROLE=<role>`: the
 * lease-push hook binds an executor by them, and a bare launch (an older build's
 * `up`) is refused at push time with `not-task-worktree`. Reads the roster and each
 * pane's `#{pane_start_command}`; quiet when there is no roster or tmux cannot say.
 */
export function checkHierarchyLaunchEnv(ctx: DoctorRunContext): DoctorCheckResult[] {
  const raw = ctx.adapters.readFile(join(ctx.projectDir, '.ai-sdlc', 'dispatch', 'hierarchy.json'));
  if (raw === null)
    return [
      {
        id: 'hierarchy-launch-env',
        severity: 'warn',
        title: 'not set up yet: no hierarchy roster',
        remediation: 'Run `cli-hierarchy up`.',
      },
    ];
  let sessions: unknown;
  try {
    sessions = (JSON.parse(raw) as { sessions?: unknown }).sessions;
  } catch {
    sessions = undefined;
  }
  if (!Array.isArray(sessions))
    return [
      {
        id: 'hierarchy-launch-env',
        severity: 'warn',
        title: 'the hierarchy roster has no sessions list, so launch env was not checked',
        remediation: 'Run `cli-hierarchy up`.',
      },
    ];
  const bare: string[] = [];
  for (const e of sessions as Array<Record<string, unknown>>) {
    const { name, role, tmuxSession, tmuxWindow } = e;
    if (e.status !== 'running') continue;
    if (![name, role, tmuxSession, tmuxWindow].every((v) => typeof v === 'string')) continue;
    const r = ctx.adapters.runCommand('tmux', [
      'display-message',
      '-p',
      '-t',
      `=${tmuxSession as string}:${tmuxWindow as string}`,
      '#{pane_start_command}',
    ]);
    const command = r.exitCode === 0 ? r.stdout.trim() : '';
    if (command === '') continue;
    const has = (key: string, value: string): boolean =>
      new RegExp(
        `(?:^|\\s)${key}=(['"]?)${(value as string).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1(?:\\s|$)`,
      ).test(command);
    if (
      !has('AI_SDLC_HIERARCHY_SESSION', name as string) ||
      !has('AI_SDLC_HIERARCHY_ROLE', role as string)
    ) {
      bare.push(`${name as string} (${role as string})`);
    }
  }
  if (bare.length === 0)
    return [
      {
        id: 'hierarchy-launch-env',
        severity: 'pass',
        title: 'every running session carries its hierarchy env',
      },
    ];
  return [
    {
      id: 'hierarchy-launch-env',
      severity: 'warn',
      title: `${bare.length} hierarchy session(s) were launched without AI_SDLC_HIERARCHY_SESSION/AI_SDLC_HIERARCHY_ROLE (env: missing): ${bare.join(', ')}`,
      remediation:
        "Relaunch with `cli-hierarchy down --role <role>` then `up` from the main checkout's build; `cli-hierarchy clear` never relaunches a process. Without the env the lease push is refused with `not-task-worktree` (DEC-0079, DEC-0080).",
      anonymizableEvidence: { affectedCount: bare.length },
    },
  ];
}

// ── Check: VS Code hierarchy terminals (AISDLC-1118) ────────────────────

const VSCODE_EXT_PREFIX = 'ai-sdlc.vscode-hierarchy-';
const VSCODE_VSIX_RELATIVE = join('vscode-hierarchy', 'dist', 'ai-sdlc-vscode-hierarchy.vsix');
const VSCODE_INSTALL_HINT =
  'Run `pnpm --filter vscode-hierarchy package` then `code --install-extension vscode-hierarchy/dist/ai-sdlc-vscode-hierarchy.vsix`, then run `Developer: Reload Window`. See "VS Code users" in docs/operations/cli-hierarchy.md.';

function installedVscodeExtension(
  ctx: DoctorRunContext,
): { dir: string; mtimeMs: number | null } | undefined {
  const root = join(ctx.adapters.homeDir(), '.vscode', 'extensions');
  const name = ctx.adapters
    .listDir(root)
    .filter((d) => d.startsWith(VSCODE_EXT_PREFIX))
    .sort()
    .pop();
  if (!name) return undefined;
  const dir = join(root, name);
  return { dir, mtimeMs: ctx.adapters.fileMtimeMs?.(dir) ?? null };
}

interface VscodeWindowRecord {
  activatedAt: number;
  covering: string;
}

/** Window records whose open folders include the project, an ancestor of it, or a folder below it. */
function vscodeWindowRecords(ctx: DoctorRunContext): VscodeWindowRecord[] {
  const dir = join(ctx.projectDir, '.ai-sdlc', 'dispatch', 'vscode-hierarchy-windows');
  const project = ctx.projectDir.replace(/\/+$/, '');
  const out: VscodeWindowRecord[] = [];
  for (const file of ctx.adapters.listFiles?.(dir) ?? []) {
    if (!file.endsWith('.json')) continue;
    try {
      const rec = JSON.parse(ctx.adapters.readFile(join(dir, file)) ?? '') as {
        activatedAt?: unknown;
        folders?: unknown;
      };
      const at = typeof rec.activatedAt === 'string' ? Date.parse(rec.activatedAt) : NaN;
      if (Number.isNaN(at) || !Array.isArray(rec.folders)) continue;
      const covering = (rec.folders as unknown[])
        .filter((f): f is string => typeof f === 'string')
        .map((f) => f.replace(/\/+$/, ''))
        .find((f) => project === f || project.startsWith(`${f}/`) || f.startsWith(`${project}/`));
      if (covering !== undefined) out.push({ activatedAt: at, covering });
    } catch {
      /* unreadable record counts as absent */
    }
  }
  return out;
}

/**
 * AISDLC-1118: answers the three questions a VS Code user has about the hierarchy
 * terminals extension: installed, current, and reaching this window. Quiet outside VS Code.
 */
export function checkVscodeHierarchyTerminals(ctx: DoctorRunContext): DoctorCheckResult[] {
  const id = 'vscode-hierarchy-terminals';
  if (ctx.adapters.env['TERM_PROGRAM'] !== 'vscode')
    return [
      {
        id: 'vscode-hierarchy-terminals',
        severity: 'pass',
        title: 'not applicable: not a VS Code terminal',
      },
    ];
  const installed = installedVscodeExtension(ctx);
  if (!installed) {
    return [
      {
        id,
        severity: 'warn',
        title:
          'the AI-SDLC hierarchy terminals extension is not installed, so VS Code opens no executor terminals (extension: missing)',
        remediation: VSCODE_INSTALL_HINT,
      },
    ];
  }
  const records = vscodeWindowRecords(ctx);
  const results: DoctorCheckResult[] = [];
  const latest = Math.max(...records.map((r) => r.activatedAt));
  if (records.length === 0 || (installed.mtimeMs !== null && installed.mtimeMs > latest)) {
    results.push({
      id,
      severity: 'warn',
      title:
        'the hierarchy terminals extension is installed but not active in this window with its current build (a reinstall does not take effect until the window reloads)',
      remediation:
        'Run `Developer: Reload Window` from the VS Code command palette. If it still does not activate, check the roster exists (`cli-hierarchy up`) and that `aiSdlc.hierarchy.enabled` is not false here.',
    });
  } else {
    results.push({
      id,
      severity: 'pass',
      title: 'hierarchy terminals extension is active in this window',
    });
  }
  const folders = [...new Set(records.map((r) => r.covering))];
  if (folders.length > 1) {
    results.push({
      id: `${id}:nested-workspace`,
      severity: 'warn',
      title: `the extension is active in ${folders.length} VS Code windows covering this repo (${folders.join(' and ')}), so terminals can open in the window you are not looking at`,
      remediation:
        'Set `aiSdlc.hierarchy.enabled` to false in the settings of the window you do not want (usually the parent folder), then run `Developer: Reload Window` there.',
      anonymizableEvidence: { windows: folders.length },
    });
  }
  return results;
}

/** `doctor --fix`: reinstall the vsix when it is missing or newer than the installed build. Never reloads the window. */
export function fixVscodeHierarchyTerminals(ctx: DoctorRunContext): DoctorFixResult {
  const id = 'vscode-hierarchy-terminals';
  if (ctx.adapters.env['TERM_PROGRAM'] !== 'vscode') {
    return { id, applied: false, detail: 'not running in a VS Code terminal' };
  }
  const vsix = join(ctx.projectDir, VSCODE_VSIX_RELATIVE);
  if (!ctx.adapters.exists(vsix)) {
    return {
      id,
      applied: false,
      detail: `no ${VSCODE_VSIX_RELATIVE}; run \`pnpm --filter vscode-hierarchy package\` first`,
    };
  }
  const installed = installedVscodeExtension(ctx);
  const vsixMtime = ctx.adapters.fileMtimeMs?.(vsix) ?? null;
  if (
    installed &&
    installed.mtimeMs !== null &&
    vsixMtime !== null &&
    installed.mtimeMs >= vsixMtime
  ) {
    return {
      id,
      applied: false,
      detail: 'installed build is current; run Developer: Reload Window if it is not active',
    };
  }
  const r = ctx.adapters.runCommand('code', ['--install-extension', vsix, '--force']);
  if (r.exitCode !== 0) {
    return {
      id,
      applied: false,
      detail: `code --install-extension failed: ${r.stderr?.trim() || 'exit ' + r.exitCode}`,
    };
  }
  return {
    id,
    applied: true,
    detail:
      'reinstalled the vsix; run Developer: Reload Window to activate it (doctor never reloads the window)',
  };
}

/**
 * AISDLC-988: inside the monorepo, a pipeline-cli build that is missing or older than
 * its sources makes dispatch run old code. Asks the resolve script's single freshness
 * check (`--strict`, which exits 1 on a stale repo build); quiet in repos without the
 * script and when the build is fresh.
 */
export function checkStaleRepoBuild(ctx: DoctorRunContext): DoctorCheckResult[] {
  const script = join(ctx.projectDir, 'ai-sdlc-plugin', 'scripts', 'resolve-pipeline-cli.sh');
  if (!ctx.adapters.exists(script)) {
    return [
      {
        id: 'stale-repo-build',
        severity: 'pass',
        title: 'not applicable: installed pipeline-cli is used',
      },
    ];
  }
  const r = ctx.adapters.runCommand('bash', [
    '-c',
    'cd "$1" && bash "$2" --strict',
    '_',
    ctx.projectDir,
    script,
  ]);
  if (r.exitCode === 0) {
    return [
      {
        id: 'stale-repo-build',
        severity: 'pass',
        title: "this repo's pipeline-cli build is fresh",
      },
    ];
  }
  return [
    {
      id: 'stale-repo-build',
      severity: 'warn',
      title: "this repo's pipeline-cli build is missing or older than its sources (build: stale)",
      remediation:
        'Run `pnpm --filter @ai-sdlc/pipeline-cli build` (or `cli-hierarchy up --rebuild`); until then dispatch runs old code.',
    },
  ];
}

/** Prints the plugin's own `evaluateLeasePush` result as JSON (args: module, projectDir, cwd, branch). */
const LEASE_PREFLIGHT_SCRIPT =
  'const m=require(process.argv[1]);const r=m.evaluateLeasePush({projectDir:process.argv[2],cwd:process.argv[3],env:process.env,...(process.argv[4]?{branch:process.argv[4]}:{})});console.log(JSON.stringify({allowed:r.allowed,failing:r.failing}));';

/**
 * AISDLC-798: for `doctor --task <id>`, evaluates the lease-push hook's own
 * predicate (the plugin's `evaluateLeasePush`) for that task's worktree and prints
 * each unmet condition with its sanctioned fix, the same table the pipeline prints
 * before Step 10.5. Quiet without `--task`.
 */
export function checkLeasePushPreflight(ctx: DoctorRunContext): DoctorCheckResult[] {
  const taskId = ctx.taskId;
  if (!taskId)
    return [
      { id: 'lease-push-preflight', severity: 'pass', title: 'not applicable: no --task given' },
    ];
  const id = 'lease-push-preflight';
  const worktree = join(ctx.projectDir, '.worktrees', taskId.toLowerCase());
  const module = join(ctx.projectDir, 'ai-sdlc-plugin', 'hooks', 'lib', 'trusted-policy.js');
  if (!ctx.adapters.exists(worktree)) {
    return [
      {
        id,
        severity: 'fail',
        title: `no worktree at ${worktree} for ${taskId}`,
        remediation:
          'Run `/ai-sdlc execute` for the task (Step 3 creates the worktree), then re-run.',
      },
    ];
  }
  if (!ctx.adapters.exists(module)) {
    return [
      {
        id,
        severity: 'warn',
        title: `lease-push preflight skipped: ${module} not found`,
        remediation: 'Run from the repository that carries ai-sdlc-plugin/.',
      },
    ];
  }
  const branch = ctx.adapters.runCommand('git', [
    '-C',
    worktree,
    'symbolic-ref',
    '--short',
    'HEAD',
  ]);
  const run = ctx.adapters.runCommand('node', [
    '-e',
    LEASE_PREFLIGHT_SCRIPT,
    module,
    ctx.projectDir,
    worktree,
    branch.exitCode === 0 ? branch.stdout.trim() : '',
  ]);
  let parsed: { allowed: boolean; failing: Array<Record<string, string>> };
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    return [
      { id, severity: 'warn', title: `lease-push preflight could not be evaluated for ${taskId}` },
    ];
  }
  if (parsed.allowed) {
    return [{ id, severity: 'pass', title: `lease push allowed for ${taskId} from ${worktree}` }];
  }
  const table = parsed.failing
    .map(
      (f) => `${f['condition']}: found ${f['found']}; expected ${f['expected']}; fix: ${f['fix']}`,
    )
    .join('\n');
  return [
    {
      id,
      severity: 'fail',
      title: `lease push for ${taskId} would be refused (not-task-worktree):\n${table}`,
      remediation: parsed.failing.map((f) => f['fix']).join('\n'),
      anonymizableEvidence: { conditions: parsed.failing.map((f) => f['condition']) },
    },
  ];
}

/** AISDLC-800: an inflight claim whose heartbeat is older than this is stale (matches the board's reaper). */
const DISPATCH_HEARTBEAT_STALE_MS = 30 * 60 * 1000;
/** AISDLC-800: a `done/` iterate-needed verdict older than this must have a released or continued claim. */
const DISPATCH_VERDICT_GRACE_MS = 10 * 60 * 1000;

/**
 * AISDLC-800: the dispatch board invariants the protocol states in prose and the
 * CLI now enforces: (1) one claim per worker, (2) every inflight claim has a
 * heartbeat younger than the stale window, (3) no resume manifest carries a
 * `wave`, (4) no `done/` iterate-needed verdict older than 10 minutes without a
 * released claim. One result per invariant; quiet when there is no board.
 */
export function checkDispatchBoard(ctx: DoctorRunContext): DoctorCheckResult[] {
  const board = join(ctx.projectDir, '.ai-sdlc', 'dispatch');
  const { listFiles, fileMtimeMs } = ctx.adapters;
  if (!ctx.adapters.exists(board)) {
    return [
      {
        id: 'dispatch-board',
        severity: 'warn',
        title: 'not set up yet: no dispatch board (.ai-sdlc/dispatch)',
        remediation: 'Run `cli-hierarchy up` to create the board.',
      },
    ];
  }
  if (!listFiles) {
    return [
      {
        id: 'dispatch-board',
        severity: 'warn',
        title: 'the dispatch board was not read: this host has no directory-listing adapter',
        remediation: 'Run `cli-dispatch status` to inspect the board directly.',
      },
    ];
  }
  const nowMs = clockNow().getTime();
  const readManifests = (sub: string): Array<{ file: string; m: Record<string, unknown> }> =>
    listFiles(join(board, sub))
      .filter((f) => f.endsWith('.dispatch.json'))
      .flatMap((file) => {
        const m = readJson(ctx, join(board, sub, file));
        return m && typeof m === 'object' ? [{ file, m: m as Record<string, unknown> }] : [];
      });
  const inflight = readManifests('inflight');
  const queued = readManifests('queue');

  const byWorker = new Map<string, string[]>();
  for (const { file, m } of inflight) {
    const w = typeof m.workerId === 'string' ? m.workerId : undefined;
    if (!w) continue;
    byWorker.set(w, [...(byWorker.get(w) ?? []), String(m.taskId ?? file)]);
  }
  const multi = [...byWorker.entries()].filter(([, ids]) => ids.length > 1);

  const noBeat: string[] = [];
  for (const { file, m } of inflight) {
    const id = String(m.taskId ?? file.replace(/\.dispatch\.json$/, ''));
    const state = readJson(ctx, join(board, 'inflight', `${id}.state.json`)) as
      { lastHeartbeat?: string } | undefined;
    const beat = state?.lastHeartbeat ? Date.parse(state.lastHeartbeat) : Number.NaN;
    if (!Number.isFinite(beat)) noBeat.push(`${id} (no heartbeat)`);
    else if (nowMs - beat > DISPATCH_HEARTBEAT_STALE_MS) noBeat.push(`${id} (stale heartbeat)`);
  }

  const waved = [...queued, ...inflight]
    .filter(({ m }) => m.resume !== undefined && m.wave !== undefined)
    .map(({ m, file }) => String(m.taskId ?? file));

  const unhandled: string[] = [];
  const held = new Set(inflight.map(({ m }) => String(m.taskId)));
  for (const file of listFiles(join(board, 'done'))) {
    if (!file.endsWith('.verdict.json')) continue;
    const verdict = readJson(ctx, join(board, 'done', file)) as
      { taskId?: string; outcome?: string; completedAt?: string } | undefined;
    if (verdict?.outcome !== 'iterate-needed') continue;
    const id = verdict.taskId ?? file.replace(/\.verdict\.json$/, '');
    const at = verdict.completedAt
      ? Date.parse(verdict.completedAt)
      : (fileMtimeMs?.(join(board, 'done', file)) ?? Number.NaN);
    if (!Number.isFinite(at) || nowMs - at <= DISPATCH_VERDICT_GRACE_MS) continue;
    if (held.has(id) || !queued.some(({ m }) => m.taskId === id)) unhandled.push(id);
  }

  const result = (
    id: string,
    bad: string[],
    ok: string,
    problem: string,
    remediation: string,
    severity: CheckSeverity = 'fail',
  ): DoctorCheckResult =>
    bad.length === 0
      ? { id, severity: 'pass', title: ok }
      : {
          id,
          severity,
          title: `${problem}: ${bad.join(', ')}`,
          remediation,
          anonymizableEvidence: { affectedCount: bad.length },
        };
  return [
    result(
      'dispatch-board-one-claim-per-worker',
      multi.map(([w, ids]) => `${w} holds ${ids.join(' and ')}`),
      'every worker holds at most one inflight claim',
      'a worker holds more than one inflight claim',
      'Finish or release all but one (`cli-dispatch release --task-id <id>`).',
    ),
    result(
      'dispatch-board-heartbeat',
      noBeat,
      `every inflight claim has a heartbeat younger than ${DISPATCH_HEARTBEAT_STALE_MS / 60000} minutes`,
      'inflight claims without a fresh heartbeat',
      'Run `cli-dispatch reap`, or have the executor write its heartbeat (`cli-dispatch heartbeat`).',
      'warn',
    ),
    result(
      'dispatch-board-resume-wave',
      waved,
      'no resume manifest carries a wave',
      'resume manifests carrying a wave',
      'Re-run `cli-dispatch reenter <pr>` for the task; a resume sorts by priority and has no wave.',
    ),
    result(
      'dispatch-board-stale-verdict',
      unhandled,
      'every iterate-needed verdict in done/ has a released or continued claim',
      'iterate-needed verdicts older than 10 minutes with no released claim',
      'Release the claim (`cli-dispatch release --task-id <id>`) then `cli-dispatch reenter <pr>`.',
      'warn',
    ),
  ];
}

// ── Parent checkout state (AISDLC-708) ──────────────────────────────────

/** Tracked paths whose index or working-tree content differs from HEAD, unique and sorted. */
function readDivergedPaths(ctx: DoctorRunContext): string[] {
  const paths = new Set<string>();
  for (const extra of [[], ['--cached']]) {
    const r = ctx.adapters.runCommand('git', [
      '-C',
      ctx.projectDir,
      'diff',
      '--name-only',
      ...extra,
      'HEAD',
    ]);
    if (r.exitCode !== 0) continue;
    for (const line of r.stdout.split('\n')) if (line.trim() !== '') paths.add(line.trim());
  }
  return [...paths].sort();
}

/**
 * AISDLC-750: the provable stale-index state. The index tree equals the tree of an
 * ancestor of HEAD within the last 200 commits and nothing is unstaged, so the
 * "changes" are only HEAD having moved alone (a bare `update-ref`). Returns that
 * ancestor so the recovery is exact; `null` when the state is not provable.
 */
function findProvableStaleIndexCommit(ctx: DoctorRunContext): string | null {
  const unstaged = ctx.adapters.runCommand('git', ['-C', ctx.projectDir, 'diff', '--name-only']);
  if (unstaged.exitCode !== 0 || unstaged.stdout.trim() !== '') return null;
  const tree = ctx.adapters.runCommand('git', ['-C', ctx.projectDir, 'write-tree']);
  const indexTree = tree.stdout.trim();
  if (tree.exitCode !== 0 || indexTree === '') return null;
  const log = ctx.adapters.runCommand('git', [
    '-C',
    ctx.projectDir,
    'log',
    '-n',
    '200',
    '--format=%H %T',
    'HEAD',
  ]);
  if (log.exitCode !== 0) return null;
  for (const line of log.stdout.split('\n')) {
    const [commit, commitTree] = line.trim().split(' ');
    if (commit && commitTree === indexTree) return commit;
  }
  return null;
}

/**
 * The orchestrator parent checkout sits on `main` and is read-only by contract, so
 * its index and working tree should equal HEAD. A divergence means something moved
 * HEAD without moving the index/tree (the AISDLC-708 symptom: every path between the
 * old and new main shows as a staged change) and consumers of the local checkout read
 * mismatched files. Report-only: resetting could discard changes the pipeline did not
 * make, so the remediation names the manual command. Quiet when the checkout is not on
 * `main` (a feature worktree legitimately has local changes) or is clean.
 */
export function checkParentCheckoutState(ctx: DoctorRunContext): DoctorCheckResult[] {
  const branch = ctx.adapters.runCommand('git', [
    '-C',
    ctx.projectDir,
    'symbolic-ref',
    '--short',
    'HEAD',
  ]);
  if (branch.exitCode !== 0 || branch.stdout.trim() !== 'main')
    return [
      {
        id: 'parent-checkout-state',
        severity: 'pass',
        title: 'not applicable: the parent checkout is not on main',
      },
    ];
  const paths = readDivergedPaths(ctx);
  if (paths.length === 0)
    return [
      { id: 'parent-checkout-state', severity: 'pass', title: 'parent checkout matches HEAD' },
    ];
  const shown = paths.slice(0, 5).join(', ');
  const staleCommit = findProvableStaleIndexCommit(ctx);
  if (staleCommit !== null) {
    return [
      {
        id: 'parent-checkout-state',
        severity: 'fail',
        title: `parent checkout is stale: HEAD moved alone and the index/working tree still hold the tree of ${staleCommit.slice(0, 8)} (${paths.length} path(s) show as changed: ${shown}${paths.length > 5 ? ', ...' : ''})`,
        remediation: `git -C ${ctx.projectDir} read-tree -u -m ${staleCommit} HEAD`,
        anonymizableEvidence: { divergedPathCount: paths.length, provableStaleIndex: true },
      },
    ];
  }
  return [
    {
      id: 'parent-checkout-state',
      severity: 'warn',
      title: `parent checkout index/working tree differs from HEAD in ${paths.length} path(s): ${shown}${paths.length > 5 ? ', ...' : ''}`,
      remediation: `Inspect with \`git -C ${ctx.projectDir} status\`. If the changes are not yours, run \`git -C ${ctx.projectDir} reset --hard origin/main\` (the parent is read-only by contract). Stale pipeline-cli/dist may need \`pnpm --filter @ai-sdlc/pipeline-cli build\` afterwards.`,
      anonymizableEvidence: { divergedPathCount: paths.length },
    },
  ];
}

// ── Hook environment hygiene (AISDLC-1129) ─────────────────────────────

/** The hook names git knows (githooks(5)); any other file in `.husky/` is not a hook. */
const GIT_HOOK_NAMES: ReadonlySet<string> = new Set(
  (
    'applypatch-msg pre-applypatch post-applypatch pre-commit pre-merge-commit ' +
    'prepare-commit-msg commit-msg post-commit pre-rebase post-checkout post-merge pre-push ' +
    'pre-receive update proc-receive post-receive post-update reference-transaction ' +
    'push-to-checkout pre-auto-gc post-rewrite sendemail-validate fsmonitor-watchman ' +
    'p4-changelist p4-prepare-changelist p4-post-changelist p4-pre-submit post-index-change'
  ).split(' '),
);

/** First words whose effect on the environment cannot be read off the line. */
const UNREADABLE_WORDS: ReadonlySet<string> = new Set(
  (
    'if then else elif fi for while until do done case esac select function ' +
    '{ } ! [[ . source eval exec exit return trap command builtin'
  ).split(' '),
);

/**
 * Splits one shell line into words. Returns null when the line holds more than
 * one plain command: an unquoted operator or redirection, a command
 * substitution, or an unterminated quote.
 */
function shellWords(line: string): string[] | null {
  const words: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote !== '') {
      if (quote === '"' && (c === '`' || (c === '$' && line[i + 1] === '('))) return null;
      if (c === quote) quote = '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (c === '\\') {
      i += 1;
      word = (word ?? '') + (line[i] ?? '');
    } else if (c === ' ' || c === '\t') {
      if (word !== null) words.push(word);
      word = null;
    } else if (c === '#' && word === null) {
      break;
    } else if (';&|<>()`'.includes(c)) {
      return null;
    } else {
      word = (word ?? '') + c;
    }
  }
  if (quote !== '') return null;
  if (word !== null) words.push(word);
  return words;
}

const GIT_ENV_VARS = ['GIT_DIR', 'GIT_WORK_TREE'];
const ASSIGNMENT = /^([A-Za-z_]\w*)=/;

/** Names removed by the `env -u` flags that prefix a command; empty for any other command. */
function envUnsetNames(words: string[]): string[] {
  const names: string[] = [];
  if (words[0] !== 'env') return names;
  for (let i = 1; i < words.length; i += 1) {
    const w = words[i];
    if (w === '-u' || w === '--unset') names.push(words[++i] ?? '');
    else if (w.startsWith('--unset=')) names.push(w.slice('--unset='.length));
    else if (w.startsWith('-u')) names.push(w.slice(2));
    else break;
  }
  return names;
}

export type HookEnvVerdict = 'clean' | 'leaking' | 'unreadable';

/**
 * Decides from the text of a hook, without running any of it, whether
 * `GIT_DIR` and `GIT_WORK_TREE` are unset before the first command that is not
 * an assignment, `export`, `unset`, `set`, `:`, comment or blank line. A
 * command wrapped in `env -u` for both counts as covered. Anything the reader
 * cannot follow before that point is `unreadable`.
 */
export function readHookEnvHygiene(text: string): HookEnvVerdict {
  const unset = new Set<string>();
  const covered = (extra: string[] = []): boolean =>
    GIT_ENV_VARS.every((v) => unset.has(v) || extra.includes(v));
  for (const raw of text.replace(/\r/g, '').replace(/\\\n/g, ' ').split('\n')) {
    if (covered()) return 'clean';
    const line = raw.trim().replace(/\s+(2>\s*\/dev\/null|\|\|\s*(true|:))(?=\s|$)/g, '');
    if (line === '' || line.startsWith('#')) continue;
    const words = shellWords(line);
    const first = (words?.[0] ?? line.split(/[\s;&|<>()]/)[0]) || line;
    if (first === 'unset') {
      if (words === null) return 'unreadable';
      if (!words.includes('-f')) words.slice(1).forEach((name) => unset.add(name));
    } else if (first === 'export' || ASSIGNMENT.test(first)) {
      // `NAME=value cmd` runs cmd, so only a line made of assignments is one.
      const rest = words?.slice(first === 'export' ? 1 : 0);
      if (rest === undefined) return 'unreadable';
      if (first !== 'export' && !rest.every((w) => ASSIGNMENT.test(w))) return 'leaking';
      for (const w of rest) {
        const assigned = ASSIGNMENT.exec(w);
        if (assigned) unset.delete(assigned[1]);
      }
    } else if (first === 'set' || first === ':') {
      if (words === null) return 'unreadable';
    } else if (UNREADABLE_WORDS.has(first) || /^[^\s=]+\s*\(\s*\)/.test(line)) {
      return 'unreadable';
    } else if (words !== null && covered(envUnsetNames(words))) {
      continue;
    } else {
      // A command runs with the variables still set.
      return words === null && first === 'env' ? 'unreadable' : 'leaking';
    }
  }
  return 'clean';
}

/**
 * Git exports `GIT_DIR` (an absolute path into the shared .git) to hooks run from a
 * linked worktree, and every child inherits it (2026-10-30 incident). Reads each
 * git hook in `.husky/` and fails when a command runs before `GIT_DIR` and
 * `GIT_WORK_TREE` are unset. It never runs hook text (AISDLC-1671).
 */
export function checkHookEnvHygiene(ctx: DoctorRunContext): DoctorCheckResult {
  const dir = join(ctx.projectDir, '.husky');
  const leaking: string[] = [];
  const unevaluated: string[] = [];
  let checked = 0;
  for (const name of (ctx.adapters.listFiles?.(dir) ?? []).sort()) {
    if (!GIT_HOOK_NAMES.has(name)) continue;
    const text = ctx.adapters.readFile(join(dir, name));
    if (text === null) continue;
    checked += 1;
    const verdict = readHookEnvHygiene(text);
    if (verdict === 'unreadable') unevaluated.push(name);
    else if (verdict === 'leaking') leaking.push(name);
  }
  if (leaking.length > 0) {
    return {
      id: 'hook-env-hygiene',
      severity: 'fail',
      title: `husky hook(s) leave GIT_DIR/GIT_WORK_TREE set for their gates: ${leaking.join(', ')}`,
      remediation:
        'Add `unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_PREFIX` before the first gate command of each listed .husky hook (see docs/operations/incidents/2026-10-30-parent-checkout-deleted-by-pre-push-coverage-gate.md).',
      anonymizableEvidence: { leakingHooks: leaking.length },
    };
  }
  if (unevaluated.length > 0) {
    return {
      id: 'hook-env-hygiene',
      severity: 'warn',
      title: `could not evaluate husky hook(s): ${unevaluated.join(', ')}`,
      remediation:
        'Put `unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_PREFIX` at the top of each listed hook, above any control flow.',
    };
  }
  return {
    id: 'hook-env-hygiene',
    severity: 'pass',
    title: `${checked} husky hook(s) drop GIT_DIR and GIT_WORK_TREE before their first gate`,
  };
}

// ── Force-push policy (AISDLC-710) ──────────────────────────────────────

export type ForcePushPolicySource = 'default' | 'explicit' | 'malformed';

export interface ForcePushPolicyReading {
  mode: 'leaseOnOwnBranch' | 'never';
  source: ForcePushPolicySource;
  /** The raw value as written (undefined when unset). */
  raw?: string;
}

/**
 * Reads `spec.governance.allowForcePush` out of agent-role.yaml text, mirroring
 * the plugin hook's resolver (`ai-sdlc-plugin/hooks/lib/governance-resolver.js`,
 * `describeForcePushPolicy`): unset is the `leaseOnOwnBranch` default, an explicit
 * `leaseOnOwnBranch`/`true` or `never`/`false` wins, anything else present is
 * malformed and fails closed to `never`. The orchestrator package cannot import the
 * plugin's CommonJS file (it is not shipped with it), so the few lines of parsing are
 * duplicated here on purpose; keep the two in step.
 */
export function readForcePushPolicy(yamlText: string | null): ForcePushPolicyReading {
  if (yamlText === null) return { mode: 'leaseOnOwnBranch', source: 'default' };
  let govIndent: number | null = null;
  let raw: string | undefined;
  for (const line of yamlText.split('\n')) {
    if (govIndent === null) {
      const m = line.match(/^(\s*)governance:(.*)$/);
      if (m) {
        govIndent = m[1].length;
        // Inline value (`governance: {..}`, `*anchor`) is unparseable here: fail closed.
        if (m[2].replace(/^\s*(#.*)?$/, '') !== '') {
          return { mode: 'never', source: 'malformed', raw: '<unparseable governance block>' };
        }
      }
      continue;
    }
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;
    const indent = (line.match(/^(\s*)/) ?? ['', ''])[1].length;
    if (indent <= govIndent) break;
    const kv = line.match(/^\s*allowForcePush:\s*(.*)$/);
    if (kv) {
      raw = kv[1]
        .replace(/\s+#.*$/, '')
        .trim()
        .replace(/^['"]/, '')
        .replace(/['"]$/, '');
    }
  }
  if (raw === undefined) return { mode: 'leaseOnOwnBranch', source: 'default' };
  if (raw === 'true' || raw === 'leaseOnOwnBranch') {
    return { mode: 'leaseOnOwnBranch', source: 'explicit', raw };
  }
  if (raw === 'false' || raw === 'never') return { mode: 'never', source: 'explicit', raw };
  return { mode: 'never', source: 'malformed', raw };
}

/**
 * Reports the EFFECTIVE `allowForcePush` value and where it came from, so an
 * adopter can see why a lease push is (or is not) allowed without reading source.
 * Reads the working-tree copy; the PreToolUse hook enforces the copy in the main
 * checkout (a worktree copy can only tighten it).
 */
export function checkForcePushPolicy(ctx: DoctorRunContext): DoctorCheckResult {
  const rolePath = join(ctx.projectDir, '.ai-sdlc', 'agent-role.yaml');
  const text = ctx.adapters.readFile(rolePath);
  const reading = readForcePushPolicy(text);
  const where =
    reading.source === 'default'
      ? text === null
        ? 'default; no .ai-sdlc/agent-role.yaml found'
        : 'default; spec.governance.allowForcePush is not set in .ai-sdlc/agent-role.yaml'
      : reading.source === 'explicit'
        ? `set explicitly in .ai-sdlc/agent-role.yaml (allowForcePush: ${reading.raw})`
        : `malformed value in .ai-sdlc/agent-role.yaml (allowForcePush: ${reading.raw || '<empty>'}), failing closed`;
  const evidence = { effective: reading.mode, source: reading.source };
  if (reading.source === 'malformed') {
    return {
      id: 'force-push-policy',
      severity: 'warn',
      title: `allowForcePush effective value: never (${where})`,
      remediation:
        "Set spec.governance.allowForcePush in .ai-sdlc/agent-role.yaml to `leaseOnOwnBranch` (the default; lease push of a task's own branch after a rebase), `lease` (lease push to any non-protected branch, DEC-0264) or `never`.",
      anonymizableEvidence: evidence,
    };
  }
  return {
    id: 'force-push-policy',
    severity: 'pass',
    title: `allowForcePush effective value: ${reading.mode} (${where})`,
    ...(reading.mode === 'never'
      ? {
          remediation:
            "Agents are asked to authorize every lease push after a rebase. Remove spec.governance.allowForcePush (or set it to `leaseOnOwnBranch`) in .ai-sdlc/agent-role.yaml to allow a lease push of a task's own branch without a prompt.",
        }
      : {}),
    anonymizableEvidence: evidence,
  };
}

// ── Merge policy (AISDLC-1351) ──────────────────────────────────────────

const MERGE_POLICY_FILE = '.ai-sdlc/agent-role.yaml';

/**
 * Reports whether agent-role.yaml states the three merge keys (`allowMerge`,
 * `mergeAuthors`, `operational`). A file with no `governance` block, or one that
 * omits a key, fails: the board then never merges and says nothing. Any stated
 * value passes, including `allowMerge: never`; the title says when merging is off.
 */
export function checkMergePolicy(ctx: DoctorRunContext): DoctorCheckResult {
  const text = ctx.adapters.readFile(join(ctx.projectDir, MERGE_POLICY_FILE));
  const fail = (detail: string): DoctorCheckResult => ({
    id: 'merge-policy',
    severity: 'fail',
    title: `${MERGE_POLICY_FILE}: ${detail}`,
    remediation: `State spec.governance.allowMerge (never | onGreenClean), spec.governance.mergeAuthors (list of logins) and spec.governance.operational (list, include land-eligible-prs to let the board land PRs) in ${MERGE_POLICY_FILE}.`,
  });
  if (text === null) {
    // A missing file is the config-manifest check's finding; here it only warns.
    return {
      id: 'merge-policy',
      severity: 'warn',
      title: `${MERGE_POLICY_FILE} not found, so no merge setting is stated`,
      remediation: `Run /ai-sdlc:setup to scaffold ${MERGE_POLICY_FILE}.`,
    };
  }
  let gov: Record<string, unknown> | undefined;
  try {
    const doc = parseYaml(text) as { spec?: { governance?: unknown } } | null;
    const g = doc?.spec?.governance;
    if (g && typeof g === 'object' && !Array.isArray(g)) gov = g as Record<string, unknown>;
  } catch {
    return fail('unreadable YAML, so no merge setting can be read');
  }
  if (!gov) return fail('no spec.governance block, so the board never merges and says nothing');
  const missing = ['allowMerge', 'mergeAuthors', 'operational'].filter((k) => !(k in gov));
  if (missing.length > 0) return fail(`spec.governance does not state ${missing.join(', ')}`);
  if (gov.allowMerge !== 'never' && gov.allowMerge !== 'onGreenClean') {
    return fail(
      `allowMerge is ${JSON.stringify(gov.allowMerge)}; only never or onGreenClean are read, anything else keeps never`,
    );
  }
  if (!Array.isArray(gov.mergeAuthors) || !Array.isArray(gov.operational)) {
    return fail('mergeAuthors and operational must each be a list');
  }
  const off: string[] = [];
  if (gov.allowMerge === 'never') off.push('allowMerge is never');
  if (gov.mergeAuthors.length === 0) off.push('mergeAuthors is empty');
  if (!gov.operational.includes('land-eligible-prs')) {
    off.push('operational lacks land-eligible-prs');
  }
  return {
    id: 'merge-policy',
    severity: 'pass',
    title:
      off.length === 0
        ? `${MERGE_POLICY_FILE} states the merge settings (allowMerge: ${gov.allowMerge})`
        : `${MERGE_POLICY_FILE} states the merge settings; merging is off (${off.join('; ')})`,
    anonymizableEvidence: { allowMerge: gov.allowMerge, mergingOff: off.length > 0 },
  };
}

// ── Judgment layer ──────────────────────────────────────────────────────

/**
 * Audits the judgment layer configuration (`.ai-sdlc/judgment-config.yaml`,
 * or the file named by `AI_SDLC_JUDGMENT_CONFIG_PATH`). Reads the file in the
 * working tree, so it reports what you are about to commit; the runtime itself
 * reads the committed copy on the base branch.
 *
 * Conditions: layer disabled (informational), provider key missing, model not
 * pinned while any judgment is `enforce`, and each `enforce` judgment the
 * runtime would run as `shadow` (with the reason).
 */
/** Remove control characters (C0, DEL, C1, including ESC) from config-derived text. */
function cleanText(text: string): string {
  let out = '';
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c > 0x1f && (c < 0x7f || c > 0x9f)) out += ch;
  }
  return out;
}

export function checkJudgmentLayer(ctx: DoctorRunContext): DoctorCheckResult[] {
  const { env } = ctx.adapters;
  const config = loadJudgmentConfig({
    workDir: ctx.projectDir,
    env,
    readLocalFile: (p) => ctx.adapters.readFile(p),
    readBaseConfig: (dir) => ctx.adapters.readFile(join(dir, '.ai-sdlc', 'judgment-config.yaml')),
  });
  if (!config.provider) {
    return [
      {
        id: 'judgment-layer',
        severity: 'pass',
        title: 'judgment layer is disabled (no provider configured); every judgment abstains',
        anonymizableEvidence: { enabled: false },
      },
    ];
  }

  const results: DoctorCheckResult[] = [];
  let resolved: ReturnType<typeof resolveJudgmentProvider>;
  try {
    resolved = resolveJudgmentProvider(config.provider, config.providerOptions, config.model);
  } catch {
    resolved = undefined;
  }
  if (resolved?.rejectedReason) {
    return [
      {
        id: 'judgment-provider-options',
        severity: 'warn',
        title: `judgment provider '${cleanText(config.provider)}' options were rejected, so the layer is disabled: ${cleanText(resolved.rejectedReason)}`,
        remediation:
          'Fix `spec.providerOptions` in the judgment config; see docs/operations/judgment-layer.md.',
        anonymizableEvidence: { provider: config.provider, optionsRejected: true },
      },
    ];
  }
  const provider =
    resolved ?? createBuiltInJudgmentProvider(config.provider, { model: config.model });
  if (!provider) {
    return [
      {
        id: 'judgment-layer',
        severity: 'warn',
        title: `judgment provider '${cleanText(config.provider)}' is not built in; every judgment abstains`,
        remediation: 'Set `spec.provider` to a built-in provider (jev) in the judgment config.',
        anonymizableEvidence: { providerBuiltIn: false },
      },
    ];
  }

  // jev falls back to its one variable in the repo-root `.env` (AISDLC-1442); the value is never printed.
  const keyInEnvFile = (name: string): boolean =>
    provider.name === 'jev' && readEnvFileKey(name, { cwd: ctx.projectDir }) !== undefined;
  if (
    provider.requires.envVar &&
    !env[provider.requires.envVar] &&
    !keyInEnvFile(provider.requires.envVar)
  ) {
    results.push({
      id: 'judgment-provider-key',
      severity: 'warn',
      title: `judgment provider '${cleanText(provider.name)}' is configured but ${provider.requires.envVar} is not set; every judgment abstains`,
      remediation:
        provider.name === 'jev'
          ? `Export ${provider.requires.envVar}, or put it in the repo-root .env, for the processes that run the pipeline.`
          : `Export ${provider.requires.envVar} in the environment that runs the pipeline.`,
      anonymizableEvidence: { provider: provider.name, keyPresent: false },
    });
  }

  const enforced = Object.entries(config.judgments).filter(
    ([, j]) => (j.mode ?? config.defaults.mode) === 'enforce',
  );
  if (config.defaults.mode === 'enforce' || enforced.length > 0) {
    if (!config.model || isModelAlias(config.model)) {
      results.push({
        id: 'judgment-model-pin',
        severity: 'warn',
        title: `judgment model is ${config.model ? `the alias '${cleanText(config.model)}'` : 'not pinned'} while judgments are configured to enforce; they run as shadow`,
        remediation: 'Set `spec.model` to an exact version such as jev-1.13.0.',
        anonymizableEvidence: { pinned: false, enforceCount: enforced.length },
      });
    }
  }

  for (const [id] of enforced) {
    const definition = getJudgmentDefinition(id);
    const reason = definition
      ? judgmentEnforceDowngradeReason(definition, config, provider)
      : 'unknown-judgment';
    if (reason) {
      results.push({
        id: 'judgment-enforce-downgrade',
        severity: 'warn',
        title: `judgment '${cleanText(id)}' is configured enforce but the runtime runs it as shadow (${reason})`,
        remediation:
          'Add thresholds and a promotion record for this provider and model, or set the judgment to shadow.',
        anonymizableEvidence: { reason },
      });
    }
  }

  if (results.length === 0) {
    results.push({
      id: 'judgment-layer',
      severity: 'pass',
      title: `judgment layer enabled (provider ${cleanText(provider.name)}, model ${cleanText(config.model ?? provider.modelId)})`,
    });
  }
  if (provider.name === 'openai-compatible') {
    let host = 'unknown';
    try {
      if (provider.baseUrl) host = new URL(provider.baseUrl).host;
    } catch {
      // unparseable baseUrl: keep 'unknown'
    }
    const loopback = isLoopbackUrl(provider.baseUrl);
    results.push({
      id: 'judgment-provider-openai-compatible',
      severity: 'pass',
      title: `judgment provider 'openai-compatible' (host ${cleanText(host)}, loopback: ${loopback ? 'yes' : 'no'}); judgments on it are capped at shadow (uncalibrated probabilities)`,
      anonymizableEvidence: { provider: provider.name, loopback, shadowCap: true },
    });
  }
  return results;
}

// ── Capability liveness (RFC-0049 section 9.3) ───────────────────────────

function capabilityTable(rows: ReturnType<typeof readCapabilityState>): string {
  return rows
    .map(
      (r) =>
        `  ${cleanText(r.id)}  ${r.status}  live=${r.counts.live} shadow=${r.counts.shadow} degraded=${r.counts.degraded}`,
    )
    .join('\n');
}

/**
 * Print every registered capability with its status and counts, and judge the ones this
 * repository declares required in `.ai-sdlc/capabilities.yaml` (read from the base ref,
 * never the working tree). Degraded or never-observed required capability: fail. Shadow:
 * warn. No declaration: pass. Informational only; nothing else is ever blocked.
 */
export function checkCapabilityLiveness(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'capability-liveness';
  const required = loadRequiredCapabilities({
    workDir: ctx.projectDir,
    readBaseConfig: (dir) => {
      for (const ref of ['origin/main', 'main']) {
        const r = ctx.adapters.runCommand('git', [
          '-C',
          dir,
          'show',
          `${ref}:.ai-sdlc/capabilities.yaml`,
        ]);
        if (r.exitCode === 0 && r.stdout) return r.stdout;
      }
      return null;
    },
  });
  const artifactsDir =
    ctx.adapters.env.ARTIFACTS_DIR ?? join(ctx.projectDir, '.ai-sdlc', 'artifacts');
  const rows = readCapabilityState(artifactsDir);
  const table = capabilityTable(rows);
  const status = (cap: string) => rows.find((r) => r.id === cap)?.status ?? 'never-observed';
  const bad = required.filter((c) => ['degraded', 'never-observed'].includes(status(c)));
  const shadow = required.filter((c) => status(c) === 'shadow');
  const evidence = { required: required.length, degraded: bad.length, shadow: shadow.length };
  if (bad.length > 0) {
    return {
      id,
      severity: 'fail',
      title: `required capabilities not live: ${bad.map(cleanText).join(', ')}\n${table}`,
      remediation:
        'Configure the capability or remove it from spec.required in .ai-sdlc/capabilities.yaml; see docs/operations/capability-liveness.md.',
      anonymizableEvidence: evidence,
    };
  }
  if (shadow.length > 0) {
    return {
      id,
      severity: 'warn',
      title: `required capabilities running in shadow: ${shadow.map(cleanText).join(', ')}\n${table}`,
      remediation:
        'Promote the judgment out of shadow; see docs/operations/capability-liveness.md.',
      anonymizableEvidence: evidence,
    };
  }
  return {
    id,
    severity: 'pass',
    title:
      required.length === 0
        ? `no required capabilities declared\n${table}`
        : `all ${required.length} required capabilities are live\n${table}`,
    anonymizableEvidence: evidence,
  };
}

// ── Ignored pipeline-owned paths (AISDLC-967) ────────────────────────────

const PIPELINE_OWNED_PROBES = [
  '.ai-sdlc/reviews/x.jsonl',
  '.ai-sdlc/transcript-leaves/x.jsonl',
] as const;

/**
 * The review ledger and the transcript leaves must be committed with the PR. An
 * ignore rule covering them (a .gitignore or .git/info/exclude entry, inherited by
 * every worktree) makes `git add` a silent no-op, so the PR ships without them and
 * the incremental review falls back to a full one every round. Fails with the rule.
 */
export function checkPipelineOwnedNotIgnored(ctx: DoctorRunContext): DoctorCheckResult {
  const hits: string[] = [];
  for (const probe of PIPELINE_OWNED_PROBES) {
    const r = ctx.adapters.runCommand('git', [
      '-C',
      ctx.projectDir,
      'check-ignore',
      '-v',
      '--no-index',
      '--',
      probe,
    ]);
    if (r.exitCode === 0) hits.push(r.stdout.trim().replace(/\t/g, ' -> ') || probe);
  }
  if (hits.length === 0) {
    return {
      id: 'pipeline-owned-ignored',
      severity: 'pass',
      title: 'review ledgers and transcript leaves are not ignored',
    };
  }
  return {
    id: 'pipeline-owned-ignored',
    severity: 'fail',
    title: `ignore rule covers committed pipeline files: ${hits.join('; ')}`,
    remediation:
      'Remove the rule from .gitignore / .git/info/exclude (or add a `!` re-include); otherwise PRs ship without their review ledger and Step 10.5 fails with ledger-not-staged.',
    anonymizableEvidence: { ignoredCount: hits.length },
  };
}

// ── Untracked review ledgers (AISDLC-793) ───────────────────────────────

function strandedTitle(stranded: string[]): string {
  return `${stranded.length} completed-task review ledger(s) in worktrees have rows missing from main: ${stranded.join(', ')}`;
}

/**
 * Ledgers inside `.worktrees/<wt>/.ai-sdlc/reviews/` whose task is in
 * `backlog/completed/` and whose rows are not all on main (AISDLC-966). Main's copy
 * must start with the worktree copy; otherwise a worktree sweep would lose rows.
 */
function findStrandedWorktreeLedgers(ctx: DoctorRunContext): string[] {
  const { listDir, listFiles, readFile, runCommand } = ctx.adapters;
  if (!listFiles) return [];
  const completed = listFiles(join(ctx.projectDir, 'backlog', 'completed')).map((f) =>
    f.toLowerCase(),
  );
  const out: string[] = [];
  for (const wt of listDir(join(ctx.projectDir, '.worktrees'))) {
    const dir = join(ctx.projectDir, '.worktrees', wt, '.ai-sdlc', 'reviews');
    for (const f of listFiles(dir).filter((n) => n.endsWith('.jsonl'))) {
      const task = basename(f, '.jsonl').toLowerCase();
      const isCompleted = completed.some(
        (c) => c.startsWith(`${task} - `) || c.startsWith(`${task}.md`),
      );
      if (!isCompleted) continue;
      const local = readFile(join(dir, f));
      if (!local) continue;
      const main = runCommand('git', [
        '-C',
        ctx.projectDir,
        'show',
        `HEAD:${['.ai-sdlc', 'reviews', f].join('/')}`,
      ]);
      const onMain = main.exitCode === 0 ? main.stdout : '';
      if (!onMain.startsWith(local)) out.push(`${wt}/${f}`);
    }
  }
  return out;
}

/**
 * The reviews ledger (`.ai-sdlc/reviews/<task-id>.jsonl`) is a committed artifact
 * that belongs in the task's PR. An untracked one in the main checkout is residue
 * from a writer that ran with the parent as its repo root; it blocks fast-forward
 * pulls when the same file later lands on main. Warns with the files and task ids.
 */
export function checkUntrackedReviewLedgers(ctx: DoctorRunContext): DoctorCheckResult {
  const r = ctx.adapters.runCommand('git', [
    '-C',
    ctx.projectDir,
    'ls-files',
    '--others',
    '--exclude-standard',
    '--',
    '.ai-sdlc/reviews/',
  ]);
  const files =
    r.exitCode === 0
      ? r.stdout
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.endsWith('.jsonl'))
      : [];
  const stranded = findStrandedWorktreeLedgers(ctx);
  if (files.length === 0 && stranded.length === 0) {
    return {
      id: 'untracked-review-ledgers',
      severity: 'pass',
      title: 'no untracked review ledgers in the main checkout',
    };
  }
  if (files.length === 0) {
    return {
      id: 'untracked-review-ledgers',
      severity: 'warn',
      title: strandedTitle(stranded),
      remediation:
        'Copy each listed worktree ledger into .ai-sdlc/reviews/ on a chore PR before any worktree sweep; `/ai-sdlc:cleanup` deletes them otherwise.',
      anonymizableEvidence: { strandedCount: stranded.length },
    };
  }
  const taskIds = files.map((f) => basename(f, '.jsonl'));
  return {
    id: 'untracked-review-ledgers',
    severity: 'warn',
    title:
      `${files.length} untracked review ledger(s) in the main checkout: ${files.join(', ')} (tasks: ${taskIds.join(', ')})` +
      (stranded.length > 0 ? `; ${strandedTitle(stranded)}` : ''),
    remediation:
      'Untracked ledgers are residue; `ai-sdlc doctor --fix` deletes them (tracked ledgers are never touched). See "Untracked ledgers in the main checkout" in docs/operations/transcript-management.md.',
    anonymizableEvidence: { untrackedCount: files.length },
  };
}

/**
 * `--fix` deletes the untracked ledgers. `git ls-files --others` lists only files git
 * does not track, so a committed ledger can never be selected (AISDLC-811).
 */
export function fixUntrackedReviewLedgers(ctx: DoctorRunContext): DoctorFixResult {
  const found = checkUntrackedReviewLedgers(ctx);
  if (found.severity === 'pass') {
    return {
      id: 'untracked-review-ledgers',
      applied: false,
      detail: 'no untracked review ledgers',
    };
  }
  const r = ctx.adapters.runCommand('git', [
    '-C',
    ctx.projectDir,
    'ls-files',
    '--others',
    '--exclude-standard',
    '--',
    '.ai-sdlc/reviews/',
  ]);
  const files = r.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.endsWith('.jsonl'));
  const remove = ctx.adapters.removeFile;
  if (!remove) {
    return {
      id: 'untracked-review-ledgers',
      applied: false,
      detail: 'no removeFile adapter; delete the untracked review ledgers by hand',
    };
  }
  const removed: string[] = [];
  for (const f of files) {
    try {
      remove(join(ctx.projectDir, f));
      removed.push(f);
    } catch {
      // leave it; the next check run reports it again
    }
  }
  return {
    id: 'untracked-review-ledgers',
    applied: removed.length > 0,
    detail: `deleted ${removed.length} untracked review ledger(s): ${removed.join(', ')}`,
  };
}

// ── Backlog drift warnings (AISDLC-797) ─────────────────────────────────

/** Drift warnings above this count get a doctor warning; the report size follows the count. */
export const BACKLOG_DRIFT_WARNING_THRESHOLD = 150;

/**
 * The backlog-drift report grows with unattended warnings; at 190 warnings it crossed the
 * 64 KiB pipe buffer and broke the required Backlog Drift check for every PR (AISDLC-796).
 * Warns once the warning count passes the threshold so the backlog is cleaned first. The
 * report is redirected to a temp file inside `sh` (never captured from the tool's own
 * stdout) for the same reason the workflow step is.
 */
export function checkBacklogDriftWarnings(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'backlog-drift-warnings';
  if (!ctx.adapters.exists(join(ctx.projectDir, 'backlog'))) {
    return { id, severity: 'pass', title: 'no backlog directory; drift check not applicable' };
  }
  const r = ctx.adapters.runCommand('sh', [
    '-c',
    'cd "$1" && f="$(mktemp)" && { npx backlog-drift@0.1.3 check --json > "$f" 2>/dev/null; cat "$f"; rm -f "$f"; }',
    'sh',
    ctx.projectDir,
  ]);
  let report: unknown;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    report = undefined;
  }
  if (!Array.isArray(report)) {
    return {
      id,
      severity: 'pass',
      title: 'backlog drift report unavailable; warning count not checked',
    };
  }
  const warnings = report.filter(
    (e) => (e as { severity?: string } | null)?.severity === 'warning',
  ).length;
  const bytes = Buffer.byteLength(r.stdout, 'utf-8');
  if (warnings <= BACKLOG_DRIFT_WARNING_THRESHOLD) {
    return {
      id,
      severity: 'pass',
      title: `backlog drift: ${warnings} warning(s), report ${bytes} bytes`,
      anonymizableEvidence: { warnings, reportBytes: bytes },
    };
  }
  return {
    id,
    severity: 'warn',
    title: `backlog drift: ${warnings} warnings exceed ${BACKLOG_DRIFT_WARNING_THRESHOLD} (report ${bytes} bytes)`,
    remediation:
      'Clean up drift warnings before the report grows large: `npx backlog-drift check`, then `npx backlog-drift fix --task <id>`.',
    anonymizableEvidence: { warnings, reportBytes: bytes },
  };
}

// ── Check: required consumer config manifest (AISDLC-910) ───────────────

/** Locate `cli-init.mjs` (the manifest owner) in the project, its node_modules, or the plugin install. */
function resolveCliInit(ctx: DoctorRunContext, bin = 'cli-init.mjs'): string | undefined {
  const pluginDir = resolvePluginDir(ctx);
  const candidates = [
    join(ctx.projectDir, 'pipeline-cli', 'bin', bin),
    join(ctx.projectDir, 'node_modules', '@ai-sdlc', 'pipeline-cli', 'bin', bin),
    ...(pluginDir ? [join(pluginDir, 'node_modules', '@ai-sdlc', 'pipeline-cli', 'bin', bin)] : []),
  ];
  return candidates.find((c) => ctx.adapters.exists(c));
}

interface ManifestCheckReport {
  missing: { id: string; path: string; since: string; operatorInput: boolean; title: string }[];
  remediation: string;
}

/**
 * Reports the same missing entries, with the same wording, as the `/ai-sdlc
 * execute` Step 1 preflight: both come from `cli-init --check`, which reads the
 * one manifest in pipeline-cli.
 */
export function checkConfigManifest(ctx: DoctorRunContext): DoctorCheckResult[] {
  const cli = resolveCliInit(ctx);
  if (!cli) {
    return [
      {
        id: 'config-manifest',
        severity: 'warn',
        title: 'could not locate pipeline-cli cli-init; required config was not checked',
        remediation: 'Run `ai-sdlc-plugin/scripts/install-runtime-deps.sh` and re-run doctor',
      },
    ];
  }
  const res = ctx.adapters.runCommand('node', [
    cli,
    '--check',
    '--format',
    'json',
    '--project-dir',
    ctx.projectDir,
  ]);
  let report: ManifestCheckReport;
  try {
    report = JSON.parse(res.stdout) as ManifestCheckReport;
  } catch {
    return [
      {
        id: 'config-manifest',
        severity: 'warn',
        title: 'cli-init --check produced no readable report',
        remediation: res.stderr?.trim() || undefined,
      },
    ];
  }
  if (report.missing.length === 0) {
    return [
      { id: 'config-manifest', severity: 'pass', title: 'all required config entries present' },
    ];
  }
  return report.missing.map((m) => ({
    id: `config-manifest:${m.id}`,
    severity: 'fail' as const,
    title: m.title,
    remediation: report.remediation,
    anonymizableEvidence: { path: m.path, since: m.since, operatorInput: m.operatorInput },
  }));
}

/** `doctor --fix`: scaffold the entries that need no operator input. */
export function fixConfigManifest(ctx: DoctorRunContext): DoctorFixResult {
  const cli = resolveCliInit(ctx);
  if (!cli) return { id: 'config-manifest', applied: false, detail: 'cli-init not found' };
  const res = ctx.adapters.runCommand('node', [cli, '--fix', '--project-dir', ctx.projectDir]);
  const created = res.stdout.split('\n').filter((l) => l.startsWith('created '));
  return {
    id: 'config-manifest',
    applied: res.exitCode === 0 && created.length > 0,
    detail: created.length > 0 ? created.join('; ') : 'nothing to scaffold without operator input',
  };
}

// ── Check: workflow document (RFC-0056 phase 2) ─────────────────────────

/**
 * Validates `.ai-sdlc/workflow.yaml` with the pipeline-cli validator
 * (`cli-workflow validate`), so doctor and the later engine share one function.
 */
export function checkWorkflowDocument(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'workflow-document';
  if (!ctx.adapters.exists(join(ctx.projectDir, '.ai-sdlc', 'workflow.yaml'))) {
    return {
      id,
      severity: 'warn',
      title: '.ai-sdlc/workflow.yaml is missing (the built-in default workflow runs)',
      remediation: 'Run `ai-sdlc init` to scaffold .ai-sdlc/workflow.yaml',
    };
  }
  const cli = resolveCliInit(ctx, 'cli-workflow.mjs');
  if (!cli) {
    return {
      id,
      severity: 'warn',
      title: 'could not locate pipeline-cli cli-workflow; workflow.yaml was not validated',
      remediation: 'Run `ai-sdlc-plugin/scripts/install-runtime-deps.sh` and re-run doctor',
    };
  }
  const res = ctx.adapters.runCommand('node', [cli, 'validate', '--project-dir', ctx.projectDir]);
  let report: { state: string; errors: string[] };
  try {
    report = JSON.parse(res.stdout) as { state: string; errors: string[] };
  } catch {
    return {
      id,
      severity: 'warn',
      title: 'cli-workflow validate produced no readable report',
      remediation: res.stderr?.trim() || undefined,
    };
  }
  if (report.state === 'valid') {
    return { id, severity: 'pass', title: '.ai-sdlc/workflow.yaml is present and valid' };
  }
  return {
    id,
    severity: 'fail',
    title: `.ai-sdlc/workflow.yaml fails validation: ${report.errors.join('; ')}`,
    remediation:
      'Fix the named rules against spec/schemas/workflow.schema.json, or regenerate the default with `cli-workflow graph --format yaml`',
    anonymizableEvidence: { errorCount: report.errors.length },
  };
}

// ── Check: knowledge store backend (AISDLC-1433) ────────────────────────

/** The JSON `cli-context check-backend --format json` prints (pipeline-cli `KnowledgeBackendReport`). */
interface KnowledgeBackendReport {
  backend: string;
  resolved: boolean;
  opened: boolean;
  error: string | null;
  localPaths: { path: string; inRepo: boolean; ignored: boolean }[];
}

/** `knowledge.backend` from `.ai-sdlc/context.yaml`; `files` when absent or unreadable. */
function configuredKnowledgeBackend(ctx: DoctorRunContext): string {
  const raw = ctx.adapters.readFile(join(ctx.projectDir, '.ai-sdlc', 'context.yaml'));
  if (raw == null) return 'files';
  try {
    const backend = (parseYaml(raw) as { knowledge?: { backend?: unknown } } | null)?.knowledge
      ?.backend;
    return typeof backend === 'string' && backend !== '' ? backend : 'files';
  } catch {
    return 'files';
  }
}

/** `index` of `cli-context status`, or null when it cannot be read. */
function retrievalIndexState(ctx: DoctorRunContext, cli: string): string | null {
  const res = ctx.adapters.runCommand('node', [cli, 'status', '--project-dir', ctx.projectDir]);
  try {
    return (JSON.parse(res.stdout) as { index?: string }).index ?? null;
  } catch {
    return null;
  }
}

/**
 * A non-files knowledge backend resolves, its factory opens, and every local path it
 * declares is git-ignored (so its replica or cache cannot be committed). Shells out to
 * `cli-context check-backend` because the knowledge code lives in pipeline-cli. The
 * `files` backend is checked by `cli-context status` only, for a retrieval index that is
 * missing or behind its entries (AISDLC-1925).
 */
export function checkKnowledgeBackend(ctx: DoctorRunContext): DoctorCheckResult[] {
  const id = 'knowledge-backend';
  const backend = configuredKnowledgeBackend(ctx);
  const cli = resolveCliInit(ctx, 'cli-context.mjs');
  if (backend === 'files') {
    const index = cli ? retrievalIndexState(ctx, cli) : null;
    if (index === 'behind' || index === 'missing') {
      return [
        {
          id,
          severity: 'warn',
          title: `knowledge backend: files; the retrieval index is ${index}`,
          remediation: 'The next `cli-context query` rebuilds it; `cli-context index` does so now',
        },
      ];
    }
    return [
      { id, severity: 'pass', title: 'knowledge backend: files (roots checked by check-scope)' },
    ];
  }
  if (!cli) {
    return [
      {
        id,
        severity: 'warn',
        title: `could not locate pipeline-cli cli-context; knowledge backend '${backend}' was not checked`,
        remediation: 'Run `ai-sdlc-plugin/scripts/install-runtime-deps.sh` and re-run doctor',
      },
    ];
  }
  const res = ctx.adapters.runCommand('node', [
    cli,
    'check-backend',
    '--format',
    'json',
    '--project-dir',
    ctx.projectDir,
  ]);
  let report: KnowledgeBackendReport;
  try {
    report = JSON.parse(res.stdout) as KnowledgeBackendReport;
  } catch {
    return [
      {
        id,
        severity: 'warn',
        title: 'cli-context check-backend produced no readable report',
        remediation: res.stderr?.trim() || undefined,
      },
    ];
  }
  const configHint =
    'Install the package named by knowledge.backendModule, or fix knowledge.backend in .ai-sdlc/context.yaml';
  if (!report.resolved) {
    return [
      {
        id,
        severity: 'fail',
        title: `knowledge backend '${report.backend}' does not resolve: ${report.error ?? 'unknown error'}`,
        remediation: configHint,
      },
    ];
  }
  if (!report.opened) {
    return [
      {
        id,
        severity: 'fail',
        title: `knowledge backend '${report.backend}' factory does not open: ${report.error ?? 'unknown error'}`,
        remediation: `Fix the knowledge.${report.backend} options in .ai-sdlc/context.yaml`,
      },
    ];
  }
  if (report.error) {
    return [
      {
        id,
        severity: 'fail',
        title: `knowledge backend '${report.backend}': ${report.error}`,
      },
    ];
  }
  const notIgnored = report.localPaths.filter((p) => p.inRepo && !p.ignored);
  if (notIgnored.length > 0) {
    return notIgnored.map((p) => ({
      id,
      severity: 'fail' as const,
      title: `knowledge backend '${report.backend}' local path ${p.path} is not git-ignored`,
      remediation: `Add ${p.path} to .gitignore so the backend's local content cannot be committed`,
      anonymizableEvidence: { localPaths: report.localPaths.length, notIgnored: notIgnored.length },
    }));
  }
  if (report.localPaths.length === 0) {
    return [
      {
        id,
        severity: 'warn',
        title: `knowledge backend '${report.backend}' declares no local paths; check-scope cannot guard a local replica or cache`,
        remediation:
          'If the backend keeps content on disk, implement localPaths() in its KnowledgeStore',
      },
    ];
  }
  return [
    {
      id,
      severity: 'pass',
      title: `knowledge backend '${report.backend}' opens; ${report.localPaths.length} local path(s) git-ignored`,
      anonymizableEvidence: { localPaths: report.localPaths.length },
    },
  ];
}

// ── Checks 4, 5, 6: config files validated against their JSON schema (AISDLC-582) ──

type SchemaValidator = ReturnType<InstanceType<typeof Ajv2020>['compile']>;
let schemaAjv: InstanceType<typeof Ajv2020> | undefined;
const schemaValidators = new Map<string, SchemaValidator>();

/** Compile (and cache) the validator for a `spec/schemas/<file>` schema. */
function getSchemaValidator(schemaFile: string): SchemaValidator {
  let validator = schemaValidators.get(schemaFile);
  if (validator) return validator;
  if (!schemaAjv) {
    schemaAjv = new Ajv2020({ allErrors: true, strict: false });
    for (const schema of Object.values(SCHEMAS)) schemaAjv.addSchema(schema);
  }
  const id = (SCHEMAS[schemaFile] as { $id: string }).$id;
  validator = schemaAjv.getSchema(id) as SchemaValidator;
  schemaValidators.set(schemaFile, validator);
  return validator;
}

type ParsedConfig =
  | { state: 'missing' }
  | { state: 'unparseable'; error: string }
  | { state: 'invalid'; errors: string[]; doc: unknown }
  | { state: 'valid'; doc: unknown };

/** Read a YAML config and validate it against a schema; never throws. */
function loadAndValidateYaml(
  ctx: DoctorRunContext,
  path: string,
  schemaFile: string,
): ParsedConfig {
  const raw = ctx.adapters.readFile(path);
  if (raw == null) return { state: 'missing' };
  let doc: unknown;
  try {
    doc = parseYaml(raw);
  } catch (err) {
    return { state: 'unparseable', error: (err as Error).message.split('\n')[0] };
  }
  const validate = getSchemaValidator(schemaFile);
  if (validate(doc)) return { state: 'valid', doc };
  const errors = (validate.errors ?? []).slice(0, 5).map((e) => {
    return `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`;
  });
  return { state: 'invalid', errors, doc };
}

function configFindings(
  id: string,
  label: string,
  parsed: Exclude<ParsedConfig, { state: 'missing' } | { state: 'valid' }>,
  remediation: string,
): DoctorCheckResult {
  if (parsed.state === 'unparseable') {
    return {
      id,
      severity: 'fail',
      title: `${label} is not parseable YAML: ${parsed.error}`,
      remediation,
      anonymizableEvidence: { state: 'unparseable' },
    };
  }
  return {
    id,
    severity: 'fail',
    title: `${label} fails schema validation: ${parsed.errors.join('; ')}`,
    remediation,
    anonymizableEvidence: { state: 'invalid', errorCount: parsed.errors.length },
  };
}

// Check 4: agent-role.yaml

export function checkAgentRoleConfig(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'agent-role-config';
  const path = join(ctx.projectDir, '.ai-sdlc', 'agent-role.yaml');
  const parsed = loadAndValidateYaml(ctx, path, 'agent-role.schema.json');
  if (parsed.state === 'missing') {
    return {
      id,
      severity: 'warn',
      title: '.ai-sdlc/agent-role.yaml is missing — governance hooks fall back to defaults',
      remediation: 'Run `ai-sdlc init` to scaffold .ai-sdlc/agent-role.yaml',
    };
  }
  if (parsed.state !== 'valid') {
    return configFindings(
      id,
      '.ai-sdlc/agent-role.yaml',
      parsed,
      'Fix the listed fields against spec/schemas/agent-role.schema.json (SessionStart swallows this silently, so the hooks run on defaults until it is fixed)',
    );
  }
  return { id, severity: 'pass', title: '.ai-sdlc/agent-role.yaml is present and schema-valid' };
}

// Check 5: dor-config.yaml (only when the DoR feature is enabled)

export function checkDorConfig(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'dor-config';
  const path = join(ctx.projectDir, '.ai-sdlc', 'dor-config.yaml');
  const workflow = join(ctx.projectDir, '.github', 'workflows', 'dor-ingress.yml');
  const configExists = ctx.adapters.exists(path);
  if (!configExists && !ctx.adapters.exists(workflow)) {
    return { id, severity: 'pass', title: 'DoR gate not enabled — dor-config.yaml not required' };
  }
  const parsed = loadAndValidateYaml(ctx, path, 'dor-config.v1.schema.json');
  if (parsed.state === 'missing') {
    return {
      id,
      severity: 'warn',
      title: 'DoR ingress workflow is installed but .ai-sdlc/dor-config.yaml is missing',
      remediation: 'Run `ai-sdlc init --add dor` to scaffold .ai-sdlc/dor-config.yaml',
    };
  }
  if (parsed.state !== 'valid') {
    return configFindings(
      id,
      '.ai-sdlc/dor-config.yaml',
      parsed,
      'Fix the listed fields against spec/schemas/dor-config.v1.schema.json',
    );
  }
  return { id, severity: 'pass', title: '.ai-sdlc/dor-config.yaml is present and schema-valid' };
}

// ── Check 8: husky pre-push attestation-sign hook ─────────────────────────

const ATTESTATION_SIGN_MARKERS = ['ai-sdlc:attestation-sign-block'];

function readPrePushHook(ctx: DoctorRunContext): { path: string; text: string } | undefined {
  for (const rel of [join('.husky', 'pre-push'), join('.git', 'hooks', 'pre-push')]) {
    const path = join(ctx.projectDir, rel);
    const text = ctx.adapters.readFile(path);
    if (text != null) return { path, text };
  }
  return undefined;
}

function attestationEnabled(ctx: DoctorRunContext): boolean {
  return ctx.adapters.exists(
    join(ctx.projectDir, '.github', 'workflows', 'verify-attestation.yml'),
  );
}

export function checkHuskyPrePushGate(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'husky-pre-push-gate';
  // AISDLC-1325: a stale signer block is a defect in any project.
  const staleHook = readPrePushHook(ctx);
  if (staleHook && hasStaleAttestationSignReference(staleHook.text)) {
    return {
      id,
      severity: 'fail',
      title: 'pre-push: stale attestation-sign reference',
      remediation:
        'The hook names check-attestation-sign.sh, removed with envelope signing (RFC-0061). Run `ai-sdlc doctor --fix` or `ai-sdlc init --add attestation` to rewrite it.',
    };
  }
  if (!attestationEnabled(ctx)) {
    return {
      id,
      severity: 'pass',
      title: 'attestation not enabled — no pre-push sign gate required',
    };
  }
  const hook = readPrePushHook(ctx);
  if (!hook) {
    return {
      id,
      severity: 'fail',
      title:
        'attestation is enabled but no .husky/pre-push (or .git/hooks/pre-push) exists — pushes carry no attestation',
      remediation:
        'Run `ai-sdlc doctor --fix` (writes the sign snippet) or `ai-sdlc init --add attestation`',
    };
  }
  if (hasStaleAttestationSignReference(hook.text)) {
    return {
      id,
      severity: 'fail',
      title: 'pre-push: stale attestation-sign reference',
      remediation:
        'The hook names check-attestation-sign.sh, removed with envelope signing (RFC-0061). Run `ai-sdlc doctor --fix` or `ai-sdlc init --add attestation` to rewrite it.',
    };
  }
  if (!ATTESTATION_SIGN_MARKERS.some((m) => hook.text.includes(m))) {
    return {
      id,
      severity: 'fail',
      title:
        'pre-push hook does not reference the attestation sign snippet — pushes carry no attestation',
      remediation:
        'Run `ai-sdlc doctor --fix` to append the sign snippet, or `ai-sdlc init --add attestation`',
    };
  }
  return { id, severity: 'pass', title: 'pre-push hook runs the attestation sign snippet' };
}

const DEFAULT_PROTECTED_KNOWLEDGE_ROOT = '.ai-sdlc/knowledge-protected';
/** A pre-push hook line that runs the protected knowledge scope check (AISDLC-773, AISDLC-1409). */
const KNOWLEDGE_SCOPE_HOOK = /check-knowledge-scope|cli-context(\.mjs)?["']?\s+check-scope/;

/** `knowledge.protectedRoot` from `.ai-sdlc/context.yaml`, else the RFC-0053 default. */
function readProtectedKnowledgeRoot(ctx: DoctorRunContext): string {
  const raw = ctx.adapters.readFile(join(ctx.projectDir, '.ai-sdlc', 'context.yaml'));
  try {
    const root = (parseYaml(raw ?? '') as { knowledge?: { protectedRoot?: unknown } } | null)
      ?.knowledge?.protectedRoot;
    if (typeof root === 'string' && root !== '') return root;
  } catch {
    // An unparseable config falls back to the default root.
  }
  return DEFAULT_PROTECTED_KNOWLEDGE_ROOT;
}

/**
 * AISDLC-1409 / RFC-0053 OQ-1: a project with a protected knowledge root needs the
 * scope check on every push. Pipeline pushes (Step 11) run it; a hand push runs it
 * only when the pre-push hook does. Warns when the root exists and the hook does not.
 */
export function checkKnowledgeScopeWired(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'knowledge-scope-wired';
  const root = readProtectedKnowledgeRoot(ctx);
  if (!ctx.adapters.exists(isAbsolute(root) ? root : join(ctx.projectDir, root))) {
    return { id, severity: 'pass', title: 'no protected knowledge root, no scope check needed' };
  }
  const hook = readPrePushHook(ctx);
  if (hook && KNOWLEDGE_SCOPE_HOOK.test(hook.text)) {
    return {
      id,
      severity: 'pass',
      title: 'pre-push hook runs the protected knowledge scope check',
    };
  }
  return {
    id,
    severity: 'warn',
    title: `protected knowledge root ${root} exists but no pre-push hook runs the scope check`,
    remediation:
      'Add `npx --no-install cli-context check-scope --project-dir "$PWD"` to .husky/pre-push ' +
      '(or .git/hooks/pre-push). Pipeline pushes already run it; a hand push does not.',
  };
}

/**
 * Mechanically safe: appends the sentinel-guarded snippet to an existing
 * `.husky/pre-push`, or creates it when `.husky/` already exists. Idempotent
 * (the sentinel makes a second run a no-op). Never edits `.git/hooks`.
 */
export function fixHuskyPrePushGate(ctx: DoctorRunContext): DoctorFixResult {
  const id = 'husky-pre-push-gate';
  if (checkHuskyPrePushGate(ctx).severity === 'pass') {
    return {
      id,
      applied: false,
      detail: 'pre-push gate already wired (or attestation not enabled)',
    };
  }
  const huskyDir = join(ctx.projectDir, '.husky');
  const hookPath = join(huskyDir, 'pre-push');
  const existing = ctx.adapters.readFile(hookPath);
  if (!attestationEnabled(ctx)) {
    // No workflow: only strip the stale block; never append a snippet or create a hook.
    if (existing == null || !hasStaleAttestationSignReference(existing)) {
      return { id, applied: false, detail: 'stale signer block is not in .husky/pre-push' };
    }
    const stripped = stripStaleAttestationSignBlock(existing);
    if (hasStaleAttestationSignReference(stripped)) {
      return {
        id,
        applied: false,
        detail: `${hookPath} still names check-attestation-sign outside the ai-sdlc block — remove that line by hand`,
      };
    }
    ctx.adapters.writeFile(hookPath, stripped);
    return { id, applied: true, detail: `removed the stale signer block from ${hookPath}` };
  }
  if (existing == null && !ctx.adapters.exists(huskyDir)) {
    return {
      id,
      applied: false,
      detail: 'no .husky/ directory — install husky first, then re-run',
    };
  }
  const cleaned = existing == null ? '' : stripStaleAttestationSignBlock(existing);
  const base = cleaned === '' || cleaned.endsWith('\n') ? cleaned : `${cleaned}\n`;
  const stillStale = hasStaleAttestationSignReference(base);
  if (stillStale) {
    return {
      id,
      applied: false,
      detail: `${hookPath} still names check-attestation-sign outside the ai-sdlc block — remove that line by hand`,
    };
  }
  ctx.adapters.writeFile(hookPath, `${base}${base ? '\n' : ''}${HUSKY_PREPUSH_SIGN_SNIPPET}`);
  return { id, applied: true, detail: `wrote the verdict-record pre-push block to ${hookPath}` };
}

// ── Check 9: feature-flag sanity ──────────────────────────────────────────

/** Flags that are default-ON; an explicit opt-out value turns the feature off. */
const DEFAULT_ON_FLAGS = ['AI_SDLC_DEPS_COMPOSITION', 'AI_SDLC_AUTONOMOUS_ORCHESTRATOR'] as const;
const FLAG_OFF_VALUES = new Set(['off', '0', 'false', 'no']);

export function checkFeatureFlags(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'feature-flags';
  const disabled = DEFAULT_ON_FLAGS.filter((flag) => {
    const value = ctx.adapters.env[flag];
    return value != null && FLAG_OFF_VALUES.has(value.trim().toLowerCase());
  });
  if (disabled.length === 0) {
    return { id, severity: 'pass', title: 'default-on feature flags are not opted out' };
  }
  return {
    id,
    severity: 'warn',
    title: `default-on feature flag(s) explicitly disabled: ${disabled.join(', ')}`,
    remediation: `Unset ${disabled.join(' / ')} to restore the default (on) unless the opt-out is intentional`,
    anonymizableEvidence: { disabledFlags: disabled },
  };
}

// ── Check 10: workflow-file presence for enabled features ─────────────────

/** Feature → the workflow files its init template scaffolds, keyed by an "enabled" artifact. */
const FEATURE_WORKFLOWS: Array<{ feature: string; enabledBy: string; workflow: string }> = [
  {
    feature: 'dor',
    enabledBy: '.ai-sdlc/dor-config.yaml',
    workflow: '.github/workflows/dor-ingress.yml',
  },
  {
    feature: 'gate',
    enabledBy: '.ai-sdlc/agent-role.yaml',
    workflow: '.github/workflows/ai-sdlc-gate.yml',
  },
];

export function checkFeatureWorkflows(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'feature-workflows';
  const missing = FEATURE_WORKFLOWS.filter(
    (f) =>
      ctx.adapters.exists(join(ctx.projectDir, f.enabledBy)) &&
      !ctx.adapters.exists(join(ctx.projectDir, f.workflow)),
  );
  if (missing.length === 0) {
    return { id, severity: 'pass', title: 'workflow files exist for every enabled feature' };
  }
  return {
    id,
    severity: 'warn',
    title: `enabled feature(s) missing their workflow file: ${missing.map((m) => `${m.feature} (${m.workflow})`).join(', ')}`,
    remediation: 'Run `ai-sdlc init --add workflows` to scaffold the missing workflow files',
    anonymizableEvidence: { missingFeatures: missing.map((m) => m.feature) },
  };
}

// ── Check: retired verifier / gate without a verdict job (AISDLC-1353) ────

function legacyIo(ctx: DoctorRunContext) {
  return {
    read: (rel: string) => ctx.adapters.readFile(join(ctx.projectDir, rel)),
    write: (rel: string, contents: string) =>
      ctx.adapters.writeFile(join(ctx.projectDir, rel), contents),
    remove: ctx.adapters.removeFile
      ? (rel: string) => ctx.adapters.removeFile?.(join(ctx.projectDir, rel))
      : undefined,
  };
}

export function checkLegacyWorkflows(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'legacy-workflows';
  const findings = diagnoseLegacyWorkflows(legacyIo(ctx).read);
  if (findings.length === 0) {
    return {
      id,
      severity: 'pass',
      title: 'no retired attestation verifier; the gate checks the review verdict',
    };
  }
  return {
    id,
    severity: 'fail',
    title: findings.map((f) => f.detail).join(' | '),
    remediation: findings.every((f) => f.pristine)
      ? 'Run `ai-sdlc doctor --fix` (or re-run `ai-sdlc init`) to replace the old files'
      : 'Make the listed edits by hand; `ai-sdlc doctor --fix` replaces only files that are byte-identical to the old templates and never overwrites an edited file',
    anonymizableEvidence: { legacyWorkflows: findings.map((f) => f.kind) },
  };
}

export function fixLegacyWorkflows(ctx: DoctorRunContext): DoctorFixResult {
  const id = 'legacy-workflows';
  const actions = migrateLegacyWorkflows(legacyIo(ctx), AI_SDLC_GATE_WORKFLOW);
  if (actions.length === 0) return { id, applied: false, detail: 'nothing to replace' };
  const done = actions.filter((a) => a.outcome !== 'reported');
  const left = actions.filter((a) => a.outcome === 'reported');
  const detail = [
    ...done.map((a) => `${a.outcome} ${a.finding.path}`),
    ...left.map((a) => `left ${a.finding.path} unchanged: ${a.finding.detail}`),
  ].join('; ');
  return { id, applied: done.length > 0, detail };
}

// ── Prerequisite checks (AISDLC-1356): a missing prerequisite says so ─────

/** `gh auth status` must exit 0; the CI queue and merge paths silently need it. */
export function checkGhAuth(ctx: DoctorRunContext): DoctorCheckResult {
  const r = ctx.adapters.runCommand('gh', ['auth', 'status']);
  if (r.exitCode === 0) return { id: 'gh-auth', severity: 'pass', title: 'gh is authenticated' };
  return {
    id: 'gh-auth',
    severity: 'fail',
    title: 'gh is not authenticated (or not installed): PR, CI and merge steps cannot run',
    remediation: 'Run `gh auth login`.',
  };
}

export function checkBacklogTasks(ctx: DoctorRunContext): DoctorCheckResult {
  const dir = join(ctx.projectDir, 'backlog', 'tasks');
  if (ctx.adapters.exists(dir)) {
    return { id: 'backlog-tasks', severity: 'pass', title: 'backlog/tasks/ exists' };
  }
  return {
    id: 'backlog-tasks',
    severity: 'warn',
    title: 'backlog/tasks/ is missing: there is nowhere for tasks to live',
    remediation: 'Run `mkdir -p backlog/tasks` (or `ai-sdlc doctor --fix`).',
  };
}

export function fixBacklogTasks(ctx: DoctorRunContext): DoctorFixResult {
  const dir = join(ctx.projectDir, 'backlog', 'tasks');
  if (ctx.adapters.exists(dir)) {
    return { id: 'backlog-tasks', applied: false, detail: 'backlog/tasks/ already exists' };
  }
  ctx.adapters.writeFile(join(dir, '.gitkeep'), '');
  return { id: 'backlog-tasks', applied: true, detail: 'created backlog/tasks/' };
}

/** Webhook secret and a recorded feed; advisory only, never a failure. */
export function checkWebhookConfig(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'webhook-config';
  const missing: string[] = [];
  const boardDir = join(ctx.projectDir, '.ai-sdlc', 'dispatch');
  const state = readJson(ctx, join(boardDir, 'webhook.json')) as
    { feed?: { kind?: string } } | undefined;
  const { secret, refusal } = resolveWebhookSecret(
    { boardDir, env: ctx.adapters.env },
    state?.feed?.kind,
  );
  if (refusal) missing.push(refusal);
  else if (!secret) missing.push('no webhook secret file and AI_SDLC_WEBHOOK_SECRET is not set');
  if (!state?.feed || !state.feed.kind) {
    missing.push('webhook.json records no feed');
  }
  if (missing.length === 0) {
    return { id, severity: 'pass', title: 'webhook secret set and a feed is recorded' };
  }
  return {
    id,
    severity: 'warn',
    title: `webhook delivery is not configured: ${missing.join('; ')}`,
    remediation:
      'Run `cli-hierarchy webhook up --feed gh-forward`, which creates the secret file (for a tunnel feed export AI_SDLC_WEBHOOK_SECRET); polling still works without it.',
  };
}

export function checkSchedulerAlive(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'scheduler-alive';
  const state = readJson(
    ctx,
    join(ctx.projectDir, '.ai-sdlc', 'dispatch', 'reconcile-scheduler.json'),
  ) as { pid?: unknown } | undefined;
  const pid = typeof state?.pid === 'number' ? state.pid : undefined;
  if (pid !== undefined && ctx.adapters.isPidAlive?.(pid)) {
    return { id, severity: 'pass', title: `reconcile scheduler is running (pid ${pid})` };
  }
  return {
    id,
    severity: 'warn',
    title:
      pid === undefined
        ? 'no reconcile scheduler is recorded'
        : `the recorded reconcile scheduler (pid ${pid}) is not running`,
    remediation: 'Run `cli-hierarchy up` to start it.',
  };
}

/** `.nvmrc` must be installed under nvm (the rule `up` applies) and Node must meet `engines`. */
export function checkNodeVersion(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'node-version';
  const problems: string[] = [];
  let fix: string | undefined;
  const nvmrc = ctx.adapters.readFile(join(ctx.projectDir, '.nvmrc'));
  const wanted = nvmrc === null ? undefined : (nvmrc.split('\n')[0] ?? '').trim().replace(/^v/, '');
  if (wanted && /^\d+(\.\d+){0,2}$/.test(wanted)) {
    const nvmDir = ctx.adapters.env.NVM_DIR || join(ctx.adapters.homeDir(), '.nvm');
    const installed = ctx.adapters
      .listDir(join(nvmDir, 'versions', 'node'))
      .map((d) => d.replace(/^v/, ''));
    if (!installed.some((v) => v === wanted || v.startsWith(`${wanted}.`))) {
      problems.push(`.nvmrc names Node ${wanted}, which is not installed under nvm`);
      fix = `nvm install ${wanted}`;
    }
  }
  const pkg = readJson(ctx, join(ctx.projectDir, 'package.json')) as
    { engines?: { node?: string } } | undefined;
  const rawFloor = /^>=\s*(\d+(?:\.\d+){0,2})/.exec(pkg?.engines?.node ?? '')?.[1];
  const floor = rawFloor?.split('.').concat(['0', '0']).slice(0, 3).join('.');
  const running = ctx.adapters.nodeVersion?.();
  if (floor && running && compareSemver(running, floor) < 0) {
    problems.push(`running Node ${running} is below the floor ${floor} (package.json engines)`);
    fix ??= `nvm install ${floor}`;
  }
  if (problems.length === 0) {
    return { id, severity: 'pass', title: 'Node version meets the repo requirements' };
  }
  return { id, severity: 'fail', title: problems.join('; '), remediation: `Run \`${fix}\`.` };
}

export function checkReviewConfig(ctx: DoctorRunContext): DoctorCheckResult {
  const present = ctx.adapters.exists(join(ctx.projectDir, '.ai-sdlc', 'review-config.yaml'));
  return {
    id: 'review-config',
    severity: 'pass',
    title: present
      ? '.ai-sdlc/review-config.yaml is present'
      : '.ai-sdlc/review-config.yaml is absent: the built-in default reviewer selection applies',
  };
}

/** The line that keeps session memory in the project's `.claude/memory` (AISDLC-1395). */
export const MEMORY_DIR_FIX_LINE = '"autoMemoryDirectory": ".claude/memory"';

/**
 * A project that keeps memory in `.claude/memory` must point sessions there
 * through `autoMemoryDirectory`; without it they silently write to the
 * harness default under the home folder (AISDLC-1395). Resolution reuses the
 * rule sessions follow (`resolveMemoryDir`, AISDLC-729).
 */
export function checkMemoryDirectory(ctx: DoctorRunContext): DoctorCheckResult {
  const id = 'memory-directory';
  const projectMemory = resolve(ctx.projectDir, '.claude', 'memory');
  if (!ctx.adapters.exists(projectMemory)) {
    return {
      id,
      severity: 'pass',
      title: 'no .claude/memory folder: nothing to point sessions at',
    };
  }
  const resolved = resolveMemoryDir({
    projectDir: ctx.projectDir,
    home: ctx.adapters.homeDir(),
  });
  if (resolve(resolved) === projectMemory) {
    return { id, severity: 'pass', title: 'sessions resolve memory to .claude/memory' };
  }
  return {
    id,
    severity: 'warn',
    title: `.claude/memory exists but sessions resolve memory to ${resolved} (autoMemoryDirectory is not set to it)`,
    remediation: `Add \`${MEMORY_DIR_FIX_LINE}\` to .claude/settings.local.json.`,
    anonymizableEvidence: { projectMemoryPresent: true, resolvesToProject: false },
  };
}

// ── Registry ──────────────────────────────────────────────────────────────

// ── Check: disk growth per board and per machine (AISDLC-1646) ──────────

const diskReports = new WeakMap<DoctorRunContext, DiskReport>();

/** One walk per doctor run, shared by the board and the machine section. */
function diskReportFor(ctx: DoctorRunContext): DiskReport {
  let report = diskReports.get(ctx);
  if (!report) {
    const ps = ctx.adapters.runCommand('ps', ['-axo', 'pid=,etime=,command=']);
    report = collectDiskReport({
      repoRoot: ctx.projectDir,
      boardDir: join(ctx.projectDir, '.ai-sdlc', 'dispatch'),
      home: ctx.adapters.homeDir(),
      psOutput: ps.exitCode === 0 ? ps.stdout : '',
      now: clockNow(),
    });
    diskReports.set(ctx, report);
  }
  return report;
}

function diskResults(ctx: DoctorRunContext, scope: 'board' | 'machine'): DoctorCheckResult[] {
  const id = `disk-${scope}`;
  const report = diskReportFor(ctx);
  const floor = report.partial ? ' (walk timed out: sizes are lower bounds)' : '';
  return report.metrics
    .filter((m) => m.scope === scope)
    .map((m) => ({
      id,
      severity: isCrossed(m) ? 'warn' : 'pass',
      title: `${describeMetric(m)}${floor}`,
      anonymizableEvidence: { metric: m.key, value: m.value, limit: m.limit },
    }));
}

export function checkDiskBoard(ctx: DoctorRunContext): DoctorCheckResult[] {
  return diskResults(ctx, 'board');
}

export function checkDiskMachine(ctx: DoctorRunContext): DoctorCheckResult[] {
  const report = diskReportFor(ctx);
  const results = diskResults(ctx, 'machine');
  for (const p of report.oldProcesses) {
    results.push({
      id: 'disk-machine',
      severity: 'warn',
      title: p.installed
        ? `pid ${p.pid} of ${p.project} runs plugin ${p.version}, older than the installed ${p.installed}, from ${p.path}`
        : `pid ${p.pid} of ${p.project} runs plugin ${p.version} from ${p.path}; no install found for that project`,
      ...(p.restart ? { remediation: `Run \`${p.restart}\`.` } : {}),
    });
  }
  if (report.prunableVersions.length > 0) {
    results.push({
      id: 'disk-machine',
      severity: 'pass',
      title: `safe to prune (no install names them, no process runs them): ${report.prunableVersions.join(', ')}`,
    });
  }
  return results;
}

/** The ai-sdlc plugins Codex holds; `generated` is false for an import of the Claude Code one. */
function codexPlugins(ctx: DoctorRunContext): { name: string; generated: boolean }[] {
  const { env, homeDir, listDir } = ctx.adapters;
  const cache = join(env.CODEX_HOME || join(homeDir(), '.codex'), 'plugins', 'cache');
  return listDir(cache).flatMap((marketplace) =>
    listDir(join(cache, marketplace, 'ai-sdlc')).map((version) => {
      const manifest = join(cache, marketplace, 'ai-sdlc', version, '.codex-plugin/plugin.json');
      const read = readJson(ctx, manifest) as { _generated?: unknown } | undefined;
      return { name: `ai-sdlc@${marketplace} ${version}`, generated: Boolean(read?._generated) };
    }),
  );
}

/**
 * AISDLC-1918 (RFC-0074): what stops a Codex run, one result per preflight check.
 * Every result carries the registry id `codex`; without Codex there is one `pass` that says so.
 */
export function checkCodex(ctx: DoctorRunContext): DoctorCheckResult[] {
  const { codexBin, env } = ctx.adapters;
  const absent: DoctorCheckResult[] = [
    { id: 'codex', severity: 'pass', title: 'codex is not installed: Codex checks skipped' },
  ];
  if (!codexBin) return absent;
  const table = codexModelsNeeded(ctx.projectDir);
  const { installed, checks } = codexPreflight({
    projectDir: ctx.projectDir,
    models: table.ok ? table.models : [],
    codexBin,
    env,
    deniedCall: ctx.codexDeniedCall === true,
    stopAtFailure: false,
  });
  if (!installed) return absent;
  const plugins = codexPlugins(ctx);
  // A user who never installed the plugin in Codex gets a warning, not a failed `doctor`.
  const notInstalled = !plugins.some((p) => p.generated);
  const results: DoctorCheckResult[] = checks.map((c) => {
    // A project with no Codex table has not set up Codex runs: say so, do not fail it.
    const noOptIn =
      c.name === 'models' && !table.ok && ['no-table', 'no-codex-table'].includes(table.reason);
    const unused = notInstalled && c.name === 'hooks' && c.status === 'fail';
    return {
      id: 'codex',
      severity: noOptIn || unused ? 'warn' : c.status,
      title: `Codex ${c.name}: ${c.detail}${table.ok || c.name !== 'models' ? '' : ` (${table.reason})`}`,
      ...(c.nextStep ? { remediation: c.nextStep } : {}),
    };
  });
  for (const { name: plugin } of plugins.filter((p) => !p.generated)) {
    results.push({
      id: 'codex',
      severity: 'warn',
      title: `Codex holds an old imported ai-sdlc plugin (${plugin})`,
      remediation: `run \`codex plugin remove ${plugin.split(' ')[0]}\`, then install the generated plugin (docs/operations/codex-execution-path.md)`,
    });
  }
  return results;
}

/**
 * The check registry. See the module docstring for the extension
 * contract. Order here is also render order.
 */
export const DOCTOR_CHECKS: DoctorCheck[] = [
  {
    id: 'codex',
    description:
      'With Codex installed: its version, guard hooks and models, and an old imported ai-sdlc plugin (AISDLC-1918).',
    run: checkCodex,
  },
  {
    id: 'config-manifest',
    description:
      'Required .ai-sdlc config entries from the pipeline-cli manifest; same wording as the execute preflight (AISDLC-910).',
    run: checkConfigManifest,
    fix: fixConfigManifest,
  },
  {
    id: 'workflow-document',
    description:
      '.ai-sdlc/workflow.yaml validates against the Workflow schema and identifier rules (RFC-0056).',
    run: checkWorkflowDocument,
  },
  {
    id: 'knowledge-backend',
    description:
      'A non-files knowledge backend resolves, opens, and its declared local paths are git-ignored (AISDLC-1433).',
    run: checkKnowledgeBackend,
  },
  {
    id: 'plugin-version',
    description: 'Plugin installed version vs. latest published (reuses check-plugin-version.js).',
    run: checkPluginVersion,
  },
  {
    id: 'runtime-deps-pins',
    description:
      'runtimeDependencies pins resolve to the installed version; flags ^0.x caret traps (AISDLC-574).',
    run: checkRuntimeDepsPins,
    fix: fixRuntimeDepsPins,
  },
  {
    id: 'manifests-agree',
    description: 'plugin.json and .claude-plugin/plugin.json agree (AISDLC-558).',
    run: checkManifestsAgree,
    fix: fixManifestsAgree,
  },
  {
    id: 'plugin-install-ambiguity',
    description:
      'WARNs when a repo-local dev checkout and a marketplace install coexist and disagree on version (AISDLC-586).',
    run: checkPluginInstallAmbiguity,
  },
  {
    id: 'plugin-install-entries',
    description:
      'WARNs on plugin install entries pinned below the newest cached version; FAILs when the project entry points at a missing folder (AISDLC-1327).',
    run: checkPluginInstallEntries,
  },
  {
    id: 'attestation-governance',
    description: 'Attestation required-but-unconfigured detection (reuses AISDLC-560).',
    run: checkAttestationGovernanceCheck,
  },
  {
    id: 'required-contexts-posted',
    description:
      'Every required status context on the protected branch is posted by a workflow (AISDLC-1352).',
    run: checkRequiredContextsPosted,
  },
  {
    id: 'reviewer-attribution-resolver',
    description:
      'Reviewer-attribution resolver (resolve-transcript-task-id.sh) is bundled with the plugin install (AISDLC-623).',
    run: checkReviewerAttributionResolver,
  },
  {
    id: 'marketplace-catalog-drift',
    description:
      'Marketplace catalog cache vs. source-of-truth version drift — the "/plugin already at latest" false negative.',
    run: checkMarketplaceCatalogDrift,
  },
  {
    id: 'npm-dist-tag-reachability',
    description: 'Every runtimeDependencies pin actually resolves on the configured npm registry.',
    run: checkNpmDistTagReachability,
  },
  {
    id: 'usage-ingest',
    description: 'Time of the last successful usage ingest (RFC-0050).',
    run: checkUsageIngest,
  },
  {
    id: 'idle-sessions',
    description: 'A session polling empty (noop wakeups) for over 30 minutes (AISDLC-765).',
    run: checkIdleSessions,
  },
  {
    id: 'decision-rubric-shadow',
    description:
      'A personal copy of the decision-rubric skill in ~/.claude/skills/ that shadows the plugin skill (AISDLC-1451).',
    run: checkDecisionRubricShadow,
  },
  {
    id: 'orphaned-vitest-workers',
    description:
      'Orphaned vitest workers (parent pid 1, older than 2 minutes) left by killed test runs (AISDLC-681).',
    run: checkOrphanedVitestWorkers,
  },
  {
    id: 'runtime-gitignore',
    description:
      '.gitignore ignores every runtime path the framework writes (artifacts, dispatch, transcripts, worktrees, ...; AISDLC-1331).',
    run: checkRuntimeGitignore,
    fix: fixRuntimeGitignore,
  },
  {
    id: 'worktree-hooks',
    description:
      'Worktrees under .worktrees/ whose git hooks directory has no executable pre-push while the main checkout has one (AISDLC-693).',
    run: checkWorktreeHooks,
    fix: fixWorktreeHooks,
  },
  {
    id: 'ci-queue',
    description:
      'GitHub Actions queue saturation: more than 40 queued runs or the oldest queued run older than 15 minutes (AISDLC-799).',
    run: checkCiQueue,
  },
  {
    id: 'hierarchy-launch-env',
    description:
      'Running hierarchy sessions whose tmux start command lacks the AI_SDLC_HIERARCHY_SESSION/ROLE launch env the lease-push hook binds executors by (AISDLC-791).',
    run: checkHierarchyLaunchEnv,
  },
  {
    id: 'hierarchy-module',
    description:
      "The dispatch host's hierarchy hooks module reports loaded with a fresh heartbeat; a refused, absent or stale module means no ticks (AISDLC-1061).",
    run: checkHierarchyModule,
  },
  {
    id: 'vscode-hierarchy-terminals',
    description:
      'In a VS Code terminal: the hierarchy terminals extension is installed, current (activated after the last reinstall) and not double-active across nested windows (AISDLC-1118).',
    run: checkVscodeHierarchyTerminals,
    fix: fixVscodeHierarchyTerminals,
  },
  {
    id: 'stale-repo-build',
    description:
      "The repo's own pipeline-cli build is missing or older than its sources, so dispatch would run old code (AISDLC-988).",
    run: checkStaleRepoBuild,
  },
  {
    id: 'lease-push-preflight',
    description:
      "With --task <id>: whether the lease-push hook would allow the task worktree's push, and each unmet condition with its fix (AISDLC-798).",
    run: checkLeasePushPreflight,
  },
  {
    id: 'watchdog-job',
    description:
      'Gap watchdog launchd job: installed and loaded when a hierarchy is configured (AISDLC-1524).',
    run: checkWatchdogJob,
  },
  {
    id: 'control-service',
    description:
      'Local control service (opt-in): when its job is installed, whether it answers, the token file is 0600 and this project is registered (AISDLC-1571).',
    run: checkControlService,
  },
  {
    id: 'orphaned-launchd-jobs',
    description:
      'Loaded com.ai-sdlc launchd jobs whose plist file is gone; --fix boots them out (AISDLC-1578).',
    run: checkOrphanedLaunchdJobs,
    fix: fixOrphanedLaunchdJobs,
  },
  {
    id: 'dispatch-board',
    description:
      'Dispatch board invariants: one claim per worker, a fresh heartbeat on every inflight claim, no wave on resume manifests, no stale iterate-needed verdict without a released claim (AISDLC-800).',
    run: checkDispatchBoard,
  },
  {
    id: 'parent-checkout-state',
    description:
      'Orchestrator parent checkout on main whose index or working tree differs from HEAD, with the path count (AISDLC-708).',
    run: checkParentCheckoutState,
  },
  {
    id: 'pipeline-owned-ignored',
    description:
      'An ignore rule covering .ai-sdlc/reviews/ or .ai-sdlc/transcript-leaves/, which would ship PRs without their ledger (AISDLC-967).',
    run: checkPipelineOwnedNotIgnored,
  },
  {
    id: 'untracked-review-ledgers',
    description:
      'Untracked .ai-sdlc/reviews/*.jsonl ledgers left in the main checkout by a writer that ran from the parent (AISDLC-793).',
    run: checkUntrackedReviewLedgers,
    fix: fixUntrackedReviewLedgers,
  },
  {
    id: 'backlog-drift-warnings',
    description:
      'Backlog drift warning count against the 150 threshold, with report size (AISDLC-797).',
    run: checkBacklogDriftWarnings,
  },
  {
    id: 'agent-role-config',
    description:
      '.ai-sdlc/agent-role.yaml is present and valid against agent-role.schema.json (AISDLC-582).',
    run: checkAgentRoleConfig,
  },
  {
    id: 'dor-config',
    description:
      '.ai-sdlc/dor-config.yaml is valid against dor-config.v1.schema.json when DoR is enabled (AISDLC-582).',
    run: checkDorConfig,
  },
  {
    id: 'husky-pre-push-gate',
    description:
      'The pre-push hook runs the attestation sign snippet when attestation is enabled (AISDLC-582).',
    run: checkHuskyPrePushGate,
    fix: fixHuskyPrePushGate,
  },
  {
    id: 'feature-flags',
    description:
      'Default-on feature flags (deps composition, autonomous orchestrator) are not opted out (AISDLC-582).',
    run: checkFeatureFlags,
  },
  {
    id: 'feature-workflows',
    description: 'Workflow files exist for every enabled feature (AISDLC-582).',
    run: checkFeatureWorkflows,
  },
  {
    id: 'legacy-workflows',
    description:
      'No retired verify-attestation.yml and a gate with a verdict-check job (RFC-0061, AISDLC-1353).',
    run: checkLegacyWorkflows,
    fix: fixLegacyWorkflows,
  },
  {
    id: 'hook-env-hygiene',
    description:
      'Every .husky hook drops GIT_DIR and GIT_WORK_TREE before its first gate command (2026-10-30 incident, AISDLC-1129).',
    run: checkHookEnvHygiene,
  },
  {
    id: 'force-push-policy',
    description:
      'Effective spec.governance.allowForcePush value and whether it is the default or set in agent-role.yaml (AISDLC-710).',
    run: checkForcePushPolicy,
  },
  {
    id: 'merge-policy',
    description:
      'agent-role.yaml states allowMerge, mergeAuthors and operational, and says when merging is off (AISDLC-1351).',
    run: checkMergePolicy,
  },
  {
    id: 'judgment-layer',
    description:
      'Judgment layer: disabled state, provider key, model pinning, and enforce judgments the runtime would run as shadow (RFC-0049).',
    run: checkJudgmentLayer,
  },
  {
    id: 'capability-liveness',
    description:
      'Table of registered capabilities; fails when a capability required in .ai-sdlc/capabilities.yaml is degraded or never observed (RFC-0049).',
    run: checkCapabilityLiveness,
  },
  {
    id: 'knowledge-scope-wired',
    description:
      'A protected knowledge root exists and the pre-push hook runs the scope check (AISDLC-1409).',
    run: checkKnowledgeScopeWired,
  },
  {
    id: 'gh-auth',
    description: '`gh auth status` exits 0 (AISDLC-1356).',
    run: checkGhAuth,
  },
  {
    id: 'backlog-tasks',
    description: 'backlog/tasks/ exists; --fix creates it (AISDLC-1356).',
    run: checkBacklogTasks,
    fix: fixBacklogTasks,
  },
  {
    id: 'webhook-config',
    description: 'Webhook secret is set and webhook.json records a feed (AISDLC-1356).',
    run: checkWebhookConfig,
  },
  {
    id: 'scheduler-alive',
    description: 'The recorded reconcile scheduler pid is alive (AISDLC-1356).',
    run: checkSchedulerAlive,
  },
  {
    id: 'node-version',
    description: '.nvmrc is installed under nvm and Node meets package.json engines (AISDLC-1356).',
    run: checkNodeVersion,
  },
  {
    id: 'review-config',
    description:
      'Whether review-config.yaml is present or the built-in default applies (AISDLC-1356).',
    run: checkReviewConfig,
  },
  {
    id: 'memory-directory',
    description:
      'A project with .claude/memory sets autoMemoryDirectory so sessions write there (AISDLC-1395).',
    run: checkMemoryDirectory,
  },
  {
    id: 'context-retrieval',
    description:
      'The context retrieval hook is not failing on every query over the last 7 days (AISDLC-1766).',
    run: checkContextRetrieval,
  },
  {
    id: 'disk-board',
    description:
      'Disk held by this board: worktrees, logs, backups and pipeline builds, each against a limit (AISDLC-1646).',
    run: checkDiskBoard,
  },
  {
    id: 'disk-machine',
    description:
      'Disk held by this machine: plugin cache versions, usage ledger and processes on an old plugin version (AISDLC-1646).',
    run: checkDiskMachine,
  },
];

// ── Runner ────────────────────────────────────────────────────────────────

export function runDoctorChecks(
  ctx: DoctorRunContext,
  checks: DoctorCheck[] = DOCTOR_CHECKS,
): DoctorCheckResult[] {
  const results: DoctorCheckResult[] = [];
  for (const check of checks) {
    const outcome = check.run(ctx);
    if (Array.isArray(outcome)) results.push(...outcome);
    else results.push(outcome);
  }
  return results;
}

export function runDoctorFixes(
  ctx: DoctorRunContext,
  checks: DoctorCheck[] = DOCTOR_CHECKS,
): DoctorFixResult[] {
  return checks.filter((c) => c.fix).map((c) => c.fix!(ctx));
}

export interface DoctorSummary {
  pass: number;
  warn: number;
  fail: number;
  total: number;
}

export function summarizeDoctorResults(results: DoctorCheckResult[]): DoctorSummary {
  const summary: DoctorSummary = { pass: 0, warn: 0, fail: 0, total: results.length };
  for (const r of results) summary[r.severity]++;
  return summary;
}

// ── Rendering ─────────────────────────────────────────────────────────────

const SEVERITY_GLYPH: Record<CheckSeverity, string> = {
  pass: '✓',
  warn: '⚠',
  fail: '✗',
};

const INSTALL_SOURCE_LABEL: Record<PluginInstallSource, string> = {
  env: 'CLAUDE_PLUGIN_ROOT/DIR',
  marketplace: 'marketplace',
  node_modules: 'adopter node_modules',
  'repo-local': 'dev checkout',
};

/** One-line description of which plugin install doctor audited (AISDLC-586). */
export function describeResolvedPluginInstall(install: ResolvedPluginInstall | undefined): string {
  if (!install) return 'Auditing: no plugin install detected';
  const versionSuffix = install.version ? ` v${install.version}` : '';
  return `Auditing: ${install.path} (${INSTALL_SOURCE_LABEL[install.source]}${versionSuffix})`;
}

/** Review policy page (AISDLC-746, DEC-0065); named by `ai-sdlc init` and `ai-sdlc doctor`. */
export const REVIEW_POLICY_DOC = 'docs/operations/review-policy.md';
export const REVIEW_POLICY_INIT_LINE = `Review policy (attestation-based review): ${REVIEW_POLICY_DOC}`;

export function renderFullDoctorReport(
  results: DoctorCheckResult[],
  install?: ResolvedPluginInstall,
): string[] {
  const lines: string[] = [];
  lines.push('AI-SDLC Doctor');
  lines.push('─'.repeat(50));
  lines.push(describeResolvedPluginInstall(install));
  lines.push('');

  for (const r of results) {
    lines.push(`[${SEVERITY_GLYPH[r.severity]} ${r.severity.toUpperCase()}] ${r.id}: ${r.title}`);
    if (r.remediation) lines.push(`    → ${r.remediation}`);
  }

  const summary = summarizeDoctorResults(results);
  lines.push('');
  lines.push(
    `${summary.pass} pass, ${summary.warn} warn, ${summary.fail} fail (${summary.total} checks)`,
  );
  lines.push(`Review policy: ${REVIEW_POLICY_DOC}`);

  return lines;
}
