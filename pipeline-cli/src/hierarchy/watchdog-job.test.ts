import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { hierarchyDown } from './down.js';
import type { HierarchyDeps } from './types.js';
import {
  installWatchdogJob,
  removeWatchdogJob,
  renderWatchdogPlist,
  watchdogJobInstalled,
  watchdogLabel,
  watchdogPlistPath,
  watchdogStaleLine,
} from './watchdog-job.js';
import {
  runWatchdogLocked,
  WATCHDOG_LOCK_FILE,
  WATCHDOG_LOG_FILE,
  WATCHDOG_REPORT_FILE,
} from './watchdog.js';

let root: string;
let board: string;
let home: string;
let calls: string[][];
let loaded: boolean;
const logs: string[] = [];

const install = (
  deps: HierarchyDeps,
  platform: NodeJS.Platform,
): ReturnType<typeof installWatchdogJob> =>
  installWatchdogJob({ realHome: home, ...deps } as HierarchyDeps, platform);

const mkDeps = (over: Partial<HierarchyDeps> = {}): HierarchyDeps =>
  ({
    boardDir: board,
    cwd: root,
    env: { HOME: home, PATH: '/usr/bin' },
    log: (l: string) => logs.push(l),
    binPath: '/x/bin/cli-hierarchy.mjs',
    now: () => new Date('2026-12-06T12:00:00Z'),
    run: (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'print') return { status: loaded ? 0 : 113, stdout: '', stderr: '' };
      if (args[0] === 'bootstrap') loaded = true;
      if (args[0] === 'bootout') loaded = false;
      return { status: 0, stdout: '', stderr: '' };
    },
    ...over,
  }) as unknown as HierarchyDeps;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'wd-job-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  home = path.join(root, 'home');
  mkdirSync(board, { recursive: true });
  mkdirSync(home, { recursive: true });
  calls = [];
  loaded = false;
  logs.length = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const plistFile = (): string => watchdogPlistPath(home, watchdogLabel(board));

describe('installWatchdogJob refusals (AISDLC-1578)', () => {
  it('installs nothing when HOME is not under the real home directory', () => {
    const before = calls.length;
    expect(installWatchdogJob(mkDeps({ realHome: '/Users/someone-else' }), 'darwin')).toBe(
      'printed',
    );
    expect(calls.length).toBe(before);
    expect(existsSync(watchdogPlistPath(home, watchdogLabel(board)))).toBe(false);
    expect(logs.at(-1)).toContain('not under the real home directory');
  });

  it('installs nothing when the CLI path is not cli-hierarchy', () => {
    const before = calls.length;
    expect(install(mkDeps({ binPath: '/x/scripts/bootstrap-smoke-hierarchy.mjs' }), 'darwin')).toBe(
      'printed',
    );
    expect(calls.length).toBe(before);
    expect(existsSync(watchdogPlistPath(home, watchdogLabel(board)))).toBe(false);
    expect(logs.at(-1)).toContain('is not cli-hierarchy');
  });
});

