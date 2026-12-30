/**
 * Per-role loadout (AISDLC-1740): which MCP servers, plugins and claude.ai connectors a session
 * of each role loads. Read at every launch from the `sessions` section of `<board>/config.json`,
 * which is local to this machine and holds names only:
 *
 *   { "sessions": { "executor": { "mcpServers": ["backlog"], "plugins": { "slack": false },
 *                                 "connectors": false } } }
 *
 * A setting that is absent leaves the launch unchanged. Server definitions are copied from the
 * user's configuration, the project's `.mcp.json` and the enabled plugins into a file of mode 0600
 * outside the work tree; it can hold credentials, so nothing here prints a definition or the text
 * of a file that failed to parse. The `ai-sdlc` plugin (the governance hooks) and its server are
 * always loaded.
 */

import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { repoRootOfBoard } from '../dispatch/board-dir.js';
import { configPath } from './thresholds.js';
import type { HierarchyDeps, HierarchyRole, RoleLoadout } from './types.js';
import { shellQuote } from './validate.js';

export const LOADOUT_ROLES: readonly HierarchyRole[] = ['planner', 'operator-dispatch', 'executor'];

/** The plugin that carries the governance hooks; it cannot be switched off. */
export const REQUIRED_PLUGIN = 'ai-sdlc';

const SETTING_KEYS = ['mcpServers', 'plugins', 'connectors'];

/** What the loadout reads from the outside world. */
export type LoadoutDeps = Pick<HierarchyDeps, 'boardDir' | 'cwd' | 'env' | 'settingsFiles'>;

type Json = Record<string, unknown>;

/** A server this machine can load. `definition` can hold credentials: never print it. */
export interface ServerEntry {
  /** Name the config and the commands use. */
  name: string;
  /** Key in the generated config; decides the tool names (`mcp__<key>__<tool>`). */
  key: string;
  /** Plugin id the server comes from; absent for user and project servers. */
  plugin?: string;
  /** The configuration it was read from. */
  origin: 'user' | 'project' | 'plugin';
  /** Whether a session with no server list loads it. */
  defaultOn: boolean;
  definition: Json;
}

export interface PluginEntry {
  /** `name@marketplace`. */
  id: string;
  name: string;
  installPath: string;
  /** Where the install is recorded. */
  origin: 'user' | 'project';
  /** Whether the settings files enable it. */
  defaultOn: boolean;
}

export interface Catalogue {
  servers: ServerEntry[];
  plugins: PluginEntry[];
  /** Whether the settings files leave claude.ai connectors on. */
  connectorsDefaultOn: boolean;
}

/** What one launch adds to the command line. */
export interface ResolvedLoadout {
  /** The names the roster records. */
  recorded: RoleLoadout;
  /** The `--settings` value: `enabledPlugins` and `disableClaudeAiConnectors`, nothing else. */
  settings?: { enabledPlugins?: Record<string, boolean>; disableClaudeAiConnectors?: boolean };
  /** Servers of the generated config; present only when `mcpServers` is set. */
  servers?: Record<string, Json>;
}

/**
 * The loadout inputs of a launch. Plugins and project servers belong to the project of the board,
 * whatever directory the command runs from.
 */
export function loadoutDeps(deps: LoadoutDeps): LoadoutDeps {
  const root = repoRootOfBoard(path.resolve(deps.boardDir));
  return root === undefined ? deps : { ...deps, cwd: root };
}

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse a JSON object; undefined when the file is absent. The error never quotes the content. */
function readJson(file: string): Json | undefined {
  if (!existsSync(file)) return undefined;
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, 'utf-8'));
  } catch {
    // The parser's message quotes the file, which can hold credentials.
    throw new Error(`loadout: cannot parse ${file} as JSON`);
  }
  if (!isObject(doc)) throw new Error(`loadout: ${file} is not a JSON object`);
  return doc;
}

/** What a reader of everything asks for on top of a launch. */
export interface CatalogueHooks {
  /** A file that cannot be read is reported here and skipped, instead of stopping the read. */
  onProblem?: (message: string) => void;
  /** Every server definition read, with its file, also one that a later copy of the name hides. */
  onServer?: (entry: ServerEntry, file: string) => void;
}

