/**
 * Every extension a session of a project can load (AISDLC-1908, RFC-0073 phase 1): plugins,
 * agents, skills, commands, hooks, rules and MCP servers, from the project, the user folder and
 * installed plugins. Each item names its file and the one way it can be changed. It reads only,
 * and every call reads the files again.
 *
 * Configuration files can hold credentials. A list carries names and paths; a show carries the text
 * of a Markdown file, one hook entry, or the names of a server's settings. Everything passes
 * {@link redactSecrets}, and no message quotes a file.
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import path from 'node:path';

import { redactSecrets } from '../dor/secret-redact.js';
import { encodeProjectDir } from './context-size.js';
import {
  markCopies,
  projectCopyOfPlugin,
  type Copy,
  type CopyKind,
  type CopyResult,
  type ExtensionMark,
} from './extension-rules.js';
import {
  buildCatalogue,
  claudeDirOf,
  loadoutDeps,
  type CatalogueHooks,
  type LoadoutDeps,
  type PluginEntry,
  type ServerEntry,
} from './loadout.js';
import type { HierarchyDeps } from './types.js';

export const EXTENSION_KINDS = [
  'plugin',
  'agent',
  'skill',
  'command',
  'hook',
  'rule',
  'mcp',
] as const;

export type ExtensionKind = (typeof EXTENSION_KINDS)[number];
export type ExtensionSource = 'project' | 'user' | 'plugin';
export type ExtensionRoute = 'pull-request' | 'user-file' | 'read-only';

export interface ExtensionItem {
  /** Opaque; a show takes it with the kind, never a path. */
  id: string;
  kind: ExtensionKind;
  name: string;
  source: ExtensionSource;
  file: string;
  route: ExtensionRoute;
  /** Why the item is read-only. */
  reason?: string;
  /** Set for a project file that git ignores, so a screen need not match the reason's words. */
  ignored?: true;
  /** The plugin the item comes from. */
  plugin?: string;
  /** Which copy of the name a session uses, by the tested rules of `extension-rules.ts`. */
  mark: ExtensionMark;
}

export interface ExtensionList {
  ok: true;
  items: ExtensionItem[];
  /** Files that could not be read, by name. */
  problems: string[];
  /** Per kind, what a project copy of a plugin's item does. */
  projectCopyOfPlugin: Record<CopyKind, CopyResult>;
}

export type ExtensionDetail =
  | { ok: true; item: ExtensionItem; text: string; truncated: boolean; problems: string[] }
  | { ok: false; reason: string };

export type ExtensionDeps = LoadoutDeps & Pick<HierarchyDeps, 'run'>;

/** The most characters of one item a show returns. */
export const MAX_EXTENSION_TEXT = 64 * 1024;

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_WALK_DEPTH = 6;
const MAX_WALK_ENTRIES = 5000;
const ID = /^[a-f0-9]{16}$/;

type Json = Record<string, unknown>;

interface Found {
  item: Omit<ExtensionItem, 'route' | 'reason'>;
  /** The folder a project or plugin item belongs to; a link leaving it gets no text. */
  base?: string;
  text: () => string;
  /** What a copy shares with its original, when that is not the text. Never leaves here. */
  same?: { identity: string; detail?: string };
  /** A plugin item's plugin; `linkTested` for one loaded from its marketplace folder. */
  owner?: Copy['plugin'];
}

interface Scan {
  found: Map<string, Found>;
  problems: Set<string>;
}

