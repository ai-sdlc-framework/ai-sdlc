/**
 * AISDLC-1849: the control service on Windows. Most cases name the platform and run everywhere; the
 * ones that need Windows itself run in the Windows job of `service-archive.yml`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { FileLog } from '@ai-sdlc/reference/log';
import { CONTROL_SERVICE_LABEL } from '@ai-sdlc/pipeline-cli/control-registry';
import { parsePs, placeProcesses, programName } from './sample-groups.js';
import {
  WINDOWS_LIST_SCRIPT,
  createSystemSampler,
  parseWindowsListing,
  startSampler,
  type Listing,
} from './sampler.js';
import { exitOnNewBuild } from './self-restart.js';
import { createTerminals } from './terminal.js';
import { defaultConfigDir, defaultTokenFile, restrictToOwner, writeTokenFile } from './token.js';

const windows = process.platform === 'win32';
const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'control-windows-'));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('the token path (AC4)', () => {
  const file = fileURLToPath(new URL('./__test-helpers/token-path-cases.txt', import.meta.url));
  const cases = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split('|'))
    // The Unix cases need the path rules of a Unix host.
    .filter(([platform]) => !windows || platform === 'windows');

  it.each(cases)('%s XDG=%j HOME=%j profile=%j', (platform, xdg, home, profile, expected) => {
    const env = {
      ...(xdg ? { XDG_CONFIG_HOME: xdg } : {}),
      ...(home ? { HOME: home } : {}),
      ...(profile ? { USERPROFILE: profile } : {}),
    };
    const target = platform === 'windows' ? 'win32' : 'linux';
    const got = defaultTokenFile(defaultConfigDir(env, undefined, target));
    expect(target === 'win32' ? path.win32.normalize(got) : got).toBe(expected);
  });
});

describe('the access list of the token file', () => {
  const who = '"box\\u","S-1-5-21-1-2-3-1001"\r\n';

  it('grants the user, the system and the administrators, and inherits nothing', () => {
    const calls: string[][] = [];
    restrictToOwner(
      'C:\\t',
      (program, args) => {
        calls.push([program, ...args]);
        return who;
      },
      { SystemRoot: 'D:\\Win' },
    );
    expect(calls[0]![0]).toBe('D:\\Win\\System32\\whoami.exe');
    expect(calls[1]).toEqual([
      'D:\\Win\\System32\\icacls.exe',
      'C:\\t',
      '/inheritance:r',
      '/grant:r',
      '*S-1-5-21-1-2-3-1001:F',
      '*S-1-5-18:F',
      '*S-1-5-32-544:F',
    ]);
  });

  it('refuses when the account cannot be read', () => {
    expect(() => restrictToOwner('C:\\t', () => 'nothing', {})).toThrow(/could not be read/);
  });

  it('is set on the empty file, before the token is in it', () => {
    const file = path.join(tmp(), 'token');
    const seen: string[] = [];
    writeTokenFile(file, 'abc', 'win32', (f) => seen.push(readFileSync(f, 'utf8')));
    expect(seen).toEqual(['']);
    expect(readFileSync(file, 'utf8')).toBe('abc\n');
  });

  it('leaves no file when it cannot be set', () => {
    const dir = tmp();
    expect(() =>
      writeTokenFile(path.join(dir, 'token'), 'abc', 'win32', () => {
        throw new Error('denied');
      }),
    ).toThrow('denied');
    expect(readdirSync(dir)).toEqual([]);
  });

  it.runIf(windows)('AC5: no other standard user has access, on a folder that grants it', () => {
    const dir = tmp();
    const system = path.join(process.env.SystemRoot!, 'System32');
    // S-1-5-32-545 is the group of all standard users.
    execFileSync(path.join(system, 'icacls.exe'), [dir, '/grant', '*S-1-5-32-545:(OI)(CI)R']);
    const file = path.join(dir, 'token');
    writeTokenFile(file, 'abc');
    const list = execFileSync(
      path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        // Through .NET: `Get-Acl` does not load where PowerShell 7 set the module path.
        `[IO.File]::GetAccessControl('${file}').GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value }`,
      ],
      { encoding: 'utf8' },
    )
      .split(/\r?\n/)
      .filter(Boolean);
    const user = /"(S-1-[0-9-]+)"/.exec(
      execFileSync(path.join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
        encoding: 'utf8',
      }),
    )![1]!;
    expect(new Set(list)).toEqual(new Set([user, 'S-1-5-18', 'S-1-5-32-544']));
    expect(readFileSync(file, 'utf8')).toBe('abc\n');
  });
});

const LISTING = [
  '4 0 100 12.50 System',
  '900 4 51200 3.00 "C:\\Program Files\\node\\node.exe" main.js',
  '901 4 2048 0.00 C:\\tools\\git.exe status',
  '902 4 4096 1.00 "C:\\Users\\u\\AppData\\Local\\AI-SDLC\\ai-sdlc-desktop.exe"',
  'swap 512',
  '',
].join('\r\n');

describe('the Windows process listing (AC6)', () => {
  it('reads processes, program names and the used swap', () => {
    const listing = parseWindowsListing({ stdout: LISTING });
    expect(listing.swapBytes).toBe(512 * 1024 ** 2);
    const procs = parsePs(listing.stdout);
    expect(procs.map((p) => p.pid)).toEqual([4, 900, 901, 902]);
    expect(procs.map((p) => programName(p.command))).toEqual([
      'System',
      'node.exe',
      'git.exe',
      'ai-sdlc-desktop.exe',
    ]);
    expect(placeProcesses(procs, [], 900).get(902)).toEqual({ label: 'desktop' });
    expect(parseWindowsListing({ stdout: '' }).swapBytes).toBeNull();
  });

  it('runs the script through PowerShell and reports no load average', async () => {
    const calls: string[][] = [];
    const system = createSystemSampler('win32', async (file, args) => {
      calls.push([file, ...args]);
      return { stdout: LISTING } as Listing;
    });
    expect((await system.list()).swapBytes).toBe(512 * 1024 ** 2);
    expect(calls[0]![0]).toContain('powershell.exe');
    expect(Buffer.from(calls[0]!.at(-1)!, 'base64').toString('utf16le')).toBe(WINDOWS_LIST_SCRIPT);
    const host = await system.host();
    expect(host.load).toEqual([]);
    expect(host.availBytes).toBeGreaterThan(0);
  });

  it('records a sample with processes and memory, and no load average or launch count', async () => {
    const system = createSystemSampler('win32', async () => ({ pid: 77, stdout: LISTING }));
    const log = { info: vi.fn(), warn: vi.fn() } as unknown as FileLog;
    const sampler = startSampler(log, () => [], { system, intervalMs: 3_600_000, selfPid: 900 });
    await vi.waitFor(() => expect(sampler.samples()).toHaveLength(1));
    sampler.stop();
    const { sample } = sampler.samples()[0]!;
    expect(sample.error).toBeUndefined();
    expect(sample.host).toMatchObject({ load: [], procs: 4, swapMb: 512 });
    expect(sample.host!.memMb).toBeGreaterThan(0);
    expect(sample.host!.availMb).toBeGreaterThan(0);
    expect(sample.launch).toEqual({ perSec: null, sinceBootEst: null });
  });

  it.runIf(windows)('lists this process on a real Windows host', async () => {
    const listing = await createSystemSampler().list();
    expect(listing.error).toBeUndefined();
    expect(listing.swapBytes).not.toBeNull();
    const own = parsePs(listing.stdout).find((p) => p.pid === process.pid);
    expect(own!.rssKb).toBeGreaterThan(0);
  });
});

describe('a terminal without tmux (AC7)', () => {
  const open = (opts: Parameters<typeof createTerminals>[0]) =>
    createTerminals(opts).handle(
      {},
      { send: () => undefined, buffered: () => 0 },
      'terminal.open',
      { session: 'ai-sdlc-executor-aisdlc-1', cols: 80, rows: 24 },
      tmp(),
    );

  it('says it is not available on this platform and loads no terminal library', async () => {
    const loadPty = vi.fn();
    expect(await open({ platform: 'win32', hasTmux: () => false, loadPty })).toEqual({
      ok: false,
      unavailable: true,
      reason: 'the terminal is not available on this platform: tmux is not installed.',
    });
    expect(loadPty).not.toHaveBeenCalled();
  });

  it('goes on to the roster where tmux starts, and asks nothing elsewhere', async () => {
    const hasTmux = vi.fn(() => true);
    expect(await open({ platform: 'win32', hasTmux })).toMatchObject({
      reason: 'not-a-roster-session',
    });
    hasTmux.mockClear();
    expect(await open({ platform: 'linux', hasTmux })).toMatchObject({
      reason: 'not-a-roster-session',
    });
    expect(hasTmux).not.toHaveBeenCalled();
  });

  it.runIf(windows)('finds no tmux on a real Windows host', async () => {
    expect(await open({})).toMatchObject({ unavailable: true });
  });
});

describe('a new build under the Windows job', () => {
  it('ends the service, because the task starts it again', async () => {
    const infoFile = path.join(tmp(), 'build-info.json');
    writeFileSync(infoFile, JSON.stringify({ commit: 'c', builtAt: '2' }));
    const exit = vi.fn();
    exitOnNewBuild({
      infoFile,
      started: '1',
      drain: async () => undefined,
      exit,
      intervalMs: 5,
      env: { AI_SDLC_SERVICE_JOB: CONTROL_SERVICE_LABEL },
    });
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
    expect(existsSync(infoFile)).toBe(true);
  });
});