/** {@link readJson}, skipping a bad file when the caller collects problems. */
function readLayer(file: string, hooks: CatalogueHooks): Json | undefined {
  try {
    return readJson(file);
  } catch (err) {
    if (!hooks.onProblem) throw err;
    hooks.onProblem((err as Error).message);
    return undefined;
  }
}

function homeOf(env: NodeJS.ProcessEnv): string {
  return env.HOME || os.homedir();
}

export function claudeDirOf(env: NodeJS.ProcessEnv): string {
  return env.CLAUDE_CONFIG_DIR || path.join(homeOf(env), '.claude');
}

/** Sorted copy, so two equal loadouts compare equal. */
export function normalizeLoadout(s: RoleLoadout): RoleLoadout {
  return {
    ...(s.mcpServers ? { mcpServers: [...new Set(s.mcpServers)].sort() } : {}),
    ...(s.plugins && Object.keys(s.plugins).length > 0
      ? {
          plugins: Object.fromEntries(
            Object.entries(s.plugins).sort(([a], [b]) => a.localeCompare(b)),
          ),
        }
      : {}),
    ...(s.connectors === undefined ? {} : { connectors: s.connectors }),
  };
}

export function sameLoadout(a: RoleLoadout | undefined, b: RoleLoadout | undefined): boolean {
  return JSON.stringify(normalizeLoadout(a ?? {})) === JSON.stringify(normalizeLoadout(b ?? {}));
}

/** One line naming a loadout, for the command output. */
export function describeLoadout(s: RoleLoadout | undefined): string {
  const n = normalizeLoadout(s ?? {});
  const parts = [
    ...(n.mcpServers ? [`mcp=[${n.mcpServers.join(', ')}]`] : []),
    ...(n.plugins
      ? [
          `plugins=[${Object.entries(n.plugins)
            .map(([k, v]) => `${k}=${v ? 'on' : 'off'}`)
            .join(', ')}]`,
        ]
      : []),
    ...(n.connectors === undefined ? [] : [`connectors=${n.connectors ? 'on' : 'off'}`]),
  ];
  return parts.length > 0 ? parts.join(' ') : 'default (everything the settings enable)';
}

/**
 * The whole `sessions` section, checked.
 * @throws naming the file, role and setting that is wrong; nothing is loaded in its place.
 */
export function readSessionsSection(boardDir: string): Partial<Record<HierarchyRole, RoleLoadout>> {
  const file = configPath(boardDir);
  const doc = readJson(file);
  if (!doc || doc.sessions === undefined) return {};
  const bad = (what: string): never => {
    throw new Error(`loadout: ${file}: ${what}`);
  };
  if (!isObject(doc.sessions)) return bad("'sessions' must be an object");
  const out: Partial<Record<HierarchyRole, RoleLoadout>> = {};
  for (const [role, value] of Object.entries(doc.sessions)) {
    if (!(LOADOUT_ROLES as readonly string[]).includes(role)) {
      bad(`unknown role 'sessions.${role}' (roles: ${LOADOUT_ROLES.join(', ')})`);
    }
    const at = `sessions.${role}`;
    if (!isObject(value)) return bad(`'${at}' must be an object`);
    for (const key of Object.keys(value)) {
      if (!SETTING_KEYS.includes(key)) {
        bad(`unknown setting '${at}.${key}' (settings: ${SETTING_KEYS.join(', ')})`);
      }
    }
    const { mcpServers, plugins, connectors } = value;
    if (
      mcpServers !== undefined &&
      (!Array.isArray(mcpServers) || mcpServers.some((n) => typeof n !== 'string' || !n))
    ) {
      bad(`'${at}.mcpServers' must be a list of server names`);
    }
    if (
      plugins !== undefined &&
      (!isObject(plugins) || Object.values(plugins).some((v) => typeof v !== 'boolean'))
    ) {
      bad(`'${at}.plugins' must map plugin names to true or false`);
    }
    if (connectors !== undefined && typeof connectors !== 'boolean') {
      bad(`'${at}.connectors' must be true or false`);
    }
    out[role as HierarchyRole] = value as RoleLoadout;
  }
  return out;
}

