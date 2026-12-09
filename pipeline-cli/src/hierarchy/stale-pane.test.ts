/** AISDLC-1543: a dynamic executor's stale roster pane id is repaired and its teardown failures surface. */

import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { writeVerdict } from '../dispatch/board.js';
import { readDownFailures } from './down-failures.js';
import { hierarchyDown } from './down.js';
import {
  downFinishedExecutors,
  type EphemeralDeps,
  type EphemeralReport,
} from './ephemeral-tick.js';
import { healStaleExecutorPane } from './pane-heal.js';
import { readRosterChecked, writeRoster } from './roster.js';
import { formatStatus, hierarchyStatus } from './status.js';
import type { HierarchyDeps, RosterEntry } from './types.js';
import { spawnedExecutorName } from './validate.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const TASK = 'AISDLC-1505';
const NAME = spawnedExecutorName(TASK);
let tmp: string;
let deps: HierarchyDeps;
let sessions: Map<string, { pane: string; tag?: string }>;
let calls: string[][];

const entry = (): RosterEntry =>
  ({
    role: 'executor',
    name: NAME,
    taskId: TASK,
    tmuxSession: NAME,
    tmuxWindow: NAME,
    paneId: '%1945',
    pid: 1,
    model: 'sonnet',
    permissionMode: 'bypassPermissions',
    startedAt: '2026-12-07T00:00:00.000Z',
    status: 'running',
  }) as RosterEntry;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'stale-pane-'));
  calls = [];
  sessions = new Map([[NAME, { pane: '%1946', tag: path.join(tmp, 'dispatch') }]]);
  const board = path.join(tmp, 'dispatch');
  mkdirSync(board, { recursive: true });
  deps = {
    run: (_file, args) => {
      calls.push([...args]);
      const target = args.includes('-t') ? (args[args.indexOf('-t') + 1] as string) : '';
      const name = target.replace(/^=/, '').replace(/:.*$/, '');
      const s = sessions.get(name);
      const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
      const no = { status: 1, stdout: '', stderr: 'no' };
      if (args[0] === 'has-session') return s ? ok() : no;
      if (!s) return no;
      if (args[0] === 'list-windows') return ok(`${name}\n`);
      if (args[0] === 'display-message')
        return ok(args.at(-1) === '#{pane_id}' ? s.pane : `${s.pane} 7`);
      if (args[0] === 'show-environment') {
        return s.tag ? ok(`AI_SDLC_BOARD_DIR=${s.tag}\n`) : no;
      }
      if (args[0] === 'show-options') return ok('1\n');
      if (args[0] === 'kill-pane' || args[0] === 'kill-session') sessions.delete(name);
      return ok();
    },
    boardDir: board,
    cwd: tmp,
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    now: () => new Date('2026-12-09T12:00:00.000Z'),
    sleep: async () => {},
    log: () => {},
    attach: () => 0,
    claudeBin: 'claude',
    pollAttempts: 1,
    pollIntervalMs: 1,
  };
  writeRoster(board, { schemaVersion: 'v1', sessions: [entry()] });
});
afterEach(() => removeFixtureDir(tmp));

describe('stale roster pane of a dynamic executor (AISDLC-1543)', () => {
  it('records the live pane when the session carries this board tag (AC1)', () => {
    expect(healStaleExecutorPane(deps, entry())).toBe(true);
    expect(readRosterChecked(deps.boardDir).roster.sessions[0]?.paneId).toBe('%1946');
  });

  it('status repairs the pane id on its own (AC1)', () => {
    hierarchyStatus(deps);
    expect(readRosterChecked(deps.boardDir).roster.sessions[0]?.paneId).toBe('%1946');
  });

  it.each([
    ['untagged', undefined],
    ['foreign', '/elsewhere/dispatch'],
  ])('leaves a %s session alone (AC2)', async (_n, tag) => {
    sessions.set(NAME, { pane: '%1946', ...(tag ? { tag } : {}) });
    expect(healStaleExecutorPane(deps, entry())).toBe(false);
    const r = await hierarchyDown({ role: NAME }, deps);
    expect(r.stopped).toEqual([]);
    expect(r.refused[0]?.reason).toMatch(/does not belong to window/);
    expect(calls.some((c) => c[0] === 'send-keys' || c[0] === 'kill-pane')).toBe(false);
  });

  it('downs a stale-pane executor of this board (AC2)', async () => {
    const r = await hierarchyDown({ role: NAME }, deps);
    expect(r.stopped.map((s) => s.name)).toEqual([NAME]);
    expect(readRosterChecked(deps.boardDir).roster.sessions).toEqual([]);
  });

  it('never heals a static executor or a name that differs from its task', () => {
    expect(healStaleExecutorPane(deps, { ...entry(), taskId: undefined })).toBe(false);
    expect(healStaleExecutorPane(deps, { ...entry(), taskId: 'AISDLC-9' })).toBe(false);
  });
});

describe('failed teardown surfaces (AISDLC-1543 AC3)', () => {
  it('shows the error in status and notifies once on the second consecutive failure', async () => {
    writeVerdict(deps.boardDir, {
      schemaVersion: 'v1',
      taskId: TASK,
      outcome: 'success',
      completedAt: '2026-12-08T00:00:00.000Z',
      workerId: NAME,
    });
    const eph: EphemeralDeps = {
      down: async () => ({ ok: false, reason: 'refused: stale' }),
      spawn: async () => {},
      cap: () => 1,
    };
    const tick = async (): Promise<EphemeralReport> => {
      const out: EphemeralReport = { downed: [], spawned: [], spawnErrors: [] };
      await downFinishedExecutors(deps.boardDir, eph, out);
      return out;
    };
    expect((await tick()).downFailures).toBeUndefined();
    const second = await tick();
    expect(second.downFailures).toMatchObject([{ name: NAME, count: 2, notice: true }]);
    expect((await tick()).downFailures).toMatchObject([{ count: 3, notice: false }]);
    expect(readDownFailures(deps.boardDir)[NAME]).toMatchObject({ reason: 'refused: stale' });
    const text = formatStatus(hierarchyStatus(deps), Date.now()).join('\n');
    expect(text).toContain('down failing x3: refused: stale');

    // a success clears the streak
    await downFinishedExecutors(
      deps.boardDir,
      { ...eph, down: async () => ({ ok: true }) },
      {
        downed: [],
        spawned: [],
        spawnErrors: [],
      },
    );
    expect(readDownFailures(deps.boardDir)).toEqual({});
  });
});
