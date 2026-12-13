/**
 * `orphaned-launchd-jobs` doctor check (AISDLC-1578).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  buildProductionCheckAdapters,
  checkOrphanedLaunchdJobs,
  DOCTOR_CHECKS,
  fixOrphanedLaunchdJobs,
} from './doctor-checks.js';

const realPlatform = process.platform;
const setPlatform = (p: string): void => {
  Object.defineProperty(process, 'platform', { value: p });
};
beforeEach(() => setPlatform('darwin'));
afterEach(() => setPlatform(realPlatform));

const GONE =
  '/private/var/T/ai-sdlc-bootstrap-abc/home/Library/LaunchAgents/com.ai-sdlc.watchdog.board-1.plist';
const KEPT = '/Users/me/Library/LaunchAgents/com.ai-sdlc.watchdog.real-2.plist';

function setup(launchListExit = 0) {
  const calls: string[][] = [];
  const removedDirs: string[] = [];
  const adapters = {
    ...buildProductionCheckAdapters(),
    exists: (p: string) => p === KEPT,
    removeDir: (p: string) => void removedDirs.push(p),
    runCommand: (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'list') {
        return {
          exitCode: launchListExit,
          stdout:
            'PID\tStatus\tLabel\n-\t0\tcom.ai-sdlc.watchdog.board-1\n-\t0\tcom.ai-sdlc.watchdog.real-2\n123\t0\tcom.apple.other\n',
          stderr: '',
        };
      }
      if (args[0] === 'print') {
        const plist = args[1]?.endsWith('board-1') ? GONE : KEPT;
        return { exitCode: 0, stdout: `x = {\n\tpath = ${plist}\n}\n`, stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  };
  return { ctx: { projectDir: '/p', adapters }, calls, removedDirs };
}

describe('orphaned-launchd-jobs', () => {
  it('is registered with a fix', () => {
    const c = DOCTOR_CHECKS.find((x) => x.id === 'orphaned-launchd-jobs');
    expect(c?.fix).toBeDefined();
  });

  it('lists the job with a missing plist and not the one whose plist exists', () => {
    const { ctx, calls } = setup();
    const r = checkOrphanedLaunchdJobs(ctx);
    expect(r[0]?.severity).toBe('warn');
    expect(r[0]?.title).toContain('board-1');
    expect(r[0]?.title).not.toContain('real-2');
    expect(calls.some((c) => c[1] === 'bootout')).toBe(false);
  });

  it('passes when launchctl fails or nothing is orphaned, and off macOS', () => {
    expect(checkOrphanedLaunchdJobs(setup(1).ctx)[0]?.severity).toBe('pass');
    setPlatform('linux');
    expect(checkOrphanedLaunchdJobs(setup().ctx)[0]?.title).toContain('not applicable');
    expect(fixOrphanedLaunchdJobs(setup().ctx).applied).toBe(false);
  });

  it('--fix boots out only the orphan and removes its bootstrap temp directory', () => {
    const { ctx, calls, removedDirs } = setup();
    const r = fixOrphanedLaunchdJobs(ctx);
    const boots = calls.filter((c) => c[1] === 'bootout');
    expect(boots).toHaveLength(1);
    expect(boots[0]?.[2]).toMatch(/^gui\/\d+\/com\.ai-sdlc\.watchdog\.board-1$/);
    expect(removedDirs).toEqual(['/private/var/T/ai-sdlc-bootstrap-abc']);
    expect(r.applied).toBe(true);
  });
});