/** The settings files merged for the three keys the loadout depends on (a later file wins). */
function readSettings(files: readonly string[]): {
  enabledPlugins: Record<string, boolean>;
  connectorsOff: boolean;
  disabledMcpjson: string[];
} {
  const enabledPlugins: Record<string, boolean> = {};
  let connectorsOff = false;
  const disabledMcpjson: string[] = [];
  for (const file of files) {
    let doc: Json | undefined;
    try {
      doc = readJson(file);
    } catch {
      continue; // Claude Code ignores an unreadable settings layer too.
    }
    if (!doc) continue;
    if (isObject(doc.enabledPlugins)) {
      for (const [id, v] of Object.entries(doc.enabledPlugins)) enabledPlugins[id] = v === true;
    }
    if (typeof doc.disableClaudeAiConnectors === 'boolean') {
      connectorsOff = doc.disableClaudeAiConnectors;
    }
    disabledMcpjson.push(...stringList(doc.disabledMcpjsonServers));
  }
  return { enabledPlugins, connectorsOff, disabledMcpjson };
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** The install of each plugin Claude Code would load in `root`. */
function installedPlugins(
  claudeDir: string,
  root: string,
  enabled: Record<string, boolean>,
  hooks: CatalogueHooks,
): PluginEntry[] {
  const doc = readLayer(path.join(claudeDir, 'plugins', 'installed_plugins.json'), hooks);
  if (!doc || !isObject(doc.plugins)) return [];
  const out: PluginEntry[] = [];
  for (const [id, raw] of Object.entries(doc.plugins)) {
    const installs = (Array.isArray(raw) ? raw : []).filter(
      (e): e is Json => isObject(e) && typeof e.installPath === 'string',
    );
    const under = (e: Json): boolean =>
      typeof e.projectPath === 'string' && root.startsWith(e.projectPath + path.sep);
    const pick =
      installs.find((e) => e.projectPath === root) ??
      installs.find((e) => e.scope === 'user') ??
      installs.find(under) ??
      (enabled[id] ? installs[0] : undefined);
    if (!pick) continue;
    out.push({
      id,
      name: id.split('@')[0] as string,
      installPath: pick.installPath as string,
      origin: pick.scope === 'project' || pick.scope === 'local' ? 'project' : 'user',
      defaultOn: enabled[id] === true,
    });
  }
  return out;
}

/** The servers a plugin ships: its `.mcp.json` and the `mcpServers` of its manifest. */
function pluginServers(
  plugin: PluginEntry,
  claudeDir: string,
  hooks: CatalogueHooks,
): Record<string, { definition: Json; file: string }> {
  const found: Record<string, { raw: unknown; file: string }> = {};
  const add = (value: unknown, from: string): void => {
    if (typeof value === 'string') {
      const file = path.resolve(
        plugin.installPath,
        value.replace('${CLAUDE_PLUGIN_ROOT}', plugin.installPath),
      );
      add(readLayer(file, hooks), file);
    } else if (Array.isArray(value)) value.forEach((v) => add(v, from));
    else if (isObject(value)) {
      // Both shapes exist: `{ mcpServers: {...} }` and the bare map of servers.
      const map = isObject(value.mcpServers) ? value.mcpServers : value;
      for (const [server, raw] of Object.entries(map)) found[server] = { raw, file: from };
    }
  };
  const shipped = path.join(plugin.installPath, '.mcp.json');
  add(readLayer(shipped, hooks), shipped);
  const manifest = path.join(plugin.installPath, '.claude-plugin', 'plugin.json');
  add(readLayer(manifest, hooks)?.mcpServers, manifest);

  const data = path.join(claudeDir, 'plugins', 'data', plugin.id.replace(/[^A-Za-z0-9_-]/g, '-'));
  const expand = (v: unknown): unknown => {
    if (typeof v === 'string') {
      return v
        .replaceAll('${CLAUDE_PLUGIN_ROOT}', plugin.installPath)
        .replaceAll('${CLAUDE_PLUGIN_DATA}', data);
    }
    if (Array.isArray(v)) return v.map(expand);
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expand(x)]));
    return v;
  };
  const out: Record<string, { definition: Json; file: string }> = {};
  for (const [server, { raw, file }] of Object.entries(found)) {
    if (!isObject(raw)) continue;
    const def = expand(raw) as Json;
    // Claude Code gives a plugin's own process these two; keep that for the copy.
    if (typeof def.command === 'string') {
      def.env = {
        CLAUDE_PLUGIN_ROOT: plugin.installPath,
        CLAUDE_PLUGIN_DATA: data,
        ...(isObject(def.env) ? def.env : {}),
      };
    }
    out[server] = { definition: def, file };
  }
  return out;
}

