/** AISDLC-1549: an executor pane showing a permission dialog is reported, not counted idle. */

import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { readComponentLiveness } from './handoff-readers.js';
import { PERMISSION_BLOCKED_FILE, readPermissionBlocked } from './permission-blocked.js';
import { writeRoster } from './roster.js';
import { formatStatus, hierarchyStatus } from './status.js';
import { paneShowsPermissionDialog, paneShowsPrompt } from './tmux.js';
import type { HierarchyDeps, RosterEntry } from './types.js';
import { spawnedExecutorName } from './validate.js';

const NAME = spawnedExecutorName('AISDLC-1549');

const DIALOG = [
  ' Bash command',
  '   cd /tmp/q && rm -rf *',
  ' Dangerous rm operation not ruled out',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. No',
  ' Esc to cancel',
].join('\n');
const IDLE = ['some output', '╭──────╮', '│ ❯     │', '╰──────╯'].join('\n');

describe('paneShowsPermissionDialog', () => {
  it('tells a dialog from an idle input line', () => {
    expect(paneShowsPermissionDialog(DIALOG)).toBe(true);
    expect(paneShowsPermissionDialog(IDLE)).toBe(false);
    expect(paneShowsPermissionDialog('❯ 1. Yes')).toBe(false);
    expect(paneShowsPrompt(DIALOG)).toBe(false);
    expect(paneShowsPrompt(IDLE)).toBe(true);
  });
});

let tmp: string;
let board: string;
let screen: string;
let deps: HierarchyDeps;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'perm-prompt-'));
  board = path.join(tmp, 'dispatch');
  mkdirSync(board, { recursive: true });
  screen = DIALOG;
  const reg = path.join(tmp, 'sessions');
  mkdirSync(reg, { recursive: true });
  deps = {
    run: (_f, args) => {
      const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
      if (args[0] === 'capture-pane') return ok(screen);
      if (args[0] === 'list-windows') return ok(`${NAME}\n`);
      if (args[0] === 'has-session') return ok();
      return ok('1\n');
    },
    boardDir: board,
    cwd: tmp,
    registryDir: reg,
    settingsFiles: [],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    sleep: async () => {},
    log: () => {},
    attach: () => 0,
    claudeBin: 'claude',
    pollAttempts: 1,
    pollIntervalMs: 1,
  };
  writeRoster(board, {
    schemaVersion: 'v1',
    sessions: [
      {
        role: 'executor',
        name: NAME,
        taskId: 'AISDLC-1549',
        tmuxSession: NAME,
        tmuxWindow: NAME,
        paneId: '%1',
        pid: 1,
        model: 'sonnet',
        permissionMode: 'bypassPermissions',
        startedAt: '2026-12-10T00:00:00.000Z',
        status: 'running',
      } as RosterEntry,
    ],
  });
});
afterEach(() => removeFixtureDir(tmp));

describe('status backstop', () => {
  it('prints blocked on permission prompt and records the marker the watchdog reads', () => {
    const result = hierarchyStatus(deps);
    expect(result.rows[0]?.permissionPrompt).toBe(true);
    expect(result.rows[0]?.state).not.toBe('idle');
    expect(formatStatus(result, Date.now()).join('\n')).toContain('blocked on permission prompt');
    expect(readPermissionBlocked(board)).toEqual({ [NAME]: '2026-12-10T12:00:00.000Z' });
    const items = readComponentLiveness({
      boardDir: board,
      now: new Date('2026-12-10T12:05:00.000Z'),
      config: {} as never,
      resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
      isAlive: () => true,
      env: {},
    });
    expect(items.map((i) => i.id)).toContain(`permission-prompt:${NAME}`);
  });

  it('clears the marker once the dialog is gone', () => {
    hierarchyStatus(deps);
    screen = IDLE;
    const result = hierarchyStatus(deps);
    expect(result.rows[0]?.permissionPrompt).toBeUndefined();
    expect(existsSync(path.join(board, PERMISSION_BLOCKED_FILE))).toBe(false);
    expect(readFileSync(path.join(board, 'hierarchy.json'), 'utf8')).toContain(NAME);
  });

  it('does not flag a non-executor role whose pane looks like a dialog', () => {
    writeRoster(board, {
      schemaVersion: 'v1',
      sessions: [
        {
          role: 'operator-dispatch',
          name: 'ai-sdlc-dispatch',
          tmuxSession: 'ai-sdlc-dispatch',
          tmuxWindow: 'ai-sdlc-dispatch',
          paneId: '%2',
          pid: 2,
          model: 'sonnet',
          permissionMode: 'bypassPermissions',
          startedAt: '2026-12-10T00:00:00.000Z',
          status: 'running',
        } as RosterEntry,
      ],
    });
    const result = hierarchyStatus(deps);
    expect(result.rows.every((r) => r.permissionPrompt === undefined)).toBe(true);
    expect(readPermissionBlocked(board)).toEqual({});
  });

  it('does not flag a dead pane', () => {
    const dead: HierarchyDeps = {
      ...deps,
      run: (f, args) => {
        if (args[0] === 'list-windows' || args[0] === 'has-session') {
          return { status: 1, stdout: '', stderr: 'gone' };
        }
        return deps.run(f, args);
      },
    };
    const result = hierarchyStatus(dead);
    expect(result.rows[0]?.permissionPrompt).toBeUndefined();
    expect(readPermissionBlocked(board)).toEqual({});
  });
});
