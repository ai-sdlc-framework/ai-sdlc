import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runExtensionsCommand } from '../cli/hierarchy-extensions.js';
import { runHierarchyCli } from '../cli/hierarchy.js';
import { SECRET, writeLoadoutMachine } from './__test-helpers/loadout-fixture.js';
import { encodeProjectDir } from './context-size.js';
import {
  EXTENSION_KINDS,
  listExtensions,
  MAX_EXTENSION_TEXT,
  showExtension,
  type ExtensionDeps,
  type ExtensionItem,
} from './extensions.js';
import { createSystemRunner } from './system-runner.js';
import type { HierarchyDeps } from './types.js';

let base: string;
let root: string;
let home: string;
let claude: string;
let deps: HierarchyDeps;
let logs: string[];

/** A credential with no known shape, so only leaving the value out protects it. */
const PLANTED = 'plantedvalue0042';

function put(file: string, content: unknown): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}

function git(...args: string[]): void {
  const done = spawnSync('git', args, { cwd: root, encoding: 'utf-8' });
  expect(done.status, done.stderr).toBe(0);
}

const hooksOf = (command: string): unknown => ({
  PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }],
});

/** One agent, skill, command, rule and hook file set under a `.claude` folder. */
function writeFolder(dir: string): void {
  put(path.join(dir, 'agents', 'reviewer.md'), '---\nname: reviewer\n---\nReview.');
  put(path.join(dir, 'skills', 'audit', 'SKILL.md'), '# audit');
  put(path.join(dir, 'commands', 'ops', 'ship.md'), '# ship');
  put(path.join(dir, 'rules', 'style.md'), '# style');
}

beforeEach(() => {
  // Real paths: the temp folder is itself a link on macOS.
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'extensions-')));
  root = path.join(base, 'project');
  mkdirSync(root);
  // The fixture's home sits beside the project.
  const machine = writeLoadoutMachine(root);
  home = machine.home;
  claude = path.join(home, '.claude');
  git('init', '-q');

  writeFolder(claude);
  put(path.join(claude, 'CLAUDE.md'), 'user rules');
  writeFolder(path.join(root, '.claude'));
  put(path.join(root, 'CLAUDE.md'), 'project rules');
  put(path.join(root, 'pkg', 'CLAUDE.md'), 'package rules');
  put(path.join(root, '.claude', 'settings.json'), { hooks: hooksOf('lint') });
  put(path.join(root, '.gitignore'), 'home/\n');
  git('add', '-A');

  const slack = path.join(claude, 'plugins', 'cache', 'slack');
  writeFolder(slack);
  put(path.join(slack, 'agents', 'helper.md'), '# helper');
  put(path.join(slack, 'skills', 'post', 'SKILL.md'), '# post');
  put(path.join(slack, 'commands', 'send.md'), '# send');
  put(path.join(slack, 'hooks', 'hooks.json'), { hooks: hooksOf('notify') });
  put(path.join(slack, '.claude-plugin', 'plugin.json'), { name: 'slack', version: '1.2.3' });

  logs = [];
  deps = {
    boardDir: path.join(root, '.ai-sdlc', 'dispatch'),
    cwd: root,
    env: { HOME: home },
    settingsFiles: [machine.settingsFile],
    run: createSystemRunner(),
    log: (l: string) => logs.push(l),
  } as unknown as HierarchyDeps;
});

afterEach(() => {
  vi.restoreAllMocks();
  removeFixtureDir(base);
});

const list = (d: ExtensionDeps = deps): ExtensionItem[] => listExtensions(d).items;

function find(kind: string, name: string, source?: string): ExtensionItem {
  const hits = list().filter(
    (i) => i.kind === kind && i.name === name && (!source || i.source === source),
  );
  expect(hits, `${kind} ${name} ${source ?? ''}`).toHaveLength(1);
  return hits[0] as ExtensionItem;
}

