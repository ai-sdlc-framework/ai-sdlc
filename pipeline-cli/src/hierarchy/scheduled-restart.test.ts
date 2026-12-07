import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { parsePrLifecycleConfig } from './pr-lifecycle-config.js';
import {
  describeSchedule,
  formatScheduledRestartStatus,
  installScheduledRestart,
  readLastScheduledRun,
  recordScheduledRun,
  removeScheduledRestart,
  renderRestartPlist,
  restartJobArgs,
  restartJobLabel,
  showScheduledRestart,
} from './scheduled-restart.js';
import type { HierarchyDeps } from './types.js';

let tmp: string;
let logs: string[];
let calls: string[][];
let deps: HierarchyDeps;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'sched-restart-'));
  logs = [];
  calls = [];
  deps = {
    run: (cmd: string, args: readonly string[]) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: '', stderr: '' };
    },
    boardDir: path.join(tmp, 'repo', '.ai-sdlc', 'dispatch'),
    cwd: path.join(tmp, 'repo'),
    env: { HOME: tmp, PATH: '/usr/bin' },
    now: () => new Date('2026-12-07T03:00:00.000Z'),
    log: (l: string) => logs.push(l),
    binPath: '/opt/cli-hierarchy.mjs',
  } as unknown as HierarchyDeps;
  mkdirSync(deps.boardDir, { recursive: true });
});

const plistFile = (): string =>
  path.join(tmp, 'Library', 'LaunchAgents', `${restartJobLabel(deps)}.plist`);

describe('scheduled restart job', () => {
  it('reads no schedule by default and parses hour or everyHours', () => {
    expect(parsePrLifecycleConfig(null).hierarchy.scheduledRestart).toBeUndefined();
    const read = (y: string) =>
      parsePrLifecycleConfig(`spec:\n  hierarchy:\n    scheduledRestart:\n${y}`).hierarchy
        .scheduledRestart;
    expect(read('      hour: 4\n')).toEqual({ hour: 4, minute: 0 });
    expect(read('      hour: 4\n      minute: 30\n')).toEqual({ hour: 4, minute: 30 });
    expect(read('      everyHours: 12\n')).toEqual({ everyHours: 12 });
    expect(read('      hour: 25\n')).toBeUndefined();
    expect(read('      minute: 3\n')).toBeUndefined();
  });

  it('install with no schedule does nothing and says so', () => {
    expect(installScheduledRestart(deps, undefined, 'darwin')).toBe(0);
    expect(logs.join('\n')).toMatch(/no schedule set.*nothing installed/);
    expect(existsSync(plistFile())).toBe(false);
    expect(calls).toEqual([]);
  });

  it('install writes a plist with absolute board dir, repo cwd, restart --all and no down; idempotent', () => {
    expect(installScheduledRestart(deps, { hour: 4, minute: 0 }, 'darwin')).toBe(0);
    expect(installScheduledRestart(deps, { hour: 4, minute: 0 }, 'darwin')).toBe(0);
    const plist = readFileSync(plistFile(), 'utf-8');
    expect(plist).toContain('<string>restart</string>');
    expect(plist).toContain('<string>--all</string>');
    expect(plist).toContain('<string>--include-planner</string>');
    expect(plist).toContain(`<string>${deps.boardDir}</string>`);
    expect(plist).toContain(`<key>WorkingDirectory</key><string>${deps.cwd}</string>`);
    expect(plist).toContain('<key>Hour</key><integer>4</integer>');
    expect(plist).not.toContain('<string>down</string>');
    expect(restartJobArgs(deps)).not.toContain('down');
    expect(calls.filter((c) => c[1] === 'bootstrap')).toHaveLength(2);
    expect(readdirSync(path.dirname(plistFile()))).toHaveLength(1);
  });

  it('renders StartInterval for everyHours', () => {
    const p = renderRestartPlist(['a'], '/r', '/l', '/usr/bin', 'x', { everyHours: 6 });
    expect(p).toContain('<key>StartInterval</key><integer>21600</integer>');
  });

  it('reports a failed bootstrap', () => {
    deps.run = () => ({ status: 5, stdout: '', stderr: 'boom' });
    expect(installScheduledRestart(deps, { hour: 1 }, 'darwin')).toBe(1);
    expect(logs.join('\n')).toContain('NOT loaded');
  });

  it('remove is idempotent', () => {
    installScheduledRestart(deps, { hour: 4 }, 'darwin');
    expect(removeScheduledRestart(deps, 'darwin')).toBe(0);
    expect(removeScheduledRestart(deps, 'darwin')).toBe(0);
    expect(existsSync(plistFile())).toBe(false);
  });

  it('prints the command line without launchd and exits 0', () => {
    expect(installScheduledRestart(deps, { hour: 4 }, 'linux')).toBe(0);
    expect(logs.join('\n')).toContain('restart --all --include-planner');
    expect(removeScheduledRestart(deps, 'linux')).toBe(0);
    expect(calls).toEqual([]);
  });

  it('show names the schedule, the job and the last run', () => {
    const lines = showScheduledRestart(deps, { hour: 4, minute: 5 });
    expect(lines[0]).toBe('schedule: daily at 04:05');
    expect(lines[1]).toBe('job: not installed');
    installScheduledRestart(deps, { hour: 4 }, 'darwin');
    expect(showScheduledRestart(deps, undefined)[0]).toContain('none set');
    expect(showScheduledRestart(deps, { hour: 4 })[1]).toContain('installed (');
    expect(describeSchedule({ everyHours: 3 })).toBe('every 3 hour(s)');
  });
});

