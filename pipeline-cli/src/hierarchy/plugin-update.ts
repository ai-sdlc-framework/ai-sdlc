/**
 * AISDLC-1995: which install of the plugin applies to a project, which version its marketplace
 * offers, and the update `cli-hierarchy up` runs before it starts anything. The `claude plugin`
 * commands do the update; the only write of our own puts the previous install record back when
 * the new version fails its proof. No command here answers a confirmation.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { readAutoUpdateSetting } from './pr-lifecycle-config.js';
import type { CommandResult, HierarchyDeps } from './types.js';

const PLUGIN = 'ai-sdlc';
export const MARKETPLACE_REFRESH_MS = 60 * 60 * 1000;
const REFRESH_TIMEOUT_MS = 60_000;
const UPDATE_TIMEOUT_MS = 5 * 60_000;
const PROOF_TIMEOUT_MS = 60_000;

type Json = Record<string, unknown>;

export interface PluginInstall {
  /** `ai-sdlc@<marketplace>`. */
  id: string;
  marketplace: string;
  scope: 'user' | 'project' | 'local';
  version: string;
  installPath: string;
  /** The record as `installed_plugins.json` holds it. */
  record: Json;
}

const isObject = (v: unknown): v is Json =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

function readJson(file: string): Json | undefined {
  try {
    const doc: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isObject(doc) ? doc : undefined;
  } catch {
    return undefined;
  }
}

/** The Claude Code configuration directory the sessions use. */
const claudeDir = (deps: HierarchyDeps): string => path.dirname(deps.userSettingsFile);

const registryFile = (deps: HierarchyDeps): string =>
  path.join(claudeDir(deps), 'plugins', 'installed_plugins.json');

/**
 * The install `up` starts sessions with: the local or project install whose path is the project,
 * else the user install. An install of another project is never returned.
 */
export function findPluginInstall(deps: HierarchyDeps): PluginInstall | undefined {
  const plugins = readJson(registryFile(deps))?.plugins;
  if (!isObject(plugins)) return undefined;
  const root = path.resolve(deps.cwd);
  const enabled: Json = {};
  for (const file of deps.settingsFiles) {
    const map = readJson(file)?.enabledPlugins;
    if (isObject(map)) Object.assign(enabled, map);
  }
  let best: { rank: number; install: PluginInstall } | undefined;
  for (const [id, raw] of Object.entries(plugins)) {
    const [name, marketplace] = id.split('@');
    if (name !== PLUGIN || !marketplace || !Array.isArray(raw)) continue;
    for (const record of raw) {
      if (!isObject(record)) continue;
      const { scope, version, installPath, projectPath } = record;
      if (typeof version !== 'string' || typeof installPath !== 'string') continue;
      const here = typeof projectPath === 'string' && path.resolve(projectPath) === root;
      let rank: number;
      if (scope === 'local' && here) rank = 6;
      else if (scope === 'project' && here) rank = 4;
      else if (scope === 'user') rank = 2;
      else continue;
      // Between two marketplaces at one level, the one the settings enable wins.
      if (enabled[id] === true) rank += 1;
      if (!best || rank > best.rank) {
        best = { rank, install: { id, marketplace, scope, version, installPath, record } };
      }
    }
  }
  return best?.install;
}

const semver = (v: string): number[] | undefined =>
  /^(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number);