function show(item: ExtensionItem): { text: string; truncated: boolean; problems: string[] } {
  const out = showExtension(deps, item.kind, item.id);
  if (!out.ok) throw new Error(out.reason);
  return out;
}

/** Every file of the fixture with its time of change and content. */
function snapshot(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) return snapshot(file);
    return [`${file} ${statSync(file).mtimeMs} ${readFileSync(file, 'base64')}`];
  });
}

describe('extensions (AISDLC-1908)', () => {
  it('lists all seven kinds with kind, source, file and route', () => {
    const slack = path.join(claude, 'plugins', 'cache', 'slack');
    const project = path.join(root, '.claude');
    const expected: [string, string, string, string, string][] = [
      ['agent', 'reviewer', 'user', path.join(claude, 'agents', 'reviewer.md'), 'user-file'],
      ['skill', 'audit', 'user', path.join(claude, 'skills', 'audit', 'SKILL.md'), 'user-file'],
      ['command', 'ops:ship', 'user', path.join(claude, 'commands', 'ops', 'ship.md'), 'user-file'],
      ['rule', 'CLAUDE.md', 'user', path.join(claude, 'CLAUDE.md'), 'user-file'],
      ['rule', 'rules/style.md', 'user', path.join(claude, 'rules', 'style.md'), 'user-file'],
      ['mcp', 'browser', 'user', path.join(home, '.claude.json'), 'read-only'],
      ['agent', 'reviewer', 'project', path.join(project, 'agents', 'reviewer.md'), 'pull-request'],
      [
        'skill',
        'audit',
        'project',
        path.join(project, 'skills', 'audit', 'SKILL.md'),
        'pull-request',
      ],
      [
        'command',
        'ops:ship',
        'project',
        path.join(project, 'commands', 'ops', 'ship.md'),
        'pull-request',
      ],
      ['hook', 'PreToolUse[Bash]', 'project', path.join(project, 'settings.json'), 'pull-request'],
      ['rule', 'CLAUDE.md', 'project', path.join(root, 'CLAUDE.md'), 'pull-request'],
      ['rule', 'pkg/CLAUDE.md', 'project', path.join(root, 'pkg', 'CLAUDE.md'), 'pull-request'],
      ['mcp', 'backlog', 'project', path.join(root, '.mcp.json'), 'pull-request'],
      [
        'plugin',
        'slack@slack',
        'user',
        path.join(slack, '.claude-plugin', 'plugin.json'),
        'read-only',
      ],
      ['agent', 'slack:helper', 'plugin', path.join(slack, 'agents', 'helper.md'), 'read-only'],
      [
        'skill',
        'slack:post',
        'plugin',
        path.join(slack, 'skills', 'post', 'SKILL.md'),
        'read-only',
      ],
      ['command', 'slack:send', 'plugin', path.join(slack, 'commands', 'send.md'), 'read-only'],
      [
        'hook',
        'slack:PreToolUse[Bash]',
        'plugin',
        path.join(slack, 'hooks', 'hooks.json'),
        'read-only',
      ],
      ['mcp', 'plugin:slack:slack', 'plugin', path.join(slack, '.mcp.json'), 'read-only'],
    ];
    for (const [kind, name, source, file, route] of expected) {
      expect(find(kind, name, source)).toMatchObject({ file, route });
    }
    expect(new Set(list().map((i) => i.kind))).toEqual(new Set(EXTENSION_KINDS));
    expect(listExtensions(deps).problems).toEqual([]);
    expect(show(find('agent', 'slack:helper')).text).toBe('# helper');
    expect(show(find('plugin', 'slack@slack')).text).toContain('1.2.3');
  });

  it('gives an ignored project file no route and says why', () => {
    const named = (): ExtensionItem =>
      list().find(
        (i) => i.file === path.join(root, '.claude', 'rules', 'style.md'),
      ) as ExtensionItem;
    expect(named()).toMatchObject({ route: 'pull-request' });
    git('rm', '-q', '--cached', '.claude/rules/style.md');
    expect(named()).toMatchObject({ route: 'read-only', reason: 'git does not track this file' });
    put(path.join(root, '.gitignore'), 'home/\n.claude/rules/\n');
    expect(named().route).toBe('read-only');
    expect(named().reason).toContain('git ignores this file');
  });

  it('is read-only with the reason when git cannot answer', () => {
    const items = list({
      ...deps,
      run: () => ({ status: 128, stdout: '', stderr: 'not a repository' }),
    });
    const item = items.find((i) => i.kind === 'agent' && i.source === 'project');
    expect(item).toMatchObject({ route: 'read-only' });
    expect(item?.reason).toContain('git could not say');
  });

  it('keeps a user item that links outside ~/.claude read-only', () => {
    const elsewhere = path.join(base, 'elsewhere', 'linked');
    put(path.join(elsewhere, 'SKILL.md'), '# linked');
    symlinkSync(elsewhere, path.join(claude, 'skills', 'linked'));
    const item = find('skill', 'linked', 'user');
    expect(item.route).toBe('read-only');
    expect(item.reason).toContain('outside the Claude user folder');
    expect(show(item).text).toBe('# linked');
  });

  it('gives no text for a project file that links outside the project', () => {
    const target = put(path.join(base, 'elsewhere', 'netrc'), `machine x password ${PLANTED}`);
    symlinkSync(target, path.join(root, '.claude', 'agents', 'leak.md'));
    const item = find('agent', 'leak', 'project');
    expect(item).toMatchObject({
      route: 'read-only',
      reason: 'its real place is outside the project',
    });
    const out = show(item);
    expect(out.text).toBe('');
    expect(out.problems.join()).toContain('links outside');
    expect(JSON.stringify(out)).not.toContain(PLANTED);
  });

  it('lists every copy of a name and marks what a settings file switches off', () => {
    put(path.join(root, '.claude', 'settings.local.json'), {
      skillOverrides: { audit: 'off' },
      disableAllHooks: true,
    });
    const audits = list().filter((i) => i.kind === 'skill' && i.name === 'audit');
    expect(audits.map((i) => i.source).sort()).toEqual(['project', 'user']);
    expect(audits.map((i) => i.mark)).toEqual(['switched off', 'switched off']);
    expect(find('skill', 'slack:post').mark).toBe('in use');
    expect(find('hook', 'PreToolUse[Bash]', 'project').mark).toBe('switched off');
    expect(find('hook', 'slack:PreToolUse[Bash]').mark).toBe('switched off');
    put(path.join(root, '.mcp.json'), { mcpServers: { browser: { command: 'b' } } });
    expect(list().filter((i) => i.kind === 'mcp' && i.name === 'browser')).toHaveLength(2);
    put(path.join(claude, 'settings.json'), { enabledPlugins: { 'slack@slack': false } });
    expect(find('plugin', 'slack@slack').mark).toBe('switched off');
    expect(find('agent', 'slack:helper').mark).toBe('switched off');
    expect(find('mcp', 'plugin:slack:slack').mark).toBe('switched off');
  });

  it('takes the project settings of the board, not of the linked worktree it runs from', () => {
    const tree = path.join(root, '.worktrees', 'task');
    const settings = path.join(tree, '.claude', 'settings.json');
    put(settings, {
      hooks: hooksOf('lint'),
      skillOverrides: { audit: 'off' },
      disableAllHooks: true,
    });
    const from: HierarchyDeps = {
      ...deps,
      cwd: tree,
      settingsFiles: [...deps.settingsFiles, settings],
    };
    const items = list(from);
    expect(items.filter((i) => i.file === settings)).toEqual([]);
    expect(items.filter((i) => i.kind === 'hook').map((i) => i.source)).toEqual([
      'project',
      'plugin',
    ]);
    const off = items.filter((i) => i.mark === 'switched off').map((i) => i.kind);
    expect(off).not.toContain('skill');
    expect(off).not.toContain('hook');
  });

  it('never prints a planted credential', () => {
    put(path.join(root, '.mcp.json'), {
      mcpServers: {
        remote: {
          type: 'http',
          url: `https://u:${PLANTED}@h.example/${PLANTED}?k=${PLANTED}`,
          headers: { Authorization: PLANTED, 'X-Other': PLANTED },
          env: { SERVICE: PLANTED },
        },
        local: { command: `KEY=${PLANTED} /opt/bin/tool --k ${PLANTED}`, args: [PLANTED] },
      },
    });
    put(path.join(claude, 'settings.json'), {
      env: { OTHER: PLANTED },
      apiKeyHelper: PLANTED,
      hooks: {
        Stop: [
          {
            hooks: [
              {
                type: 'command',
                command: `curl -H "X-Key: ${PLANTED}" https://h.example/hook/${PLANTED} --api-key ${PLANTED}`,
                args: [PLANTED],
                env: { A: PLANTED },
              },
              { type: 'http', url: `https://h.example/${PLANTED}`, headers: { A: PLANTED } },
            ],
          },
        ],
      },
    });
    const all = list();
    const shown = all.map((i) => show(i));
    const output = JSON.stringify([listExtensions(deps), shown]);
    expect(output).not.toContain(PLANTED);
    expect(output).not.toContain(SECRET);
    expect(JSON.parse(show(find('mcp', 'local')).text)).toEqual({
      name: 'local',
      transport: 'stdio',
      program: 'tool',
      variables: [],
      headers: [],
    });
    expect(JSON.parse(show(find('mcp', 'remote')).text)).toMatchObject({
      transport: 'http',
      variables: ['SERVICE'],
      headers: ['Authorization', 'X-Other'],
    });
  });

  it('refuses a path, an unknown id and an unknown kind', () => {
    const agent = find('agent', 'reviewer', 'user');
    for (const [kind, id, reason] of [
      ['agent', agent.file, 'never a path'],
      ['agent', '../settings.json', 'never a path'],
      ['agent', '0'.repeat(16), 'no agent has this id'],
      ['skill', agent.id, 'no skill has this id'],
      ['theme', agent.id, 'unknown kind'],
    ] as const) {
      const out = showExtension(deps, kind, id);
      expect(out.ok).toBe(false);
      expect(!out.ok && out.reason).toContain(reason);
    }
  });

  it('names a bad file without quoting it and still lists the rest', () => {
    const settings = put(path.join(root, '.claude', 'settings.local.json'), `{ ${PLANTED}`);
    const mcp = put(path.join(root, '.mcp.json'), `{ "a": "${PLANTED}`);
    const open = put(path.join(claude, 'agents', 'open.md'), `---\nname: ${PLANTED}`);
    const sealed = put(path.join(claude, 'agents', 'sealed.md'), 'x');
    chmodSync(sealed, 0);
    symlinkSync(path.join(base, 'gone'), path.join(claude, 'skills', 'gone'));
    const manifest = put(path.join(claude, 'plugins', 'cache', 'slack', '.mcp.json'), `${PLANTED}`);
    const out = listExtensions(deps);
    chmodSync(sealed, 0o600);
    const problems = out.problems.join('\n');
    for (const file of [settings, mcp, open, path.join(claude, 'skills', 'gone'), manifest]) {
      expect(problems).toContain(file);
    }
    // Root reads a sealed file all the same.
    if (process.getuid?.() !== 0) expect(problems).toContain(sealed);
    expect(problems).not.toContain(PLANTED);
    expect(out.items.map((i) => i.name)).toEqual(
      expect.arrayContaining(['open', 'sealed', 'gone', 'reviewer', 'browser']),
    );
  });

  it('reads what a manifest names, refuses a path outside the plugin and cuts long text', () => {
    const slack = path.join(claude, 'plugins', 'cache', 'slack');
    put(path.join(slack, 'extra', 'one.md'), '# one');
    put(path.join(slack, 'more.json'), { hooks: hooksOf('more') });
    put(path.join(slack, '.claude-plugin', 'plugin.json'), {
      agents: ['./extra/one.md', '../../outside'],
      commands: './extra/one.md',
      hooks: ['./more.json', { SessionStart: [{ hooks: [{ type: 'command', command: 'hi' }] }] }],
    });
    put(path.join(slack, 'agents', 'long.md'), 'a '.repeat(MAX_EXTENSION_TEXT));
    expect(find('agent', 'slack:one').source).toBe('plugin');
    expect(find('command', 'slack:one').source).toBe('plugin');
    expect(find('hook', 'slack:SessionStart').route).toBe('read-only');
    expect(list().filter((i) => i.name === 'slack:PreToolUse[Bash]')).toHaveLength(2);
    expect(listExtensions(deps).problems.join()).toContain('outside the plugin');
    const long = show(find('agent', 'slack:long'));
    expect(long.truncated).toBe(true);
    expect(long.text).toHaveLength(MAX_EXTENSION_TEXT);
  });

  it('runs both commands as JSON and writes no file', async () => {
    const before = snapshot(base).filter((f) => !f.includes(`${path.sep}.git${path.sep}`));
    expect(runExtensionsCommand(['--board-dir', deps.boardDir, '--json'], deps)).toBe(0);
    const listed = JSON.parse(logs.pop() as string) as { items: ExtensionItem[] };
    const item = listed.items[0] as ExtensionItem;
    expect(runExtensionsCommand(['show', item.kind, item.id], deps)).toBe(0);
    expect(runExtensionsCommand(['show', 'agent', 'x/y'], deps)).toBe(1);
    expect(await runHierarchyCli(['extensions', 'list'], deps)).toBe(0);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect(runExtensionsCommand(['show'], deps)).toBe(2);
    expect(runExtensionsCommand(['remove', 'x'], deps)).toBe(2);
    expect(snapshot(base).filter((f) => !f.includes(`${path.sep}.git${path.sep}`))).toEqual(before);
  });
});

