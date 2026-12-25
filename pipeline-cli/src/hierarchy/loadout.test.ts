import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runLoadoutCommand } from '../cli/hierarchy-loadout.js';
import { SECRET, writeLoadoutMachine } from './__test-helpers/loadout-fixture.js';
import {
  buildCatalogue,
  loadoutArgs,
  mcpConfigFile,
  readSessionsSection,
  resolveLoadout,
  type LoadoutDeps,
} from './loadout.js';
import type { HierarchyDeps } from './types.js';

let root: string;
let boardDir: string;
let machine: ReturnType<typeof writeLoadoutMachine>;
let logs: string[];
let errors: string[];
let deps: HierarchyDeps;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'loadout-'));
  boardDir = path.join(root, '.ai-sdlc', 'dispatch');
  machine = writeLoadoutMachine(root);
  logs = [];
  errors = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    errors.push(String(chunk));
    return true;
  });
  deps = {
    boardDir,
    cwd: root,
    env: { HOME: machine.home, USER: 'op' },
    settingsFiles: [machine.settingsFile],
    now: () => new Date('2026-12-25T00:00:00.000Z'),
    log: (l: string) => logs.push(l),
  } as unknown as HierarchyDeps;
});

afterEach(() => {
  vi.restoreAllMocks();
  removeFixtureDir(root);
});

/** The `--settings` value among the flags, parsed. */
function settingsOf(args: string[]): Record<string, unknown> | undefined {
  const flag = args.find((a) => a.startsWith('--settings='));
  return flag ? JSON.parse(flag.slice("--settings='".length, -1)) : undefined;
}

const argsFor = (d: LoadoutDeps = deps): string[] =>
  loadoutArgs(d, 'p-executor', resolveLoadout(d, 'executor'));

const run = (...args: string[]): Promise<number> => runLoadoutCommand(args, deps, undefined);

const generated = (): { mcpServers: Record<string, Record<string, unknown>> } =>
  JSON.parse(readFileSync(mcpConfigFile(deps, 'p-executor'), 'utf-8'));

