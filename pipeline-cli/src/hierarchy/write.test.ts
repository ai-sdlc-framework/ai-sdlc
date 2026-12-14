/** RFC-0066 phase 5 (AISDLC-1565): the hierarchy write seam, the functions the CLI and the service share. */

import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { HOLD_FILENAME, HOLD_LOG_FILENAME, readHold } from './hold.js';
import * as seam from './seam.js';
import { MAX_HOLD_REASON, down, hold, resume, restart, up, writeDeps } from './write.js';
import type { CommandRunner } from './types.js';

let tmp: string;
let board: string;
const NOW = new Date('2026-12-13T10:00:00.000Z');
const now = () => NOW;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'hierarchy-write-'));
  board = path.join(tmp, '.ai-sdlc', 'dispatch');
  mkdirSync(board, { recursive: true });
});
afterEach(() => removeFixtureDir(tmp));

describe('the ./hierarchy entry point', () => {
  it('exports the five write calls beside the reads', () => {
    for (const name of [
      'up',
      'down',
      'restart',
      'hold',
      'resume',
      'readRoster',
      'readBoardCounts',
    ]) {
      expect(typeof (seam as Record<string, unknown>)[name], name).toBe('function');
    }
  });
});

describe('hold and resume', () => {
  it('hold writes the flag and the log with the reason, the clock and who held', () => {
    const r = hold(
      { boardDir: board, now },
      { reason: '  waiting for the release  ', by: 'operator:dom' },
    );
    expect(r).toEqual({
      ok: true,
      held: { reason: 'waiting for the release', by: 'operator:dom' },
    });
    expect(readHold(board)).toEqual({
      reason: 'waiting for the release',
      since: NOW.toISOString(),
      by: 'operator:dom',
    });
    const log = readFileSync(path.join(board, HOLD_LOG_FILENAME), 'utf-8').trim().split('\n');
    expect(JSON.parse(log[0]!)).toMatchObject({ event: 'hold', by: 'operator:dom' });
  });

  it('hold refuses an empty, a literal true or an over-long reason and writes nothing', () => {
    for (const reason of ['', '   ', 'true', 'x'.repeat(MAX_HOLD_REASON + 1)]) {
      const r = hold({ boardDir: board, now }, { reason, by: 'operator:dom' });
      expect(r.ok).toBe(false);
    }
    expect(existsSync(path.join(board, HOLD_FILENAME))).toBe(false);
  });

  it('resume lifts the hold and logs it; with no hold it reports resumed false', () => {
    expect(resume({ boardDir: board, now }, { by: 'operator:dom' })).toEqual({
      ok: true,
      resumed: false,
    });
    hold({ boardDir: board, now }, { reason: 'r', by: 'operator:dom' });
    expect(resume({ boardDir: board, now }, { by: 'operator:dom' })).toEqual({
      ok: true,
      resumed: true,
    });
    expect(readHold(board)).toBeNull();
    const events = readFileSync(path.join(board, HOLD_LOG_FILENAME), 'utf-8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { event: string });
    expect(events.map((e) => e.event)).toEqual(['hold', 'resume']);
  });

  it('uses the real clock when none is given', () => {
    const r = hold({ boardDir: board }, { reason: 'r', by: 'b' });
    expect(r.ok).toBe(true);
    expect(Date.parse(readHold(board)!.since)).toBeGreaterThan(0);
    expect(resume({ boardDir: board }, { by: 'b' }).resumed).toBe(true);
  });
});

describe('writeDeps', () => {
  it('keeps the read paths but runs the real runner and real polling', async () => {
    const run: CommandRunner = () => ({ status: 0, stdout: '', stderr: '' });
    const deps = writeDeps({ projectRoot: tmp }, run);
    expect(deps.boardDir).toBe(board);
    expect(deps.cwd).toBe(tmp);
    expect(deps.run).toBe(run);
    expect(deps.pollAttempts).toBe(20);
    expect(deps.pollIntervalMs).toBe(500);
    await deps.sleep(1);
    expect(typeof writeDeps({ projectRoot: tmp }).run).toBe('function');
  });
});

describe('down, restart and up', () => {
  const quiet = () => {
    const calls: string[] = [];
    const run: CommandRunner = (file, args) => {
      calls.push([file, ...args].join(' '));
      return { status: 1, stdout: '', stderr: 'no tmux' };
    };
    const deps = { ...writeDeps({ projectRoot: tmp }, run), log: () => undefined, now };
    return { deps, calls };
  };

  it('down with an empty roster stops nothing', async () => {
    const { deps } = quiet();
    expect(await down(deps)).toEqual({ stopped: [], refused: [] });
  });

  it('down names a session that is not in the roster', async () => {
    const { deps } = quiet();
    await expect(down(deps, { role: 'executor-nobody' })).rejects.toThrow(/no session named/);
  });

  it('restart needs a session or all, and an unknown session is an error', async () => {
    const { deps } = quiet();
    await expect(restart(deps, {})).rejects.toThrow(/session name or all/);
    await expect(restart(deps, { session: 'executor-nobody' })).rejects.toThrow();
  });

  it('restart all with an empty roster restarts nothing', async () => {
    const { deps } = quiet();
    const res = await restart(deps, {
      all: true,
      waitSec: 1,
      callerName: 'x',
      includePlanner: false,
    });
    expect(res).toMatchObject({ restarted: [], deferred: [], failed: [] });
  });

  it('up refuses to start when tmux is unavailable, before any session exists', async () => {
    const { deps } = quiet();
    await expect(
      up(deps, { executors: 0, noPlanner: true, verifyModule: false, vscodeTasks: false }),
    ).rejects.toThrow();
  });
});