/** Whether `a` is a later release than `b`; false when either is not a version. */
export function isNewerVersion(a: string, b: string): boolean {
  const x = semver(a);
  const y = semver(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

/** The newest version the local copy of the marketplace offers, for a folder or a GitHub one. */
export function marketplaceVersion(deps: HierarchyDeps, marketplace: string): string | undefined {
  const known = readJson(path.join(claudeDir(deps), 'plugins', 'known_marketplaces.json'));
  const entry = known?.[marketplace];
  if (!isObject(entry) || typeof entry.installLocation !== 'string') return undefined;
  const location = entry.installLocation;
  const catalogue = readJson(
    location.endsWith('.json')
      ? location
      : path.join(location, '.claude-plugin', 'marketplace.json'),
  );
  const list = Array.isArray(catalogue?.plugins) ? (catalogue.plugins as unknown[]) : [];
  const plugin = list.find((p): p is Json => isObject(p) && p.name === PLUGIN);
  if (!plugin) return undefined;
  // The manifest in the plugin folder wins over the catalogue entry, which can be out of date.
  if (typeof plugin.source === 'string') {
    const dir = path.resolve(location, plugin.source);
    for (const file of [path.join('.claude-plugin', 'plugin.json'), 'plugin.json']) {
      const version = readJson(path.join(dir, file))?.version;
      if (typeof version === 'string') return version;
    }
  }
  return typeof plugin.version === 'string' ? plugin.version : undefined;
}

const firstLine = (r: CommandResult): string =>
  (r.stderr || r.stdout || '').trim().split('\n')[0]?.slice(0, 300) ||
  (r.timedOut ? 'timed out' : `exit ${r.status}`);

/** Refresh the marketplace at most once an hour per machine; the reason when it failed. */
function refreshMarketplace(deps: HierarchyDeps, marketplace: string): string | undefined {
  const stamp = path.join(
    claudeDir(deps),
    'ai-sdlc',
    `marketplace-refresh-${marketplace.replace(/[^A-Za-z0-9_-]/g, '-')}`,
  );
  const now = deps.now().getTime();
  try {
    const age = now - Date.parse(readFileSync(stamp, 'utf8').trim());
    if (age >= 0 && age < MARKETPLACE_REFRESH_MS) return undefined;
  } catch {
    /* never refreshed */
  }
  const r = deps.run(deps.claudeBin, ['plugin', 'marketplace', 'update', marketplace], {
    cwd: deps.cwd,
    timeoutMs: REFRESH_TIMEOUT_MS,
  });
  try {
    mkdirSync(path.dirname(stamp), { recursive: true });
    writeFileSync(stamp, `${new Date(now).toISOString()}\n`);
  } catch {
    /* the next up refreshes again */
  }
  return r.status === 0
    ? undefined
    : `marketplace '${marketplace}' was not refreshed: ${firstLine(r)}`;
}

/** The `cli-hierarchy` bin an install ships in its runtime dependencies. */
export const installedCli = (installPath: string): string =>
  path.join(installPath, 'node_modules', '@ai-sdlc', 'pipeline-cli', 'bin', 'cli-hierarchy.mjs');

/** The proof of a version: its runtime dependencies install and its CLI answers. */
export function proveInstall(deps: HierarchyDeps, installPath: string): string | undefined {
  const script = path.join(installPath, 'scripts', 'install-runtime-deps.sh');
  if (existsSync(script)) {
    const r = deps.run('bash', [script, installPath], {
      cwd: deps.cwd,
      timeoutMs: UPDATE_TIMEOUT_MS,
    });
    if (r.status !== 0) return `its runtime dependencies did not install: ${firstLine(r)}`;
  }
  const cli = installedCli(installPath);
  if (!existsSync(cli)) return `${cli} is missing`;
  // `--help`: every released CLI accepts it, so the previous install can pass too.
  const r = deps.run(process.execPath, [cli, '--help'], {
    cwd: deps.cwd,
    timeoutMs: PROOF_TIMEOUT_MS,
  });
  return r.status === 0 ? undefined : `cli-hierarchy --help failed: ${firstLine(r)}`;
}

/** Put the record of `previous` back where the update replaced it. */
export function restoreRecord(deps: HierarchyDeps, previous: PluginInstall): void {
  const file = registryFile(deps);
  const doc = readJson(file);
  const plugins = doc?.plugins;
  if (!doc || !isObject(plugins) || !Array.isArray(plugins[previous.id])) {
    throw new Error(`${file} cannot be read`);
  }
  const others = (plugins[previous.id] as unknown[]).filter(
    (e) =>
      !isObject(e) ||
      e.scope !== previous.record.scope ||
      e.projectPath !== previous.record.projectPath,
  );
  plugins[previous.id] = [...others, previous.record];
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  renameSync(tmp, file);
}

/** A repository that builds its own pipeline-cli never runs the plugin's copy (AISDLC-1001). */
export const builtInRepo = (deps: HierarchyDeps): boolean =>
  existsSync(path.join(deps.cwd, 'pipeline-cli', 'src'));

/** The version the marketplace offers after its refresh, and why the check is incomplete. */
export function checkMarketplace(
  deps: HierarchyDeps,
  marketplace: string,
): { latest?: string; refreshProblem?: string } {
  const refreshProblem = refreshMarketplace(deps, marketplace);
  const latest = marketplaceVersion(deps, marketplace);
  return {
    ...(latest === undefined ? {} : { latest }),
    ...(refreshProblem ? { refreshProblem } : {}),
  };
}

/**
 * Update `install` and prove the new version. A version that fails is taken back and its reason
 * returned.
 * @throws when a step failed and no version passes the proof.
 */
export function applyPluginUpdate(
  deps: HierarchyDeps,
  install: PluginInstall,
): { after: PluginInstall } | { failure: string } {
  const command = ['plugin', 'update', install.id, '--scope', install.scope];
  const r = deps.run(deps.claudeBin, command, { cwd: deps.cwd, timeoutMs: UPDATE_TIMEOUT_MS });
  const after = findPluginInstall(deps);
  let failure: string;
  if (r.status !== 0) failure = `claude plugin update failed: ${firstLine(r)}`;
  else if (!after || !isNewerVersion(after.version, install.version)) {
    failure = `claude plugin update left the install at ${after?.version ?? 'nothing'}`;
  } else {
    const unproven = proveInstall(deps, after.installPath);
    if (!unproven) return { after };
    failure = `${after.version} failed its check: ${unproven}`;
  }

  const manual = `claude ${command.join(' ')}`;
  let unusable: string | undefined;
  try {
    if (JSON.stringify(after?.record) !== JSON.stringify(install.record)) {
      restoreRecord(deps, install);
    }
    unusable = proveInstall(deps, install.installPath);
  } catch (err) {
    unusable = `it could not be restored: ${(err as Error).message}`;
  }
  if (unusable) {
    throw new Error(
      `no version of the plugin passed its check. ${failure}. ${install.version}: ${unusable}. Run in ${deps.cwd}: ${manual}`,
    );
  }
  return { failure };
}

export interface PluginUpdateResult {
  /** The CLI of the new version, for the jobs and the receiver; absent when nothing was updated. */
  binPath?: string;
}

/**
 * Update the install that applies to the project when a newer version is offered, unless the
 * project opted out.
 * @throws when a step failed and no version passes the proof.
 */
export function updatePluginBeforeUp(deps: HierarchyDeps): PluginUpdateResult {
  const install = findPluginInstall(deps);
  if (!install) return {};
  const setting = readAutoUpdateSetting(deps.cwd);
  if ('problem' in setting) {
    deps.log(`warning: plugin not updated: ${setting.problem}`);
    return {};
  }
  const { latest, refreshProblem } = checkMarketplace(deps, install.marketplace);
  const problems = refreshProblem ? [refreshProblem] : [];
  if (latest === undefined) problems.push(`marketplace '${install.marketplace}' cannot be read`);
  if (latest === undefined || !isNewerVersion(latest, install.version)) {
    if (problems.length > 0) {
      deps.log(`warning: plugin ${install.version} not checked fully: ${problems.join('; ')}`);
    }
    return {};
  }
  if (!setting.enabled) {
    if (refreshProblem) deps.log(`warning: ${refreshProblem}`);
    deps.log(
      `plugin ${install.version} is installed and ${latest} is available; auto-update is off (hierarchy.autoUpdate: false)`,
    );
    return {};
  }

  const result = applyPluginUpdate(deps, install);
  if ('failure' in result) {
    deps.log(
      `warning: plugin not updated to ${latest}, starting with ${install.version}: ${[...problems, result.failure].join('; ')}`,
    );
    return {};
  }
  deps.log(
    `plugin updated ${install.version} -> ${result.after.version} (turn updates off with hierarchy.autoUpdate: false in .ai-sdlc/pr-lifecycle.yaml)`,
  );
  return builtInRepo(deps) ? {} : { binPath: installedCli(result.after.installPath) };
}