interface Owner {
  source: ExtensionSource;
  base?: string;
  plugin?: PluginEntry;
  linkTested?: boolean;
  off: boolean;
}

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function inside(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function realOf(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

/** True for anything at the path, a link that leads nowhere included. */
function present(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch (err) {
    // ENOTDIR: a file such as `.DS_Store` has nothing under it.
    return !['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code as string);
  }
}

/** The text of a regular file; a problem naming it (never quoting it) when it cannot be read. */
function readText(scan: Scan, file: string): string | undefined {
  if (!present(file)) return undefined;
  try {
    const stat = statSync(file);
    if (stat.isFile() && stat.size <= MAX_FILE_BYTES) return readFileSync(file, 'utf-8');
  } catch {
    // Reported below.
  }
  scan.problems.add(`cannot read ${file}`);
  return undefined;
}

function readObject(scan: Scan, file: string): Json | undefined {
  const text = readText(scan, file);
  if (text === undefined) return undefined;
  try {
    const doc: unknown = JSON.parse(text);
    if (isObject(doc)) return doc;
  } catch {
    // The parser's message quotes the file.
  }
  scan.problems.add(`cannot parse ${file} as a JSON object`);
  return undefined;
}

/** The files under `dir` that `wanted` accepts, following links once. */
function walk(scan: Scan, dir: string, wanted: (name: string) => boolean): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let budget = MAX_WALK_ENTRIES;
  const visit = (at: string, depth: number): void => {
    const real = realOf(at);
    if (seen.has(real)) return;
    seen.add(real);
    let names: string[];
    try {
      names = readdirSync(at).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') scan.problems.add(`cannot read ${at}`);
      return;
    }
    for (const name of names) {
      if (name === 'node_modules' || name === '.git') continue;
      if (budget-- <= 0) {
        scan.problems.add(`the list of ${dir} is cut`);
        return;
      }
      const file = path.join(at, name);
      let isDir = false;
      try {
        isDir = statSync(file).isDirectory();
      } catch {
        // A broken link: reading it reports the problem.
      }
      if (isDir && depth < MAX_WALK_DEPTH) visit(file, depth + 1);
      if (wanted(name)) out.push(file);
    }
  };
  visit(dir, 0);
  return out;
}

function add(
  scan: Scan,
  owner: Owner,
  kind: ExtensionKind,
  name: string,
  file: string,
  text: () => string,
  locator = '',
): string {
  const id = createHash('sha256')
    .update(JSON.stringify([kind, file, locator]))
    .digest('hex')
    .slice(0, 16);
  // The user folder is read first, so it keeps a file that is also the project's.
  if (scan.found.has(id)) return id;
  scan.found.set(id, {
    item: {
      id,
      kind,
      name: owner.plugin && kind !== 'plugin' ? `${owner.plugin.name}:${name}` : name,
      source: owner.source,
      file,
      ...(owner.plugin ? { plugin: owner.plugin.id } : {}),
      mark: owner.off ? 'switched off' : 'not known',
    },
    ...(owner.plugin
      ? {
          owner: {
            id: owner.plugin.id,
            name: owner.plugin.name,
            linkTested: owner.linkTested === true,
          },
        }
      : {}),
    ...(owner.base === undefined ? {} : { base: owner.base }),
    text,
  });
  return id;
}

/** The `name` of a Markdown file's front matter. */
function frontMatterName(scan: Scan, file: string): string | undefined {
  const text = readText(scan, file);
  if (text === undefined || !/^---\r?\n/.test(text)) return undefined;
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (block === undefined) {
    scan.problems.add(`invalid front matter in ${file}`);
    return undefined;
  }
  return /^name:[ \t]*["']?([^"'\r\n]+?)["']?[ \t]*$/m.exec(block)?.[1];
}

function addMarkdown(
  scan: Scan,
  owner: Owner,
  kind: ExtensionKind,
  name: string,
  file: string,
): void {
  add(scan, owner, kind, name, file, () => readText(scan, file) ?? '');
}

const markdown = (name: string): boolean => name.endsWith('.md');

function addAgents(scan: Scan, owner: Owner, dir: string): void {
  for (const file of dir.endsWith('.md') ? [dir] : walk(scan, dir, markdown)) {
    const name = frontMatterName(scan, file) ?? path.basename(file, '.md');
    addMarkdown(scan, owner, 'agent', name, file);
  }
}

function addCommands(scan: Scan, owner: Owner, dir: string): void {
  for (const file of dir.endsWith('.md') ? [dir] : walk(scan, dir, markdown)) {
    const rel = dir === file ? path.basename(file) : path.relative(dir, file);
    addMarkdown(scan, owner, 'command', rel.slice(0, -3).split(path.sep).join(':'), file);
  }
}

/** `dir` holds one folder per skill, or is itself one skill. */
function addSkills(scan: Scan, owner: Owner, dir: string, off: ReadonlySet<string>): void {
  const own = path.join(dir, 'SKILL.md');
  let folders: string[] = [dir];
  if (!present(own)) {
    try {
      folders = readdirSync(dir)
        .sort()
        .map((n) => path.join(dir, n));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') scan.problems.add(`cannot read ${dir}`);
      return;
    }
  }
  for (const folder of folders) {
    const file = path.join(folder, 'SKILL.md');
    // A link that leads nowhere is a skill that cannot be read.
    const broken = present(folder) && !existsSync(folder);
    if (!present(file) && !broken) continue;
    if (broken) scan.problems.add(`cannot read ${folder}`);
    const name = path.basename(folder);
    const switched = owner.off || (owner.source !== 'plugin' && off.has(name));
    addMarkdown(scan, { ...owner, off: switched }, 'skill', name, file);
  }
}

/** Addresses, header values and the rest of a secret shape are taken out of a hook's command. */
function scrubCommand(command: string): string {
  return redactSecrets(command)
    .replace(
      /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/?#'"]*@)?([^\s/?#'"]*)[/?#][^\s'"]*/gi,
      '$1$2/[left out]',
    )
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#'"]*@/gi, '$1')
    .replace(/((?:-H|--header)[ =]+(["'])[^:"']+:)(?:(?!\2).)*\2/g, '$1 [left out]$2');
}

/** What a show prints of one hook: an allow list, so no address, header or variable gets out. */
function hookText(event: string, matcher: unknown, hook: Json): string {
  const shown: Json = {};
  for (const key of ['type', 'timeout', 'async', 'once', 'model', 'shell', 'statusMessage']) {
    if (['string', 'number', 'boolean'].includes(typeof hook[key])) shown[key] = hook[key];
  }
  for (const key of ['command', 'prompt']) {
    if (typeof hook[key] === 'string') shown[key] = scrubCommand(hook[key]);
  }
  return JSON.stringify({ event, matcher, hook: shown }, null, 2);
}

/** The entries of one `hooks` map: `{ Event: [{ matcher, hooks: [...] }] }`. */
function addHookMap(scan: Scan, owner: Owner, file: string, map: unknown): void {
  if (!isObject(map)) return;
  for (const [event, groups] of Object.entries(map)) {
    if (!Array.isArray(groups)) continue;
    groups.forEach((group, i) => {
      if (!isObject(group) || !Array.isArray(group.hooks)) return;
      group.hooks.forEach((hook, j) => {
        if (!isObject(hook)) return;
        const matcher = typeof group.matcher === 'string' ? group.matcher : undefined;
        const name = matcher ? `${event}[${matcher}]` : event;
        const text = (): string => hookText(event, matcher, hook);
        const id = add(scan, owner, 'hook', name, file, text, `${event}/${i}/${j}`);
        const added = scan.found.get(id) as Found;
        added.same = { identity: JSON.stringify([hook.command, hook.prompt]) };
      });
    });
  }
}

/** The paths a manifest adds to a component; one that leaves the plugin is refused. */
function manifestPaths(
  scan: Scan,
  plugin: PluginEntry,
  manifest: string,
  value: unknown,
): string[] {
  const out: string[] = [];
  for (const entry of Array.isArray(value) ? value : [value]) {
    if (typeof entry !== 'string') continue;
    const file = path.resolve(
      plugin.installPath,
      entry.replace('${CLAUDE_PLUGIN_ROOT}', plugin.installPath),
    );
    if (inside(path.resolve(plugin.installPath), file)) out.push(file);
    else scan.problems.add(`${manifest} names a path outside the plugin`);
  }
  return out;
}

/**
 * The folder a session loads a plugin from. A plugin of a marketplace that is a folder on this
 * machine is loaded from that folder, not from the installed copy (tested, see extension-rules).
 */
function loadedFrom(scan: Scan, claudeDir: string, plugin: PluginEntry): string | undefined {
  const known = readObject(scan, path.join(claudeDir, 'plugins', 'known_marketplaces.json'));
  const entry = known?.[plugin.id.slice(plugin.name.length + 1)];
  const source = isObject(entry) && isObject(entry.source) ? entry.source : undefined;
  if (source?.source !== 'directory' || typeof source.path !== 'string') return undefined;
  const dir = path.resolve(source.path);
  const list = readObject(scan, path.join(dir, '.claude-plugin', 'marketplace.json'))?.plugins;
  const listed = (Array.isArray(list) ? list : []).find(
    (p): p is Json => isObject(p) && p.name === plugin.name,
  );
  if (typeof listed?.source !== 'string') return undefined;
  const root = path.resolve(dir, listed.source);
  return inside(dir, root) && existsSync(root) ? root : undefined;
}

function addPlugin(
  scan: Scan,
  installed: PluginEntry,
  folder: string | undefined,
  hooksOff: boolean,
): void {
  const plugin = folder ? { ...installed, installPath: folder } : installed;
  const root = plugin.installPath;
  const manifest = path.join(root, '.claude-plugin', 'plugin.json');
  if (!existsSync(root)) scan.problems.add(`cannot read ${root}`);
  const doc = readObject(scan, manifest);
  const off = !plugin.defaultOn;
  const text = (): string =>
    JSON.stringify(
      { id: plugin.id, version: doc?.version, description: doc?.description },
      null,
      2,
    );
  add(scan, { source: plugin.origin, off }, 'plugin', plugin.id, manifest, text, plugin.id);

  const linkTested = folder !== undefined;
  const owner: Owner = { source: 'plugin', base: root, plugin, linkTested, off };
  const paths = (key: string): string[] => [
    path.join(root, key),
    ...manifestPaths(scan, plugin, manifest, doc?.[key]),
  ];
  for (const dir of paths('agents')) addAgents(scan, owner, dir);
  for (const dir of paths('commands')) addCommands(scan, owner, dir);
  for (const dir of paths('skills')) addSkills(scan, owner, dir, new Set());

  // `disableAllHooks` turns off a plugin's hooks, not its other items.
  const hookOwner: Owner = { ...owner, off: off || hooksOff };
  const shipped = path.join(root, 'hooks', 'hooks.json');
  addHookMap(scan, hookOwner, shipped, readObject(scan, shipped)?.hooks);
  for (const value of Array.isArray(doc?.hooks) ? doc.hooks : [doc?.hooks]) {
    if (isObject(value)) {
      addHookMap(scan, hookOwner, manifest, isObject(value.hooks) ? value.hooks : value);
    } else {
      for (const file of manifestPaths(scan, plugin, manifest, value)) {
        addHookMap(scan, hookOwner, file, readObject(scan, file)?.hooks);
      }
    }
  }
}

/** The `.mcp.json` approvals of a settings file or of a project's record. */
function approve(approved: Switches['approved'], doc: Json): void {
  if (doc.enableAllProjectMcpServers === true) approved.all = true;
  const names = doc.enabledMcpjsonServers;
  if (Array.isArray(names)) {
    for (const name of names) if (typeof name === 'string') approved.names.add(name);
  }
}

interface Switches {
  skillsOff: Set<string>;
  /** Skills that run when typed and are left out of the `skill_listing`. */
  skillsHidden: Set<string>;
  hooksOff: boolean;
  /** The `.mcp.json` servers a session may start: all, or these names. */
  approved: { all: boolean; names: Set<string> };
}

/** The settings files: their hooks, and the switches that turn items off. */
function addSettings(scan: Scan, files: readonly string[], root: string): Switches {
  const overrides = new Map<string, unknown>();
  let hooksOff = false;
  const approved = { all: false, names: new Set<string>() };
  const docs: [string, Json][] = [];
  for (const file of files) {
    const doc = readObject(scan, file);
    if (!doc) continue;
    docs.push([file, doc]);
    if (isObject(doc.skillOverrides)) {
      for (const [name, value] of Object.entries(doc.skillOverrides)) overrides.set(name, value);
    }
    if (typeof doc.disableAllHooks === 'boolean') hooksOff = doc.disableAllHooks;
    approve(approved, doc);
  }
  for (const [file, doc] of docs) {
    const project = inside(path.join(root, '.claude'), file);
    const owner: Owner = project
      ? { source: 'project', base: root, off: hooksOff }
      : { source: 'user', off: hooksOff };
    addHookMap(scan, owner, file, doc.hooks);
  }
  const having = (value: string): Set<string> =>
    new Set([...overrides].filter(([, v]) => v === value).map(([k]) => k));
  return {
    skillsOff: having('off'),
    skillsHidden: having('user-invocable-only'),
    hooksOff,
    approved,
  };
}

/** `CLAUDE.md` files of the project's sub folders and of the folders above it. */
function otherClaudeMd(deps: ExtensionDeps, root: string): string[] {
  const names = ['CLAUDE.md', 'CLAUDE.local.md'];
  const listed = deps.run(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'],
    { cwd: root },
  );
  const below =
    listed.status === 0
      ? listed.stdout
          .split('\0')
          .filter((f) => names.includes(path.basename(f)))
          .map((f) => path.join(root, f))
      : [];
  const above: string[] = [];
  for (let dir = path.dirname(root); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    above.push(...names.map((n) => path.join(dir, n)));
  }
  return [...below, ...above];
}

/** The agents, skills, commands and rules of the user folder or of the project. */
function addFolder(
  scan: Scan,
  owner: Owner,
  claudeDir: string,
  ruleFiles: readonly string[],
  skillsOff: ReadonlySet<string>,
): void {
  addAgents(scan, owner, path.join(claudeDir, 'agents'));
  addCommands(scan, owner, path.join(claudeDir, 'commands'));
  addSkills(scan, owner, path.join(claudeDir, 'skills'), skillsOff);
  const base = owner.base ?? claudeDir;
  for (const file of [...ruleFiles, ...walk(scan, path.join(claudeDir, 'rules'), markdown)]) {
    if (!present(file)) continue;
    const name = inside(base, file) ? path.relative(base, file) : file;
    addMarkdown(scan, { ...owner, off: false }, 'rule', name, file);
  }
}

/** The program of a server's command, without its folder, arguments or leading assignments. */
function programOf(command: unknown): string | undefined {
  if (typeof command !== 'string') return undefined;
  const word = command.split(/\s+/).find((w) => w && !w.includes('='));
  return word === undefined ? undefined : path.basename(word);
}

/** A server by name, transport, program and the names of its settings. No value leaves here. */
function serverText(server: ServerEntry): string {
  const def = server.definition;
  const program = programOf(def.command);
  const transport = ['stdio', 'http', 'sse', 'ws'].find((t) => t === def.type);
  // The loadout adds these two to a plugin's server; they are not in its file.
  const added = server.plugin ? ['CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_DATA'] : [];
  const names = (v: unknown): string[] => (isObject(v) ? Object.keys(v) : []);
  return JSON.stringify(
    {
      name: server.name,
      transport: transport ?? (program ? 'stdio' : def.url ? 'http' : 'not known'),
      ...(program ? { program } : {}),
      variables: names(def.env).filter((n) => !added.includes(n)),
      headers: names(def.headers),
    },
    null,
    2,
  );
}

/** How a server starts, and the settings it starts with, without what the loadout adds. */
function serverIdentity(server: ServerEntry): { identity: string; detail: string } {
  const { command, args, url, env, headers } = server.definition;
  const own = isObject(env)
    ? Object.entries(env).filter(([k]) => !server.plugin || !k.startsWith('CLAUDE_PLUGIN_'))
    : [];
  return {
    identity: JSON.stringify([command, args, url]),
    detail: JSON.stringify([own, headers]),
  };
}

function addPluginsAndServers(
  scan: Scan,
  deps: ExtensionDeps,
  root: string,
  claudeDir: string,
  hooksOff: boolean,
): void {
  const hooks: CatalogueHooks = { onProblem: (m) => scan.problems.add(m) };
  const installed = buildCatalogue(deps, {}, hooks).plugins;
  const folders = new Map(installed.map((p) => [p.id, loadedFrom(scan, claudeDir, p)]));
  for (const plugin of installed) addPlugin(scan, plugin, folders.get(plugin.id), hooksOff);
  const byId = new Map(installed.map((p) => [p.id, p]));
  // Every plugin on, so the servers of a switched-off plugin are listed too.
  buildCatalogue(deps, Object.fromEntries(installed.map((p) => [p.id, true])), {
    ...hooks,
    onServer: (server, file) => {
      const plugin = server.plugin ? byId.get(server.plugin) : undefined;
      const off = !server.defaultOn || plugin?.defaultOn === false;
      const source = server.origin;
      // A plugin server's name already carries its plugin.
      const base = plugin?.installPath ?? (source === 'project' ? root : undefined);
      const owner: Owner = { source, ...(base ? { base } : {}), off };
      const text = (): string => serverText(server);
      // A plugin server's name already carries its plugin, so it gets no prefix.
      const folder = plugin && folders.get(plugin.id);
      // The server's file in the folder the session loads.
      const from =
        folder && inside(plugin.installPath, file)
          ? path.join(folder, path.relative(plugin.installPath, file))
          : file;
      const id = add(scan, owner, 'mcp', server.name, from, text, `${source}/${server.name}`);
      const added = scan.found.get(id) as Found;
      added.same = serverIdentity(server);
      if (plugin) {
        added.item.plugin = plugin.id;
        added.owner = { id: plugin.id, name: plugin.name, linkTested: folder !== undefined };
      }
    },
  });
}

/**
 * The settings files of a session in the board's project. The deps name the project files of the
 * directory the command runs from; in a linked worktree those are a second copy, so they are dropped.
 */
function settingsFilesOf(deps: ExtensionDeps, root: string, claudeDir: string): string[] {
  const cwd = path.resolve(deps.cwd);
  const elsewhere = cwd === root ? undefined : path.join(cwd, '.claude');
  return [
    ...new Set([
      path.join(claudeDir, 'settings.json'),
      path.join(root, '.claude', 'settings.json'),
      path.join(root, '.claude', 'settings.local.json'),
      ...deps.settingsFiles
        .map((f) => path.resolve(f))
        .filter((f) => path.dirname(f) !== elsewhere),
    ]),
  ];
}

/** How much of a transcript is read: the first listing stands near its start. */
const LISTING_HEAD_BYTES = 2 * 1024 * 1024;
/** How many of the latest written transcripts are read for the newest listing. */
const LISTING_TRANSCRIPTS = 20;

function headOf(file: string): string {
  const buffer = Buffer.alloc(Math.min(statSync(file).size, LISTING_HEAD_BYTES));
  const fd = openSync(file, 'r');
  try {
    return buffer.toString('utf-8', 0, readSync(fd, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(fd);
  }
}

/** The names of the newest first `skill_listing` of a session of this project. */
function newestSkillListing(claudeDir: string, root: string): Set<string> | undefined {
  const dir = path.join(claudeDir, 'projects', encodeProjectDir(root));
  let newest: { at: string; names: Set<string> } | undefined;
  try {
    const files = readdirSync(dir)
      .filter((n) => n.endsWith('.jsonl'))
      .map((n) => path.join(dir, n))
      .map((file) => ({ file, written: statSync(file).mtimeMs }))
      .sort((a, b) => b.written - a.written)
      .slice(0, LISTING_TRANSCRIPTS);
    for (const { file } of files) {
      for (const line of headOf(file).split('\n')) {
        if (!line.includes('"skill_listing"')) continue;
        let entry: unknown;
        try {
          entry = JSON.parse(line);
        } catch {
          continue;
        }
        if (!isObject(entry) || entry.isSidechain === true || !isObject(entry.attachment)) continue;
        const { type, isInitial, names } = entry.attachment;
        if (type !== 'skill_listing' || isInitial !== true || !Array.isArray(names)) continue;
        const at = String(entry.timestamp ?? '');
        if (!newest || at > newest.at) newest = { at, names: new Set(names.map(String)) };
        break;
      }
    }
  } catch {
    // No session of this project yet, or its folder cannot be read: nothing to compare with.
  }
  return newest?.names;
}

/** True for a rule file a session does not read at its start. */
function loadedLater(root: string, file: string, text: string): boolean {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (front !== undefined && /^paths:/m.test(front)) return true;
  const folder = path.dirname(file);
  return (
    path.basename(file).startsWith('CLAUDE') &&
    folder !== root &&
    folder !== path.join(root, '.claude') &&
    inside(root, folder)
  );
}

/** True for a skill its own settings keep out of the `skill_listing`. */
function hiddenByItself(found: Found, hidden: ReadonlySet<string>): boolean {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(found.text())?.[1] ?? '';
  return (
    /^disable-model-invocation:[ \t]*true[ \t]*$/m.test(front) ||
    (found.item.source !== 'plugin' && hidden.has(found.item.name))
  );
}

/** Give every item its mark. */
function setMarks(scan: Scan, root: string, claudeDir: string, switches: Switches): void {
  const userFile = path.join(claudeDir, '.claude.json');
  const projects = readObject(
    scan,
    present(userFile) ? userFile : path.join(path.dirname(claudeDir), '.claude.json'),
  )?.projects;
  const record = isObject(projects) ? projects[root] : undefined;
  if (isObject(record)) approve(switches.approved, record);
  const shared = path.join(root, '.mcp.json');

  const copies = [...scan.found.values()].map((found) => {
    const { kind, name, source, file, mark } = found.item;
    const text = kind === 'hook' || kind === 'mcp' || kind === 'plugin' ? '' : found.text();
    const bare =
      kind === 'mcp'
        ? name.slice(name.lastIndexOf(':') + 1)
        : kind === 'plugin'
          ? name.split('@')[0]
          : found.owner && kind !== 'hook'
            ? name.slice(found.owner.name.length + 1)
            : name;
    const untested =
      (kind === 'rule' && loadedLater(root, file, text)) ||
      (kind === 'mcp' &&
        file === shared &&
        !switches.approved.all &&
        !switches.approved.names.has(name));
    return {
      kind,
      name,
      bare: bare as string,
      source,
      mark,
      ...(found.owner ? { plugin: found.owner } : {}),
      real: realOf(file),
      identity: found.same?.identity ?? text,
      ...(found.same?.detail === undefined ? {} : { detail: found.same.detail }),
      untested,
      found,
    };
  });
  markCopies(copies, newestSkillListing(claudeDir, root), (c) =>
    hiddenByItself(c.found, switches.skillsHidden),
  );
  for (const copy of copies) copy.found.item.mark = copy.mark;
}

/** Read every file; the items keep their unredacted text for the one a show asks for. */
function scanAll(deps: ExtensionDeps): { scan: Scan; root: string; claudeDir: string } {
  const root = path.resolve(loadoutDeps(deps).cwd);
  const claudeDir = path.resolve(claudeDirOf(deps.env));
  const scan: Scan = { found: new Map(), problems: new Set() };
  const settingsFiles = settingsFilesOf(deps, root, claudeDir);
  const switches = addSettings(scan, settingsFiles, root);
  const { skillsOff, hooksOff } = switches;
  addFolder(
    scan,
    { source: 'user', off: false },
    claudeDir,
    [path.join(claudeDir, 'CLAUDE.md')],
    skillsOff,
  );
  addFolder(
    scan,
    { source: 'project', base: root, off: false },
    path.join(root, '.claude'),
    [
      path.join(root, 'CLAUDE.md'),
      path.join(root, '.claude', 'CLAUDE.md'),
      path.join(root, 'CLAUDE.local.md'),
      ...otherClaudeMd(deps, root),
    ],
    skillsOff,
  );
  addPluginsAndServers(scan, { ...deps, cwd: root, settingsFiles }, root, claudeDir, hooksOff);
  setMarks(scan, root, claudeDir, switches);
  return { scan, root, claudeDir };
}

type Route = Pick<ExtensionItem, 'route' | 'reason' | 'ignored'>;

const readOnly = (reason: string): Route => ({ route: 'read-only', reason });

/** Ask git which of the project's files it tracks and which it ignores. */
function gitRoutes(deps: ExtensionDeps, root: string, files: string[]): Map<string, Route> {
  const out = new Map<string, Route>();
  for (let i = 0; i < files.length; i += 200) {
    const chunk = files.slice(i, i + 200);
    const listed = deps.run('git', ['--literal-pathspecs', 'ls-files', '-z', '--', ...chunk], {
      cwd: root,
    });
    const tracked = new Set(listed.status === 0 ? listed.stdout.split('\0') : []);
    const rest = chunk.filter((f) => !tracked.has(f));
    // Exit 0: some are ignored; 1: none is.
    const checked =
      listed.status === 0 && rest.length > 0
        ? deps.run('git', ['-c', 'core.quotePath=false', 'check-ignore', '--', ...rest], {
            cwd: root,
          })
        : undefined;
    const answered =
      listed.status === 0 && (!checked || checked.status === 0 || checked.status === 1);
    const ignored = new Set(checked?.stdout.split('\n') ?? []);
    for (const file of chunk) {
      if (tracked.has(file)) out.set(file, { route: 'pull-request' });
      else if (!answered) {
        out.set(file, readOnly('git could not say whether it is tracked or ignored'));
      } else if (ignored.has(file)) {
        out.set(file, {
          ...readOnly('git ignores this file, so no pull request can carry a change'),
          ignored: true,
        });
      } else out.set(file, readOnly('git does not track this file'));
    }
  }
  return out;
}

/** The found items with their routes, names and paths redacted. */
function withRoutes(
  deps: ExtensionDeps,
  root: string,
  claudeDir: string,
  found: readonly Found[],
): ExtensionItem[] {
  const realRoot = realOf(root);
  const realClaude = realOf(claudeDir);
  const inProject = (f: Found): string | undefined => {
    const real = realOf(f.item.file);
    return f.item.source === 'project' && f.item.kind !== 'plugin' && inside(realRoot, real)
      ? path.relative(realRoot, real)
      : undefined;
  };
  const tracked = gitRoutes(deps, realRoot, [...new Set(found.flatMap((f) => inProject(f) ?? []))]);
  const route = (f: Found): Route => {
    const { source, kind, file } = f.item;
    if (source === 'plugin' || kind === 'plugin') {
      return readOnly('plugin files are read-only: an update would discard an edit');
    }
    if (source === 'user') {
      return inside(realClaude, realOf(file))
        ? { route: 'user-file' }
        : readOnly('its real place is outside the Claude user folder (~/.claude)');
    }
    const rel = inProject(f);
    return rel === undefined
      ? readOnly('its real place is outside the project')
      : (tracked.get(rel) as Route);
  };
  return found.map((f) => ({
    ...f.item,
    name: redactSecrets(f.item.name),
    file: redactSecrets(f.item.file),
    ...route(f),
  }));
}

const redactAll = (lines: Iterable<string>): string[] => [...lines].map((l) => redactSecrets(l));

/** Every item, in the order of {@link EXTENSION_KINDS}, then by name. */
export function listExtensions(deps: ExtensionDeps): ExtensionList {
  const { scan, root, claudeDir } = scanAll(deps);
  const items = withRoutes(deps, root, claudeDir, [...scan.found.values()]).sort(
    (a, b) =>
      EXTENSION_KINDS.indexOf(a.kind) - EXTENSION_KINDS.indexOf(b.kind) ||
      a.name.localeCompare(b.name) ||
      a.file.localeCompare(b.file),
  );
  return {
    ok: true,
    items,
    problems: redactAll(scan.problems),
    projectCopyOfPlugin: projectCopyOfPlugin(),
  };
}

/** One item with its text. Takes a kind and an id of {@link listExtensions}, never a path. */
export function showExtension(deps: ExtensionDeps, kind: string, id: string): ExtensionDetail {
  if (!(EXTENSION_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, reason: `unknown kind (kinds: ${EXTENSION_KINDS.join(', ')})` };
  }
  if (!ID.test(id)) {
    return { ok: false, reason: 'not an item id: show takes an id of the list, never a path' };
  }
  const { scan, root, claudeDir } = scanAll(deps);
  const found = scan.found.get(id);
  if (!found || found.item.kind !== kind) return { ok: false, reason: `no ${kind} has this id` };
  const [item] = withRoutes(deps, root, claudeDir, [found]) as [ExtensionItem];
  const { file } = found.item;
  const linkedOut =
    found.base !== undefined &&
    inside(found.base, file) &&
    !inside(realOf(found.base), realOf(file));
  // Redacted before the cut, so a cut cannot split a credential into a shape that is missed.
  const text = linkedOut ? '' : redactSecrets(found.text());
  if (linkedOut) {
    scan.problems.add(`no text: ${file} links outside the folder it belongs to`);
  }
  return {
    ok: true,
    item,
    text: text.slice(0, MAX_EXTENSION_TEXT),
    truncated: text.length > MAX_EXTENSION_TEXT,
    problems: redactAll(scan.problems),
  };
}