const toolSafe = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_');

/**
 * Every server and plugin this project can load. `overrides` is the role's `plugins` map, so the
 * servers of a plugin the role switches on are included.
 */
export function buildCatalogue(
  deps: LoadoutDeps,
  overrides: Record<string, boolean> = {},
  hooks: CatalogueHooks = {},
): Catalogue {
  const claudeDir = claudeDirOf(deps.env);
  const root = path.resolve(deps.cwd);
  const settings = readSettings(deps.settingsFiles);
  const userFile = deps.env.CLAUDE_CONFIG_DIR
    ? path.join(claudeDir, '.claude.json')
    : path.join(homeOf(deps.env), '.claude.json');
  const user = readLayer(userFile, hooks) ?? {};
  const project =
    isObject(user.projects) && isObject(user.projects[root]) ? (user.projects[root] as Json) : {};
  const disabled = new Set(stringList(project.disabledMcpServers));
  const disabledMcpjson = new Set([
    ...settings.disabledMcpjson,
    ...stringList(project.disabledMcpjsonServers),
  ]);

  const servers = new Map<string, ServerEntry>();
  const add = (entry: ServerEntry, file: string): void => {
    servers.set(entry.name, entry);
    hooks.onServer?.(entry, file);
  };
  // Lowest precedence first: user, then the project's .mcp.json, then this project's local servers.
  const shared = path.join(root, '.mcp.json');
  const layers: [ServerEntry['origin'], string, unknown, Set<string> | undefined][] = [
    ['user', userFile, user.mcpServers, undefined],
    ['project', shared, readLayer(shared, hooks)?.mcpServers, disabledMcpjson],
    ['project', userFile, project.mcpServers, undefined],
  ];
  for (const [origin, file, layer, extraDisabled] of layers) {
    if (!isObject(layer)) continue;
    for (const [name, def] of Object.entries(layer)) {
      if (!isObject(def)) continue;
      const defaultOn = !disabled.has(name) && !extraDisabled?.has(name);
      add({ name, key: name, origin, defaultOn, definition: def }, file);
    }
  }

  const plugins = installedPlugins(claudeDir, root, settings.enabledPlugins, hooks);
  for (const p of plugins) {
    const on = p.name === REQUIRED_PLUGIN || (overrides[p.id] ?? overrides[p.name] ?? p.defaultOn);
    if (!on) continue;
    const shipped = Object.entries(pluginServers(p, claudeDir, hooks));
    for (const [server, { definition, file }] of shipped) {
      const name = `plugin:${p.name}:${server}`;
      add(
        {
          name,
          key: `plugin_${toolSafe(p.name)}_${toolSafe(server)}`,
          plugin: p.id,
          origin: 'plugin',
          // `on` includes the role's override: that plugin's servers load with no server list.
          defaultOn: !disabled.has(name),
          definition,
        },
        file,
      );
    }
  }
  return {
    servers: [...servers.values()],
    plugins,
    connectorsDefaultOn: !settings.connectorsOff,
  };
}

/** What the next session of a role loads, by server name and plugin id. */
export interface RoleState {
  servers: Map<string, boolean>;
  plugins: Map<string, boolean>;
  connectors: boolean;
}

/**
 * The one reading of a role's settings, shown by `cli-hierarchy loadout` and by the desktop app.
 * `catalogue` must be built with `settings.plugins` as its overrides.
 */