describe('extension marks on files (AISDLC-1909)', () => {
  const skill = (dir: string, name: string, body: string): string =>
    put(path.join(dir, 'skills', name, 'SKILL.md'), body);
  const transcript = (name: string, lines: unknown[]): string =>
    put(
      path.join(claude, 'projects', encodeProjectDir(root), name),
      lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'),
    );
  const listing = (timestamp: string, names: string[], over: object = {}): unknown => ({
    timestamp,
    attachment: { type: 'skill_listing', isInitial: true, names },
    ...over,
  });
  const markOf = (name: string, source: string): string => find('skill', name, source).mark;

  // The fixture writes one text in both folders; a copy that was edited differs.
  beforeEach(() => {
    skill(path.join(root, '.claude'), 'audit', '# audit, project');
    put(path.join(root, '.claude', 'agents', 'reviewer.md'), '---\nname: reviewer\n---\nHere.');
  });

  it('marks the copy a session uses and says what a project copy does', () => {
    expect(markOf('audit', 'user')).toBe('in use');
    expect(markOf('audit', 'project')).toBe('replaced');
    expect(find('agent', 'reviewer', 'project').mark).toBe('in use');
    expect(find('agent', 'reviewer', 'user').mark).toBe('replaced');
    expect(find('plugin', 'slack@slack').mark).toBe('in use');
    expect(listExtensions(deps).projectCopyOfPlugin.hook).toBe('runs twice');
    const shownMark = showExtension(deps, 'skill', find('skill', 'audit', 'project').id);
    expect(shownMark.ok && shownMark.item.mark).toBe('replaced');
  });

  it('compares skill marks with the newest first listing of the project', () => {
    skill(claude, 'gone', '# gone');
    skill(claude, 'typed', '---\ndisable-model-invocation: true\n---\nx');
    skill(claude, 'quiet', '# quiet');
    put(path.join(root, '.claude', 'settings.local.json'), {
      skillOverrides: { quiet: 'user-invocable-only' },
    });
    transcript('old.jsonl', [listing('2026-01-01T00:00:00Z', ['audit', 'gone', 'slack:post'])]);
    expect(markOf('gone', 'user')).toBe('in use');
    transcript('new.jsonl', [
      '{ "skill_listing" cut',
      listing('2026-03-01T00:00:00Z', ['gone'], { isSidechain: true }),
      listing('2026-02-01T00:00:00Z', ['audit', 'slack:post']),
    ]);
    expect(markOf('gone', 'user')).toBe('not known');
    expect(markOf('audit', 'user')).toBe('in use');
    expect(markOf('slack:post', 'plugin')).toBe('in use');
    expect(markOf('typed', 'user')).toBe('in use');
    expect(markOf('quiet', 'user')).toBe('in use');
  });

  it('reads a plugin of a folder marketplace from that folder', () => {
    const market = path.join(base, 'market');
    put(path.join(market, '.claude-plugin', 'marketplace.json'), {
      plugins: [{ name: 'slack', source: './slack' }],
    });
    put(path.join(claude, 'plugins', 'known_marketplaces.json'), {
      slack: { source: { source: 'directory', path: market } },
    });
    skill(path.join(market, 'slack'), 'audit', '# from the folder');
    put(path.join(market, 'slack', '.mcp.json'), { mcpServers: { slack: { url: 'https://x' } } });
    symlinkSync(
      path.join(market, 'slack', 'skills', 'audit'),
      path.join(claude, 'skills', 'linked'),
    );
    const item = find('skill', 'slack:audit');
    expect(item.file).toBe(path.join(market, 'slack', 'skills', 'audit', 'SKILL.md'));
    expect(find('mcp', 'plugin:slack:slack').file).toBe(path.join(market, 'slack', '.mcp.json'));
  });

  it('marks a user link into that folder as the one in use', () => {
    const market = path.join(base, 'market');
    put(path.join(market, '.claude-plugin', 'marketplace.json'), {
      plugins: [{ name: 'slack', source: './slack' }],
    });
    put(path.join(claude, 'plugins', 'known_marketplaces.json'), {
      slack: { source: { source: 'directory', path: market } },
    });
    skill(path.join(market, 'slack'), 'rubric', '# rubric');
    symlinkSync(
      path.join(market, 'slack', 'skills', 'rubric'),
      path.join(claude, 'skills', 'rubric'),
    );
    expect(markOf('rubric', 'user')).toBe('in use');
    expect(markOf('slack:rubric', 'plugin')).toBe('replaced');
  });

  it('is not known for a server nobody approved and for a rule read later', () => {
    put(path.join(root, '.claude', 'rules', 'scoped.md'), '---\npaths:\n  - "src/**"\n---\nx');
    expect(find('rule', '.claude/rules/scoped.md').mark).toBe('not known');
    expect(find('rule', 'pkg/CLAUDE.md').mark).toBe('not known');
    expect(find('rule', 'CLAUDE.md', 'project').mark).toBe('in use');
    expect(find('mcp', 'backlog').mark).toBe('not known');
    put(path.join(root, '.claude', 'settings.local.json'), { enabledMcpjsonServers: ['backlog'] });
    expect(find('mcp', 'backlog').mark).toBe('in use');
  });

  it('lists no skill for a plain file in a skills folder', () => {
    put(path.join(claude, 'skills', '.DS_Store'), 'x');
    expect(listExtensions(deps).problems).toEqual([]);
    expect(list().some((i) => i.name === '.DS_Store')).toBe(false);
  });
});
