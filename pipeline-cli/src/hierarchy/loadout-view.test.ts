import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runLoadoutCommand } from '../cli/hierarchy-loadout.js';
import { SECRET, writeLoadoutMachine } from './__test-helpers/loadout-fixture.js';
import { readLoadout } from './loadout-view.js';
import { writeRoster } from './roster.js';
import type { HierarchyDeps } from './types.js';
import { setLoadout, writeDeps } from './write.js';

let root: string;
let machine: ReturnType<typeof writeLoadoutMachine>;
let logs: string[];

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'loadout-view-'));
  machine = writeLoadoutMachine(root);
  logs = [];
  vi.stubEnv('HOME', machine.home);
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  removeFixtureDir(root);
});

const run = () => ({ status: 1, stdout: '', stderr: '' });
const deps = (): HierarchyDeps => ({
  ...writeDeps({ projectRoot: root }, run),
  log: (l: string) => logs.push(l),
});

function read() {
  const view = readLoadout({ projectRoot: root }, run);
  if (!view.ok) throw new Error(view.reason);
  return view;
}

describe('the loadout the app shows (AISDLC-1742)', () => {
  it('holds names only and agrees with `cli-hierarchy loadout` after each switch', async () => {
    machine.sections({});
    setLoadout(deps(), { role: 'executor', kind: 'plugin', name: 'slack', on: false }, 'op');
    setLoadout(deps(), { role: 'planner', kind: 'server', name: 'browser', on: false }, 'op');
    setLoadout(deps(), { role: 'operator-dispatch', kind: 'connectors', on: false }, 'op');

    const view = read();
    expect(JSON.stringify(view)).not.toContain(SECRET);
    expect(JSON.stringify(view)).not.toContain('browser-mcp');
    expect(JSON.stringify(view)).not.toContain('https://');
    expect(view.problems).toEqual([]);

    await runLoadoutCommand([], deps(), undefined);
    const shown = logs.join('\n');
    for (const role of ['planner', 'operator-dispatch', 'executor'] as const) {
      const block = shown.slice(shown.indexOf(`${role}: `));
      for (const row of view.rows.filter((r) => r.kind !== 'connectors')) {
        const cell = row.roles[role];
        // A server of a switched-off plugin is not listed by the command.
        if (cell.blocked) continue;
        expect(block).toContain(`${row.name}=${cell.on ? 'on' : 'off'}`);
      }
      const connectors = view.rows.at(-1)!.roles[role].on;
      expect(/connectors: (on|off)/.exec(block)![1]).toBe(connectors ? 'on' : 'off');
    }

    // Off and on again restores the untouched section.
    setLoadout(deps(), { role: 'executor', kind: 'plugin', name: 'slack', on: true }, 'op');
    const config = path.join(root, '.ai-sdlc', 'dispatch', 'config.json');
    expect(JSON.parse(readFileSync(config, 'utf-8')).sessions.executor).toBeUndefined();
  });

  it('switches off the server of a plugin the role switched on over the default', () => {
    writeFileSync(
      machine.settingsFile,
      JSON.stringify({ enabledPlugins: { 'ai-sdlc@local': true, 'slack@slack': false } }),
    );
    machine.sections({ executor: { plugins: { 'slack@slack': true } } });
    const server = () => read().rows.find((r) => r.name === 'plugin:slack:slack')!.roles.executor;
    expect(server()).toEqual({ on: true });
    setLoadout(
      deps(),
      { role: 'executor', kind: 'server', name: 'plugin:slack:slack', on: false },
      'op',
    );
    expect(server()).toEqual({ on: false });
  });

  it('refuses the safety plugin, and a switch with no name', () => {
    machine.sections({});
    expect(() =>
      setLoadout(deps(), { role: 'executor', kind: 'plugin', name: 'ai-sdlc', on: false }, 'op'),
    ).toThrow(/cannot be switched off/);
    expect(() => setLoadout(deps(), { role: 'executor', kind: 'plugin', on: false }, 'op')).toThrow(
      /needs a name/,
    );
  });

  it('names sessions on the old set, and a setting that would stop a start', () => {
    machine.sections({ executor: { connectors: false }, planner: { plugins: { nope: true } } });
    const board = path.join(root, '.ai-sdlc', 'dispatch');
    const entry = {
      role: 'executor' as const,
      name: 'executor-alpha',
      tmuxSession: 'executor-alpha',
      tmuxWindow: 'executor-alpha',
      paneId: '%1',
      pid: 1,
      model: 'sonnet',
      permissionMode: 'default',
      startedAt: '2026-12-25T00:00:00.000Z',
      status: 'running' as const,
    };
    writeRoster(board, { schemaVersion: 'v1', sessions: [entry] } as never);
    const view = read();
    expect(view.old).toEqual([
      { name: 'executor-alpha', role: 'executor', busy: false, pending: false },
    ]);
    expect(view.problems.join()).toContain("unknown plugin 'nope'");
  });

  it('refuses with the file name when the section cannot be read', () => {
    machine.sections({ nobody: {} });
    expect(readLoadout({ projectRoot: root }, run)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("unknown role 'sessions.nobody'"),
    });
  });
});