export function roleState(catalogue: Catalogue, settings: RoleLoadout): RoleState {
  const named = settings.mcpServers?.map((n) => findServer(catalogue, n)?.name ?? n);
  const required = (plugin: string | undefined): boolean =>
    catalogue.plugins.some((p) => p.id === plugin && p.name === REQUIRED_PLUGIN);
  const overrides = new Map(
    Object.entries(settings.plugins ?? {}).map(
      ([name, on]) => [findPlugin(catalogue, name)?.id ?? name, on] as const,
    ),
  );
  return {
    servers: new Map(
      catalogue.servers.map((s) => [
        s.name,
        required(s.plugin) || (named ? named.includes(s.name) : s.defaultOn),
      ]),
    ),
    plugins: new Map(
      catalogue.plugins.map((p) => [
        p.id,
        p.name === REQUIRED_PLUGIN || (overrides.get(p.id) ?? p.defaultOn),
      ]),
    ),
    connectors: settings.mcpServers
      ? false
      : (settings.connectors ?? catalogue.connectorsDefaultOn),
  };
}

/** A server by its name, or a plugin server by its bare name when only one has it. */
export function findServer(catalogue: Catalogue, name: string): ServerEntry | undefined {
  const exact = catalogue.servers.find((s) => s.name === name);
  if (exact) return exact;
  const bare = catalogue.servers.filter((s) => s.plugin && s.name.split(':')[2] === name);
  return bare.length === 1 ? bare[0] : undefined;
}

/** A plugin by `name@marketplace`, or by name when only one marketplace has it. */
export function findPlugin(catalogue: Catalogue, name: string): PluginEntry | undefined {
  const exact = catalogue.plugins.find((p) => p.id === name);
  if (exact) return exact;
  const named = catalogue.plugins.filter((p) => p.name === name);
  return named.length === 1 ? named[0] : undefined;
}

/** The installs of the plugin that must always load (there is one per marketplace). */
function requiredPlugins(catalogue: Catalogue): PluginEntry[] {
  const all = catalogue.plugins.filter((p) => p.name === REQUIRED_PLUGIN);
  const enabled = all.filter((p) => p.defaultOn);
  return enabled.length > 0 ? enabled : all.slice(0, 1);
}

/**
 * Check one role's settings against what this machine has and work out what the launch passes.
 * @throws naming the unknown name or the conflict.
 */