describe('watchdog launchd job', () => {
  it('labels per project', () => {
    const a = watchdogLabel('/r1/.ai-sdlc/dispatch');
    expect(a).toMatch(/^com\.ai-sdlc\.watchdog\.dispatch-[0-9a-f]{8}$/);
    expect(a).not.toBe(watchdogLabel('/r2/.ai-sdlc/dispatch'));
  });

  it('hands the webhook URL to the job through the plist only, and drops a non-HTTPS one (AISDLC-1528)', () => {
    const env = (u: string) => ({ HOME: home, PATH: '/usr/bin', AI_SDLC_WATCHDOG_WEBHOOK_URL: u });
    install(mkDeps({ env: env('https://h.example/x/SECRET') }), 'darwin');
    expect(readFileSync(plistFile(), 'utf8')).toContain('AI_SDLC_WATCHDOG_WEBHOOK_URL');
    install(mkDeps({ env: env('http://h.example/x/SECRET') }), 'darwin');
    expect(readFileSync(plistFile(), 'utf8')).not.toContain('SECRET');
    expect(logs.join('\n')).not.toContain('SECRET');
  });

  it('installs and loads, runs every 30s with an absolute board dir, and a second install changes nothing', () => {
    expect(install(mkDeps(), 'darwin')).toBe('installed');
    const body = readFileSync(plistFile(), 'utf8');
    expect(body).toContain('<key>StartInterval</key><integer>30</integer>');
    expect(body).toContain(`<string>${board}</string>`);
    expect(body).toContain('<string>--board-dir</string>');
    expect(calls.some((c) => c[1] === 'bootstrap')).toBe(true);
    calls = [];
    expect(install(mkDeps(), 'darwin')).toBe('unchanged');
    expect(calls.every((c) => c[1] === 'print')).toBe(true);
  });

  it('rewrites the plist when the CLI path changes', () => {
    install(mkDeps(), 'darwin');
    expect(install(mkDeps({ binPath: '/y/cli-hierarchy.mjs' }), 'darwin')).toBe('installed');
    expect(readFileSync(plistFile(), 'utf8')).toContain('/y/cli-hierarchy.mjs');
  });

  it('reloads an unloaded job with an unchanged plist', () => {
    install(mkDeps(), 'darwin');
    loaded = false;
    expect(install(mkDeps(), 'darwin')).toBe('installed');
  });

  it('throws when launchd refuses', () => {
    const deps = mkDeps({
      run: ((_c: string, a: string[]) =>
        a[0] === 'bootstrap'
          ? { status: 5, stdout: '', stderr: 'denied' }
          : { status: 1, stdout: '', stderr: '' }) as HierarchyDeps['run'],
    });
    expect(() => install(deps, 'darwin')).toThrow(/NOT installed/);
  });

  it('prints the line to schedule without launchd and touches nothing', () => {
    expect(install(mkDeps(), 'linux')).toBe('printed');
    expect(logs.join('\n')).toContain('watchdog run --board-dir ' + board);
    expect(calls).toEqual([]);
    expect(existsSync(plistFile())).toBe(false);
  });

  it('runs the job in the project root (AISDLC-1552)', () => {
    expect(renderWatchdogPlist('l', ['n'], '/log', '/usr/bin', undefined, '/p/root')).toContain(
      '<key>WorkingDirectory</key><string>/p/root</string>',
    );
    expect(renderWatchdogPlist('l', ['n'], '/log', '/usr/bin')).not.toContain('WorkingDirectory');
  });

  it('rewrites an installed plist that has no WorkingDirectory', () => {
    install(mkDeps(), 'darwin');
    const body = readFileSync(plistFile(), 'utf8');
    writeFileSync(plistFile(), body.replace(/\n {2}<key>WorkingDirectory<\/key>.*/, ''));
    calls.length = 0;
    expect(install(mkDeps(), 'darwin')).toBe('installed');
    expect(readFileSync(plistFile(), 'utf8')).toContain('WorkingDirectory');
  });

  it('carries no git environment in the plist', () => {
    const body = renderWatchdogPlist('l', ['n'], '/log', '/usr/bin');
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) {
      expect(body).not.toContain(k);
    }
    install(
      mkDeps({ env: { HOME: home, PATH: '/usr/bin', GIT_DIR: '/x', GIT_INDEX_FILE: '/y' } }),
      'darwin',
    );
    expect(readFileSync(plistFile(), 'utf8')).not.toMatch(/GIT_/);
  });

  it('down removes it; a single-session down and a restart-style stop leave it', async () => {
    install(mkDeps(), 'darwin');
    writeFileSync(
      path.join(board, 'hierarchy.json'),
      JSON.stringify({ schemaVersion: 'v1', sessions: [] }),
    );
    await expect(hierarchyDown({ role: 'nobody' }, mkDeps())).rejects.toThrow();
    expect(existsSync(plistFile())).toBe(true);
    expect(loaded).toBe(true);
    await hierarchyDown({}, mkDeps());
    expect(existsSync(plistFile())).toBe(false);
    expect(loaded).toBe(false);
    expect(removeWatchdogJob(mkDeps())).toBe(false);
  });

  it('reports a stale watchdog only when the job is expected', () => {
    const now = new Date('2026-12-06T12:00:00Z');
    expect(watchdogStaleLine(board, now, false)).toBeUndefined();
    expect(watchdogStaleLine(board, now, true)).toContain('no watchdog-report.json');
    const report = (at: string): void =>
      writeFileSync(path.join(board, WATCHDOG_REPORT_FILE), JSON.stringify({ startedAt: at }));
    report('2026-12-06T11:59:00Z');
    expect(watchdogStaleLine(board, now, true)).toBeUndefined();
    report('2026-12-06T11:58:00Z');
    expect(watchdogStaleLine(board, now, true)).toContain('last run 120s ago');
    report('2026-12-06T11:59:20Z');
    expect(watchdogStaleLine(board, now, true)).toBeUndefined();
  });

  it('knows whether the job is installed', () => {
    const deps = mkDeps();
    expect(watchdogJobInstalled(deps)).toBe(false);
    install(deps, 'darwin');
    expect(watchdogJobInstalled(deps)).toBe(true);
  });
});

describe('watchdog run lock', () => {
  const rows: never[] = [];
  const base = {
    now: () => new Date('2026-12-06T12:00:00Z'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    rows,
  };

  it('exits without evaluating when a live run holds the lock, and logs the overlap', () => {
    writeFileSync(path.join(board, WATCHDOG_LOCK_FILE), '4242');
    const r = runWatchdogLocked(board, { ...base, isAlive: () => true });
    expect(r).toEqual({ overlap: 4242 });
    expect(existsSync(path.join(board, WATCHDOG_REPORT_FILE))).toBe(false);
    expect(readFileSync(path.join(board, WATCHDOG_LOG_FILE), 'utf8')).toContain('"overlap":true');
    expect(existsSync(path.join(board, WATCHDOG_LOCK_FILE))).toBe(true);
  });

  it('takes over a lock left by a dead process and releases it', () => {
    writeFileSync(path.join(board, WATCHDOG_LOCK_FILE), '4242');
    const r = runWatchdogLocked(board, { ...base, isAlive: () => false });
    expect('overlap' in r).toBe(false);
    expect(existsSync(path.join(board, WATCHDOG_REPORT_FILE))).toBe(true);
    expect(existsSync(path.join(board, WATCHDOG_LOCK_FILE))).toBe(false);
  });
});
