/**
 * `watchdog-job` doctor check (AISDLC-1524).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { watchdogLabel, watchdogPlistPath } from '@ai-sdlc/pipeline-cli/watchdog-job';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildProductionCheckAdapters, checkWatchdogJob, DOCTOR_CHECKS } from './doctor-checks.js';

let dir: string;
let home: string;
const realPlatform = process.platform;
const setPlatform = (p: string): void => {
  Object.defineProperty(process, 'platform', { value: p });
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'doctor-watchdog-'));
  home = join(dir, 'home');
  mkdirSync(home);
  setPlatform('darwin');
});
afterEach(() => {
  setPlatform(realPlatform);
  rmSync(dir, { recursive: true, force: true });
});

const configure = (): void => {
  mkdirSync(join(dir, '.ai-sdlc', 'dispatch'), { recursive: true });
  writeFileSync(join(dir, '.ai-sdlc', 'dispatch', 'hierarchy.json'), '{"sessions":[]}');
};
const adapters = (launchctlExit: number) => ({
  ...buildProductionCheckAdapters(),
  homeDir: () => home,
  runCommand: () => ({ exitCode: launchctlExit, stdout: '', stderr: '' }),
});
const installPlist = (): void => {
  const plist = watchdogPlistPath(home, watchdogLabel(join(dir, '.ai-sdlc', 'dispatch')));
  mkdirSync(join(plist, '..'), { recursive: true });
  writeFileSync(plist, '<plist/>');
};

describe('checkWatchdogJob', () => {
  it('is registered', () => {
    expect(DOCTOR_CHECKS.some((c) => c.id === 'watchdog-job')).toBe(true);
  });

  it('is not applicable when no hierarchy is configured or there is no launchd', () => {
    const none = checkWatchdogJob({ projectDir: dir, adapters: adapters(113) });
    expect(none).toHaveLength(1);
    expect(none[0]?.severity).toBe('pass');
    expect(none[0]?.title).toContain('not applicable');
    configure();
    setPlatform('linux');
    expect(checkWatchdogJob({ projectDir: dir, adapters: adapters(113) })[0]?.severity).toBe(
      'pass',
    );
  });

  it('reports a missing job', () => {
    configure();
    const r = checkWatchdogJob({ projectDir: dir, adapters: adapters(0) });
    expect(r[0]?.severity).toBe('warn');
    expect(r[0]?.title).toContain('not installed');
  });

  it('reports an unloaded job', () => {
    configure();
    installPlist();
    const r = checkWatchdogJob({ projectDir: dir, adapters: adapters(113) });
    expect(r[0]?.severity).toBe('warn');
    expect(r[0]?.title).toContain('not loaded');
  });

  it('passes a loaded job', () => {
    configure();
    installPlist();
    const r = checkWatchdogJob({ projectDir: dir, adapters: adapters(0) });
    expect(r[0]?.severity).toBe('pass');
  });
});
