import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { controlConfigDir } from './control-registry.js';
import { HANDOFF_ROWS } from './handoff-table.js';
import {
  HOST_WARNINGS_FILE,
  readHostWarningsFile,
  readOpenHostWarnings,
  watchdogLastRun,
  writeHostWarningsFile,
  type HostWarning,
} from './host-warnings.js';
import { watchdogLabel, watchdogPlistPath } from './watchdog-job.js';
import { runWatchdog } from './watchdog.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'host-warn-'));
  dirs.push(dir);
  return dir;
};

const START = new Date('2026-12-24T00:00:00.000Z');
const at = (minutes: number): Date => new Date(START.getTime() + minutes * 60_000);

const warning: HostWarning = {
  id: 'launchd',
  since: START.toISOString(),
  raisedAt: START.toISOString(),
  what: '1 launchd job(s) of ai-sdlc fail',
  value: 'watchdog.a exit code 78',
  limit: 'no exit code 78',
  next: 'New processes may be failing on the whole host.',
};

describe('host warnings (AISDLC-1739)', () => {
  it('reads nothing from a missing, broken or stale file', () => {
    const file = path.join(tmp(), HOST_WARNINGS_FILE);
    expect(readHostWarningsFile(file)).toBeUndefined();
    writeFileSync(file, '{}');
    expect(readHostWarningsFile(file)).toBeUndefined();
    writeHostWarningsFile(file, { updatedAt: START.toISOString(), warnings: [warning] });
    expect(readOpenHostWarnings(file, at(1))).toEqual([warning]);
    expect(readOpenHostWarnings(file, at(10))).toEqual([]);
  });

  it('reads the last completed run of an installed watchdog job', () => {
    const root = tmp();
    const home = tmp();
    const board = path.join(root, '.ai-sdlc', 'dispatch');
    expect(watchdogLastRun(root, home)).toBeUndefined();
    const plist = watchdogPlistPath(home, watchdogLabel(board));
    mkdirSync(path.dirname(plist), { recursive: true });
    mkdirSync(board, { recursive: true });
    writeFileSync(plist, '');
    utimesSync(plist, START, START);
    expect(watchdogLastRun(root, home)).toEqual({
      label: watchdogLabel(board),
      at: START.getTime(),
    });
    writeFileSync(
      path.join(board, 'watchdog-report.json'),
      JSON.stringify({ startedAt: at(3).toISOString() }),
    );
    expect(watchdogLastRun(root, home)!.at).toBe(at(3).getTime());
  });

  it('is one watchdog gap and one planner report, however long it stays open', () => {
    const home = tmp();
    const board = path.join(tmp(), '.ai-sdlc', 'dispatch');
    const env = { HOME: home };
    const file = path.join(controlConfigDir(env, home), HOST_WARNINGS_FILE);
    const sent: string[] = [];
    const run = (minutes: number, warnings: HostWarning[]) => {
      writeHostWarningsFile(file, { updatedAt: at(minutes).toISOString(), warnings });
      return runWatchdog(board, {
        now: () => at(minutes),
        env,
        rows: HANDOFF_ROWS.filter((r) => r.id === 'host-warning'),
        sendToPlanner: (text) => `${sent.push(text)}-abc`,
      });
    };

    expect(run(1, [warning]).openGaps).toBe(1);
    // Past the hourly repeat of other gaps.
    expect(run(90, [warning]).openGaps).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('for 1 min');
    expect(sent[0]).toContain('exit code 78');
    expect(sent[0]).toContain('failing on the whole host');

    // A second warning is reported alone.
    run(91, [warning, { ...warning, id: 'disk', what: 'free disk is low' }]);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('host-warning/disk');
    expect(sent[1]).not.toContain('host-warning/launchd');

    expect(run(92, []).openGaps).toBe(0);
    run(93, [warning]);
    expect(sent).toHaveLength(3);
  });

  it('has no gap without a home directory', () => {
    const report = runWatchdog(path.join(tmp(), '.ai-sdlc', 'dispatch'), {
      env: {},
      rows: HANDOFF_ROWS.filter((r) => r.id === 'host-warning'),
    });
    expect(report.openGaps).toBe(0);
  });
});