export function resolveSettings(
  deps: LoadoutDeps,
  role: HierarchyRole,
  settings: RoleLoadout,
): ResolvedLoadout | undefined {
  const recorded = normalizeLoadout(settings);
  if (Object.keys(recorded).length === 0) return undefined;
  const bad = (what: string): never => {
    throw new Error(`loadout: sessions.${role}: ${what}`);
  };
  const catalogue = buildCatalogue(deps, recorded.plugins);
  const required = requiredPlugins(catalogue);
  if (required.length === 0) {
    bad(
      `the '${REQUIRED_PLUGIN}' plugin is not installed for this project; its hooks must load with every loadout`,
    );
  }

  const enabledPlugins: Record<string, boolean> = {};
  for (const [name, on] of Object.entries(recorded.plugins ?? {})) {
    const plugin = findPlugin(catalogue, name);
    if (!plugin) {
      bad(
        `unknown plugin '${name}' (installed: ${catalogue.plugins.map((p) => p.id).join(', ') || 'none'})`,
      );
    } else {
      if (plugin.name === REQUIRED_PLUGIN && !on) {
        bad(
          `the '${REQUIRED_PLUGIN}' plugin cannot be switched off: the governance hooks are in it`,
        );
      }
      enabledPlugins[plugin.id] = on;
    }
  }
  for (const p of required) enabledPlugins[p.id] = true;

  const out: ResolvedLoadout = { recorded };
  out.settings = {
    enabledPlugins,
    ...(recorded.connectors === undefined
      ? {}
      : { disableClaudeAiConnectors: !recorded.connectors }),
  };

  if (recorded.mcpServers) {
    if (recorded.connectors === true) {
      bad(
        "'connectors: true' cannot be combined with 'mcpServers': a named server list starts Claude Code with --strict-mcp-config, which drops account connectors",
      );
    }
    const servers: Record<string, Json> = {};
    const chosen = recorded.mcpServers.map(
      (name) =>
        findServer(catalogue, name) ??
        bad(
          `unknown MCP server '${name}' (available: ${catalogue.servers.map((s) => s.name).join(', ') || 'none'})`,
        ),
    );
    const own = catalogue.servers.filter(
      (s) => s.plugin && required.some((p) => p.id === s.plugin),
    );
    if (own.length === 0) bad(`the '${REQUIRED_PLUGIN}' plugin has no MCP server definition`);
    for (const s of [...chosen, ...own]) {
      if (/\$\{user_config\./.test(JSON.stringify(s.definition))) {
        bad(
          `MCP server '${s.name}' needs its plugin's user configuration, which a named server list cannot carry`,
        );
      }
      servers[s.key] = s.definition;
    }
    out.servers = servers;
  }
  return out;
}

/**
 * The loadout the next session of `role` starts with; undefined when nothing is configured, so
 * the command line stays as it is without this feature.
 */
export function resolveLoadout(
  deps: LoadoutDeps,
  role: HierarchyRole,
): ResolvedLoadout | undefined {
  const settings = readSessionsSection(deps.boardDir)[role];
  return settings ? resolveSettings(deps, role, settings) : undefined;
}

/** Where the generated server configs live: the user's home, never the work tree. */
export function mcpConfigFile(
  deps: Pick<LoadoutDeps, 'boardDir' | 'env'>,
  session: string,
): string {
  const board = createHash('sha256').update(path.resolve(deps.boardDir)).digest('hex').slice(0, 12);
  return path.join(homeOf(deps.env), '.ai-sdlc', 'loadout', board, `${session}.json`);
}

/** Write the generated config for one session, readable by the owner only. */
function writeMcpConfig(
  deps: Pick<LoadoutDeps, 'boardDir' | 'env'>,
  session: string,
  servers: Record<string, Json>,
): string {
  const file = mcpConfigFile(deps, session);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Removed first: `mode` applies only when the file is created.
  rmSync(file, { force: true });
  writeFileSync(file, JSON.stringify({ mcpServers: servers }) + '\n', { mode: 0o600, flag: 'wx' });
  return file;
}

/**
 * The launch flags of a resolved loadout, writing the server config when there is one. The
 * `--flag=value` form keeps the variadic `--mcp-config` from taking the prompt that follows.
 */
export function loadoutArgs(
  deps: Pick<LoadoutDeps, 'boardDir' | 'env'>,
  session: string,
  loadout: ResolvedLoadout | undefined,
): string[] {
  if (!loadout) return [];
  const { enabledPlugins, disableClaudeAiConnectors } = loadout.settings ?? {};
  // Built key by key: no other setting may ever reach `--settings` (AISDLC-664.5).
  const settings = {
    ...(enabledPlugins ? { enabledPlugins } : {}),
    ...(disableClaudeAiConnectors === undefined ? {} : { disableClaudeAiConnectors }),
  };
  return [
    ...(loadout.servers
      ? [
          '--strict-mcp-config',
          `--mcp-config=${shellQuote(writeMcpConfig(deps, session, loadout.servers))}`,
        ]
      : []),
    ...(Object.keys(settings).length > 0
      ? [`--settings=${shellQuote(JSON.stringify(settings))}`]
      : []),
  ];
}

/** One `loadout set` switch. */
export type LoadoutChange =
  | { kind: 'mcp'; name: string; on: boolean }
  | { kind: 'plugin'; name: string; on: boolean }
  | { kind: 'connectors'; on: boolean };

/**
 * Apply the changes to one role's settings. A setting that ends up equal to the default is
 * removed, so switching something off and on again restores the untouched launch.
 * @throws for an unknown name or a change the launch would refuse; nothing is written then.
 */
export function changedSettings(
  deps: LoadoutDeps,
  role: HierarchyRole,
  current: RoleLoadout,
  changes: readonly LoadoutChange[],
): { next: RoleLoadout; notes: string[] } {
  const notes: string[] = [];
  const next: RoleLoadout = {
    ...(current.mcpServers ? { mcpServers: [...current.mcpServers] } : {}),
    plugins: { ...current.plugins },
    ...(current.connectors === undefined ? {} : { connectors: current.connectors }),
  };
  const plugins = next.plugins as Record<string, boolean>;
  const bad = (what: string): never => {
    throw new Error(`loadout: sessions.${role}: ${what}`);
  };

  // Plugins first: they decide which plugin servers exist.
  for (const c of changes) {
    if (c.kind !== 'plugin') continue;
    const catalogue = buildCatalogue(deps, plugins);
    const plugin = findPlugin(catalogue, c.name);
    if (!plugin) {
      return bad(
        `unknown plugin '${c.name}' (installed: ${catalogue.plugins.map((p) => p.id).join(', ') || 'none'})`,
      );
    }
    if (plugin.name === REQUIRED_PLUGIN && !c.on) {
      bad(`the '${REQUIRED_PLUGIN}' plugin cannot be switched off: the governance hooks are in it`);
    }
    delete plugins[plugin.id];
    delete plugins[plugin.name];
    if (c.on !== plugin.defaultOn) plugins[plugin.id] = c.on;
    if (next.mcpServers) {
      const own = buildCatalogue(deps, { [plugin.id]: true }).servers.filter(
        (s) => s.plugin === plugin.id,
      );
      const names = new Set(own.map((s) => s.name));
      next.mcpServers = next.mcpServers.filter(
        (n) => !names.has(n) && !own.some((s) => s.name.split(':')[2] === n),
      );
      if (c.on) next.mcpServers.push(...names);
    }
  }

  for (const c of changes) {
    if (c.kind === 'connectors') {
      const defaultOn = buildCatalogue(deps).connectorsDefaultOn;
      if (c.on && next.mcpServers) {
        bad(
          'connectors cannot load while some MCP servers are switched off (--strict-mcp-config drops them); switch those servers on first',
        );
      }
      if (c.on === defaultOn) delete next.connectors;
      else next.connectors = c.on;
    }
    if (c.kind !== 'mcp') continue;
    const catalogue = buildCatalogue(deps, plugins);
    const server = findServer(catalogue, c.name);
    if (!server) {
      return bad(
        `unknown MCP server '${c.name}' (available: ${catalogue.servers.map((s) => s.name).join(', ') || 'none'})`,
      );
    }
    const required = requiredPlugins(catalogue).map((p) => p.id);
    if (server.plugin && required.includes(server.plugin)) {
      if (!c.on) bad(`the '${REQUIRED_PLUGIN}' plugin's server cannot be switched off`);
      continue;
    }
    const defaults = catalogue.servers
      .filter((s) => s.defaultOn && !(s.plugin && required.includes(s.plugin)))
      .map((s) => s.name);
    if (!next.mcpServers && c.on && server.defaultOn) continue;
    const list = new Set(
      (next.mcpServers ?? defaults).map((n) => findServer(catalogue, n)?.name ?? n),
    );
    if (c.on) list.add(server.name);
    else list.delete(server.name);
    const isDefault = list.size === defaults.length && defaults.every((n) => list.has(n));
    if (isDefault) delete next.mcpServers;
    else {
      if (!next.mcpServers) {
        notes.push(
          `${role}: the server list is now explicit: claude.ai connectors do not load, and a server added later must be switched on`,
        );
        if (next.connectors === true) delete next.connectors;
      }
      next.mcpServers = [...list];
    }
  }
  const normalized = normalizeLoadout(next);
  resolveSettings(deps, role, normalized); // Never write a section that would stop a start.
  return { next: normalized, notes };
}

/** Write one role's settings into `config.json`, keeping everything else, and record who did it. */
export function writeRoleLoadout(
  boardDir: string,
  role: HierarchyRole,
  next: RoleLoadout,
  audit: { at: string; by: string; changes: readonly LoadoutChange[] },
): void {
  const file = configPath(boardDir);
  const doc = readJson(file) ?? {};
  const sessions: Json = { ...(isObject(doc.sessions) ? doc.sessions : {}) };
  if (Object.keys(next).length > 0) sessions[role] = next;
  else delete sessions[role];
  if (Object.keys(sessions).length > 0) doc.sessions = sessions;
  else delete doc.sessions;
  mkdirSync(boardDir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' });
  renameSync(tmp, file);
  appendFileSync(
    path.join(boardDir, 'loadout-changes.jsonl'),
    JSON.stringify({ ...audit, role, result: next }) + '\n',
  );
}