describe('loadout launch flags (AISDLC-1740)', () => {
  it('adds nothing without a section, or for another role', () => {
    expect(argsFor()).toEqual([]);
    machine.sections({ planner: { connectors: false }, executor: {} });
    expect(argsFor()).toEqual([]);
  });

  it('generates a private config with the named servers and always the ai-sdlc one', () => {
    machine.sections({ executor: { mcpServers: ['backlog', 'tracker', 'slack'] } });
    const args = argsFor();
    const file = mcpConfigFile(deps, 'p-executor');
    expect(args.slice(0, 2)).toEqual(['--strict-mcp-config', `--mcp-config='${file}'`]);
    expect(file.startsWith(machine.home)).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const { mcpServers } = generated();
    expect(Object.keys(mcpServers).sort()).toEqual([
      'backlog',
      'plugin_ai-sdlc_ai-sdlc',
      'plugin_slack_slack',
      'tracker',
    ]);
    const own = mcpServers['plugin_ai-sdlc_ai-sdlc'] as { args: string[]; env: object };
    expect(own.args[0]).toBe(
      path.join(machine.home, '.claude', 'plugins', 'cache', 'ai-sdlc', 'launch.sh'),
    );
    expect(own.env).toHaveProperty('CLAUDE_PLUGIN_DATA');
    expect(args.join(' ')).not.toContain(SECRET);
    // A second launch replaces the file and keeps the mode.
    argsFor();
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('passes no --settings key but enabledPlugins and disableClaudeAiConnectors', () => {
    machine.sections({ executor: { plugins: { slack: false }, connectors: false } });
    expect(settingsOf(argsFor())).toEqual({
      enabledPlugins: { 'slack@slack': false, 'ai-sdlc@local': true },
      disableClaudeAiConnectors: true,
    });
    for (const executor of [
      { connectors: true },
      { plugins: { 'slack@slack': true } },
      { mcpServers: [] },
    ]) {
      machine.sections({ executor });
      for (const key of Object.keys(settingsOf(argsFor()) ?? {})) {
        expect(['enabledPlugins', 'disableClaudeAiConnectors']).toContain(key);
      }
    }
  });

  it('keeps the ai-sdlc plugin and server with every configuration', () => {
    writeFileSync(machine.settingsFile, JSON.stringify({ enabledPlugins: {} }));
    machine.sections({ executor: { mcpServers: [] } });
    expect(settingsOf(argsFor())).toEqual({ enabledPlugins: { 'ai-sdlc@local': true } });
    expect(Object.keys(generated().mcpServers)).toEqual(['plugin_ai-sdlc_ai-sdlc']);
  });

  it.each([
    [{ executor: { mcpServers: ['nope'] } }, /unknown MCP server 'nope'/],
    [{ executor: { plugins: { nope: false } } }, /unknown plugin 'nope'/],
    [{ executor: { plugins: { 'ai-sdlc': false } } }, /'ai-sdlc' plugin cannot be switched off/],
    [{ executor: { mcpServers: ['slack'], plugins: { slack: false } } }, /unknown MCP server/],
    [{ executor: { mcpServers: [], connectors: true } }, /connectors: true/],
    [{ executor: { mcpServers: 'backlog' } }, /sessions\.executor\.mcpServers/],
    [{ executor: { plugins: { slack: 'off' } } }, /sessions\.executor\.plugins/],
    [{ executor: { connectors: 'off' } }, /sessions\.executor\.connectors/],
    [{ executor: { model: 'x' } }, /unknown setting 'sessions\.executor\.model'/],
    [{ executor: [] }, /'sessions\.executor' must be an object/],
    [{ reviewer: {} }, /unknown role 'sessions\.reviewer'/],
    [[], /'sessions' must be an object/],
  ])('stops on %j and names it', (sessions, message) => {
    machine.sections(sessions);
    expect(argsFor).toThrow(message);
  });

  it('refuses a config that does not parse, without quoting any file', () => {
    mkdirSync(boardDir, { recursive: true });
    writeFileSync(path.join(boardDir, 'config.json'), '{ nope');
    expect(() => readSessionsSection(boardDir)).toThrow(/cannot parse .*config\.json/);
    machine.sections({ executor: { mcpServers: [] } });
    writeFileSync(path.join(machine.home, '.claude.json'), `{"k":"${SECRET}" oops`);
    expect(argsFor).toThrow(/cannot parse .*\.claude\.json/);
    try {
      argsFor();
    } catch (err) {
      expect(String((err as Error).stack)).not.toContain(SECRET);
    }
  });

  it('refuses when the ai-sdlc plugin is missing', () => {
    writeFileSync(
      path.join(machine.home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({ plugins: {} }),
    );
    machine.sections({ executor: { connectors: false } });
    expect(argsFor).toThrow(/'ai-sdlc' plugin is not installed/);
  });

  it('marks disabled servers off in the catalogue', () => {
    const off = buildCatalogue(deps).servers.filter((s) => !s.defaultOn);
    expect(off.map((s) => s.name)).toEqual(['old']);
  });
});

describe('cli-hierarchy loadout (AISDLC-1740)', () => {
  const config = (): Record<string, unknown> =>
    JSON.parse(readFileSync(path.join(boardDir, 'config.json'), 'utf-8'));

  it.each([
    ['--mcp', 'browser'],
    ['--plugin', 'slack'],
    ['--connectors', ''],
  ])('switches %s %s off and on again, back to the untouched launch', async (flag, name) => {
    machine.sections(undefined);
    const value = (on: string): string => (name ? `${name}=${on}` : on);
    expect(await run('set', 'executor', flag, value('off'))).toBe(0);
    expect(argsFor().length).toBeGreaterThan(0);
    expect(await run('set', 'executor', flag, value('on'))).toBe(0);
    expect(argsFor()).toEqual([]);
    expect(config()).toEqual({ executors: { max: 2 } });
  });

  it('lists the other servers when one is switched off and records who did it', async () => {
    expect(await run('set', 'dispatch', '--mcp', 'browser=off', '--mcp', 'slack=off')).toBe(0);
    expect(readSessionsSection(boardDir)['operator-dispatch']).toEqual({
      mcpServers: ['backlog', 'tracker'],
    });
    expect(logs.join('\n')).toContain('connectors do not load');
    const record = JSON.parse(readFileSync(path.join(boardDir, 'loadout-changes.jsonl'), 'utf-8'));
    expect(record).toMatchObject({
      at: '2026-12-25T00:00:00.000Z',
      by: 'operator:op',
      role: 'operator-dispatch',
    });
  });

  it("drops and restores a plugin's server with the plugin in an explicit list", async () => {
    await run('set', 'executor', '--mcp', 'browser=off');
    await run('set', 'executor', '--plugin', 'slack=off');
    expect(readSessionsSection(boardDir).executor?.mcpServers).toEqual(['backlog', 'tracker']);
    await run('set', 'executor', '--plugin', 'slack=on');
    expect(readSessionsSection(boardDir).executor?.mcpServers).toContain('plugin:slack:slack');
  });

  it('writes nothing for a change the launch would refuse', async () => {
    for (const bad of [
      ['--mcp', 'nope=off'],
      ['--plugin', 'ai-sdlc=off'],
      ['--mcp', 'plugin:ai-sdlc:ai-sdlc=off'],
      ['--plugin', 'nope=on'],
    ]) {
      await expect(run('set', 'executor', ...bad)).rejects.toThrow(/nope|ai-sdlc/);
    }
    await run('set', 'executor', '--mcp', 'browser=off');
    await expect(run('set', 'executor', '--connectors', 'on')).rejects.toThrow(/strict/);
    expect(readSessionsSection(boardDir).executor).not.toHaveProperty('connectors');
  });

  it('refuses set from an executor session and reports bad arguments', async () => {
    const who = { name: 'p-executor-alpha', role: 'executor' };
    expect(await runLoadoutCommand(['set', 'planner', '--connectors', 'off'], deps, who)).toBe(1);
    deps.env.AI_SDLC_HIERARCHY_ROLE = 'executor';
    expect(await run('set', 'planner', '--connectors', 'off')).toBe(1);
    delete deps.env.AI_SDLC_HIERARCHY_ROLE;
    for (const bad of [
      [],
      ['nobody', '--apply'],
      ['planner'],
      ['planner', '--mcp'],
      ['planner', '--mcp', 'x'],
      ['planner', '--mcp', 'x=maybe'],
      ['planner', '--wait', 'x', '--apply'],
      ['planner', '--bogus'],
    ]) {
      expect(await run('set', ...bad)).toBe(2);
    }
    expect(readSessionsSection(boardDir)).toEqual({});
  });

  it('shows each role without any definition, and names what would stop a start', async () => {
    machine.sections({ executor: { plugins: { slack: false } }, planner: { mcpServers: ['x'] } });
    expect(await run()).toBe(1);
    const out = logs.join('\n');
    expect(out).toContain('executor: plugins=[slack=off]');
    expect(out).toContain('slack@slack=off');
    expect(out).toContain('backlog=on');
    expect(errors.join('')).toContain("unknown MCP server 'x'");
    expect(out + errors.join('')).not.toContain(SECRET);
  });
});