describe('scheduled run record', () => {
  const ok = {
    restarted: [{ name: 'executor-a' }],
    deferred: ['executor-b'],
    failed: [],
    skipped: ['planner: busy'],
  };

  it('appends one line per run and sends nothing on success', () => {
    const notify = vi.fn();
    recordScheduledRun(deps, { result: ok as never, exitCode: 0 }, notify);
    recordScheduledRun(deps, { result: ok as never, exitCode: 0 }, notify);
    const lines = readFileSync(path.join(deps.boardDir, 'scheduled-restart.log'), 'utf-8')
      .trim()
      .split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toEqual({
      at: '2026-12-07T03:00:00.000Z',
      exitCode: 0,
      restarted: ['executor-a'],
      deferred: ['executor-b'],
      skipped: ['planner: busy'],
      failed: [],
    });
    expect(notify).not.toHaveBeenCalled();
    expect(existsSync(path.join(deps.boardDir, 'escalations'))).toBe(false);
  });

  it('a non-zero exit sends one message and writes one escalation file', () => {
    const notify = vi.fn();
    const result = { ...ok, failed: [{ name: 'executor-c', error: 'x' }] };
    recordScheduledRun(deps, { result: result as never, exitCode: 1 }, notify);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toContain('executor-c');
    const files = readdirSync(path.join(deps.boardDir, 'escalations')).filter(
      (f) => f.endsWith('.json') && !f.startsWith('.'),
    );
    expect(files).toHaveLength(1);
  });

  it('still writes the escalation file when no planner runs, and does not throw', () => {
    const notify = vi.fn(() => {
      throw new Error('no running planner session in the roster');
    });
    expect(() =>
      recordScheduledRun(deps, { exitCode: 1, error: 'roster unreadable' }, notify),
    ).not.toThrow();
    expect(readdirSync(path.join(deps.boardDir, 'escalations')).length).toBeGreaterThan(0);
    expect(readLastScheduledRun(deps.boardDir)?.error).toBe('roster unreadable');
  });
});

describe('status lines', () => {
  const now = new Date('2026-12-07T03:00:00.000Z');

  it('prints nothing with no schedule and no run', () => {
    expect(formatScheduledRestartStatus(deps.boardDir, undefined, now)).toEqual([]);
  });

  it('warns when no run is recorded or the last is older than the interval', () => {
    const none = formatScheduledRestartStatus(deps.boardDir, { hour: 4 }, now);
    expect(none[0]).toContain('no run recorded');
    expect(none.join('\n')).toContain('WARNING');
    recordScheduledRun(
      { ...deps, now: () => new Date('2026-12-05T03:00:00.000Z') },
      { exitCode: 0 },
      vi.fn(),
    );
    const stale = formatScheduledRestartStatus(deps.boardDir, { hour: 4 }, now);
    expect(stale.join('\n')).toContain('WARNING');
  });

  it('prints the last run and its failure without a warning when recent', () => {
    recordScheduledRun(
      { ...deps, now: () => new Date('2026-12-07T02:00:00.000Z') },
      {
        result: { restarted: [], deferred: [], skipped: [], failed: [{ name: 'e', error: 'x' }] },
        exitCode: 1,
      },
      vi.fn(),
    );
    const lines = formatScheduledRestartStatus(deps.boardDir, { hour: 4 }, now);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('exit 1, failed e');
    expect(formatScheduledRestartStatus(deps.boardDir, undefined, now)).toHaveLength(1);
  });
});
