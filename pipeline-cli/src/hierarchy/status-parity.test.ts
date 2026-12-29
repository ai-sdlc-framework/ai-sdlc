/** AISDLC-1838.1: `status` gives the same answer with and without the parallel reads. */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { listHeldPrs } from './held-prs.js';
import { writeRoster } from './roster.js';
import { prefetchStatusReads } from './status-prefetch.js';
import { formatStatus, hierarchyStatus, readStatusRows } from './status.js';
import type { CommandResult, CommandRunner, HierarchyDeps, RosterEntry } from './types.js';

const NOW = new Date('2026-12-26T12:00:00.000Z');

let tmp: string;
let board: string;

function entry(name: string, extra: Partial<RosterEntry> = {}): RosterEntry {
  return {
    role: 'executor',
    project: 'ai-sdlc',
    name,
    tmuxSession: name,
    tmuxWindow: name,
    paneId: '%1',
    pid: 0,
    model: 'sonnet',
    permissionMode: 'default',
    startedAt: '2026-12-26T10:00:00.000Z',
    status: 'running',
    ...extra,
  };
}

const roster = [
  entry('planner', { role: 'planner', pid: 11 }),
  entry('executor-alpha', { pid: 12 }),
  entry('executor-beta', { pid: 13 }),
  entry('ai-sdlc-executor-aisdlc-1', { taskId: 'AISDLC-1' }),
  entry('executor-gamma'),
];

const ok = (stdout = ''): CommandResult => ({ status: 0, stdout, stderr: '' });
const PROMPT = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel\n';

/** tmux, gh and ps as one deterministic fake. */
const fake: CommandRunner = (file, args) => {
  if (file === 'gh') {
    return ok(
      JSON.stringify([
        { number: 5, state: 'open', updated_at: '2026-12-26T09:00:00.000Z', pull_request: {} },
      ]),
    );
  }
  if (file === 'ps') return ok('  4242 1 /nvm/versions/node/v20.1.0/bin/node\n');
  if (file !== 'tmux') return ok();
  const target = args[args.indexOf('-t') + 1]!.replace(/^=/, '').split(':')[0]!;
  if (target === 'executor-gamma') return { status: 1, stdout: '', stderr: 'no session' };
  if (args[0] === 'list-windows') return ok(`${target}\n`);
  if (args[0] === 'capture-pane') return ok(target === 'executor-beta' ? PROMPT : '> \n');
  if (args[0] === 'show-environment') return ok(`AI_SDLC_BOARD_DIR=${path.resolve(board)}\n`);
  const format = args.at(-1);
  if (format === '#{session_attached}') return ok(target === 'planner' ? '1\n' : '0\n');
  if (format === '#{pane_start_command}') return ok(`claude --name ${target}\n`);
  if (format === '#{pane_id} #{pane_pid}') return ok('%1 4242\n');
  return ok();
};

function deps(run: CommandRunner): HierarchyDeps {
  return {
    run,
    boardDir: board,
    cwd: tmp,
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    now: () => NOW,
    sleep: async () => {},
    log: () => {},
    attach: () => 0,
    claudeBin: 'claude',
    pollAttempts: 1,
    pollIntervalMs: 1,
    buildId: () => 'build-1',
  };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'status-parity-'));
  board = path.join(tmp, '.ai-sdlc', 'dispatch');
  mkdirSync(path.join(tmp, 'sessions'), { recursive: true });
  writeRoster(board, { schemaVersion: 'v1', sessions: roster });
  for (const [pid, name, status] of [
    [11, 'planner', 'idle'],
    [12, 'executor-alpha', 'busy'],
    [13, 'executor-beta', 'idle'],
  ] as const) {
    writeFileSync(
      path.join(tmp, 'sessions', `${pid}.json`),
      JSON.stringify({ pid, name, status, startedAt: 1 }),
    );
  }
});

afterEach(() => {
  removeFixtureDir(tmp);
});

describe('status with and without the parallel reads (AISDLC-1838.1)', () => {
  it('gives the same value for every field', async () => {
    const direct: string[] = [];
    const counting: CommandRunner = (file, args, options) => {
      direct.push(file === 'tmux' ? `tmux ${args.join(' ')}` : file);
      return fake(file, args, options);
    };
    // The first run does the repair writes, so both compared runs start from the same files.
    hierarchyStatus(deps(fake));

    const sequential = hierarchyStatus(deps(fake));
    const prefetched = await prefetchStatusReads(deps(counting), async (...call) => fake(...call));
    const parallel = hierarchyStatus(prefetched);

    expect(parallel).toEqual(sequential);
    expect(formatStatus(parallel, NOW.getTime())).toEqual(formatStatus(sequential, NOW.getTime()));
    expect(await listHeldPrs(async (...call) => fake(...call), tmp, board)).toEqual(
      await listHeldPrs(fake, tmp, board),
    );
    // The parallel run really answered from the prefetched reads.
    expect(direct.filter((c) => c.startsWith('tmux'))).toEqual([]);
    // And the fixture is not trivially equal: the tmux-derived fields are populated.
    expect(sequential.rows.map((r) => r.state)).toEqual([
      'idle',
      'busy',
      'busy',
      'starting',
      'gone',
    ]);
    expect(sequential.rows[0]!.attached).toBe(true);
    expect(sequential.rows[2]!.permissionPrompt).toBe(true);
    expect(sequential.rows[3]!.nodeVersion).toBeDefined();
    expect(sequential.rows[1]!.launchEnv).toBeDefined();
  });
});

describe('a timed-out tmux read (AISDLC-1838.1)', () => {
  const stalled: CommandRunner = (file, args, options) =>
    file === 'tmux' && args[0] === 'list-windows' && args.includes('=executor-alpha')
      ? { status: 124, stdout: '', stderr: '', timedOut: true }
      : fake(file, args, options);

  it('does not report the live session as gone, with or without the parallel reads', async () => {
    const prefetched = await prefetchStatusReads(deps(fake), async (...call) => stalled(...call));
    for (const rows of [readStatusRows(deps(stalled)), readStatusRows(prefetched)]) {
      expect(rows[1]).toMatchObject({ state: 'unknown', tmuxTimedOut: true });
      expect(rows[0]!.tmuxTimedOut).toBeUndefined();
      expect(rows[4]!.state).toBe('gone');
    }
  });
});
