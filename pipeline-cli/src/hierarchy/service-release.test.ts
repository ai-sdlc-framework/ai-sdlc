import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  controlConfigDir,
  controlServiceLabel,
  controlServicePlistPath,
  serviceStateFilePath,
  writeServiceState,
} from './control-registry.js';
import {
  controlServiceStatus,
  formatControlServiceStatus,
  installControlServiceJob,
  removeControlServiceJob,
} from './control-service-job.js';
import { writeJson, updatePaths } from './self-update-state.js';
import {
  SERVICE_RELEASE_FILE,
  findServiceRelease,
  placeServiceRelease,
  serviceDataDir,
} from './service-release.js';
import type { HierarchyDeps } from './types.js';

let root: string;
let home: string;
let download: string;
let calls: string[][];

const mkDeps = (env: Record<string, string> = {}): HierarchyDeps =>
  ({
    boardDir: path.join(root, 'board'),
    cwd: root,
    env: { HOME: home, PATH: '/usr/bin', ...env },
    log: () => undefined,
    run: (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: '', stderr: '' };
    },
  }) as unknown as HierarchyDeps;

const unpack = (version: string, commit = 'c1'): void => {
  mkdirSync(path.join(download, 'control-service', 'dist'), { recursive: true });
  mkdirSync(path.join(download, 'pipeline-cli', 'dist', 'hierarchy'), { recursive: true });
  writeFileSync(path.join(download, 'control-service', 'dist', 'main.js'), commit);
  writeFileSync(
    path.join(download, SERVICE_RELEASE_FILE),
    JSON.stringify({ version, platform: 'macos-arm64', commit }),
  );
};
const release = () => findServiceRelease(path.join(download, 'pipeline-cli', 'dist', 'hierarchy'));
const install = (env: Record<string, string> = {}) =>
  installControlServiceJob(mkDeps(env), { platform: 'darwin', findRelease: release });
const versions = (): string => serviceDataDir({}, home);
const plist = (): string => readFileSync(controlServicePlistPath(home), 'utf8');

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ctl-release-'));
  home = path.join(root, 'home');
  download = path.join(root, 'download');
  mkdirSync(home, { recursive: true });
  calls = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('service install from a release archive (AISDLC-1848)', () => {
  it('runs the job from a versioned copy that survives the download', () => {
    unpack('1.2.3');
    symlinkSync('control-service', path.join(download, 'link'));
    expect(install()).toBe('installed');
    const copy = path.join(versions(), '1.2.3');
    expect(plist()).toContain(path.join(copy, 'node', 'bin', 'node'));
    expect(plist()).toContain(path.join(copy, 'control-service', 'dist', 'main.js'));
    expect(plist()).not.toContain(download);
    expect(plist()).toContain(`<key>HOME</key><string>${home}</string>`);
    // The archive's node is the last resort of the job's PATH.
    expect(plist()).toContain(`/usr/bin:${path.join(copy, 'node', 'bin')}`);
    expect(readlinkSync(path.join(copy, 'link'))).toBe('control-service');
    rmSync(download, { recursive: true, force: true });
    expect(existsSync(path.join(copy, 'link', 'dist', 'main.js'))).toBe(true);
  });

  it('gives the same result twice, and a newer version replaces the job', () => {
    unpack('1.2.3');
    install();
    const first = plist();
    expect(install()).toBe('unchanged');
    expect(plist()).toBe(first);
    unpack('1.3.0');
    expect(install()).toBe('installed');
    expect(plist()).toContain(path.join(versions(), '1.3.0'));
  });

  it('replaces and reloads another build of the same version', () => {
    unpack('1.2.3');
    install();
    unpack('1.2.3', 'c2');
    calls = [];
    expect(install()).toBe('installed');
    expect(calls.some((c) => c[1] === 'bootstrap')).toBe(true);
    const main = path.join(versions(), '1.2.3', 'control-service', 'dist', 'main.js');
    expect(readFileSync(main, 'utf8')).toBe('c2');
  });

  it('does not copy the installed folder onto itself', () => {
    unpack('1.2.3');
    const placed = placeServiceRelease(release()!, versions());
    expect(placed.copied).toBe(true);
    expect(placeServiceRelease(findServiceRelease(placed.root)!, versions()).copied).toBe(false);
  });

  it('finds no release without a usable marker', () => {
    expect(findServiceRelease(root)).toBeUndefined();
    unpack('../..');
    expect(release()).toBeUndefined();
    writeFileSync(path.join(download, SERVICE_RELEASE_FILE), 'not json');
    expect(release()).toBeUndefined();
  });

  it('keeps the data folder under XDG_DATA_HOME only when it is absolute', () => {
    expect(serviceDataDir({ XDG_DATA_HOME: '/data' }, home)).toBe('/data/ai-sdlc/service');
    expect(serviceDataDir({ XDG_DATA_HOME: 'data' }, home)).toBe(
      path.join(home, '.local', 'share', 'ai-sdlc', 'service'),
    );
  });
});

describe('a second job beside an installed one (AISDLC-1848)', () => {
  const env = {
    AI_SDLC_SERVICE_LABEL: 'com.ai-sdlc.control-service.check',
    AI_SDLC_SERVICE_PORT: '50123',
  };

  it('uses its own label, plist and port, and remove leaves the installed job alone', () => {
    unpack('1.2.3');
    install();
    const installed = plist();
    calls = [];
    install(env);
    const own = controlServicePlistPath(home, env.AI_SDLC_SERVICE_LABEL);
    expect(readFileSync(own, 'utf8')).toContain('<string>50123</string>');
    expect(removeControlServiceJob(mkDeps(env))).toBe(true);
    expect(existsSync(own)).toBe(false);
    expect(plist()).toBe(installed);
    expect(calls.flat().filter((a) => /control-service$/.test(a))).toEqual([]);
  });

  it('ignores a label that is not one', () => {
    expect(controlServiceLabel({ AI_SDLC_SERVICE_LABEL: '../x' })).toBe(
      'com.ai-sdlc.control-service',
    );
  });
});

describe('status of an installed service (AISDLC-1848 AC6)', () => {
  it('shows the version and nothing about a checkout or a build', async () => {
    const configDir = controlConfigDir({ HOME: home }, home);
    // A record a checkout on the same machine left behind.
    writeJson(updatePaths(configDir).state, {
      root: '/gone',
      built: {},
      lastBuild: { status: 'failed', commit: 'abc', at: 'now', error: 'boom' },
    });
    writeServiceState(serviceStateFilePath(configDir), {
      pid: process.pid,
      port: 1,
      serviceVersion: '1.2.3',
      contractVersion: '1.0.0',
      startedAt: 'now',
    });
    const status = await controlServiceStatus({ env: { HOME: home } }, async () => true);
    const lines = formatControlServiceStatus(status).join('\n');
    expect(lines).toContain('versions: service 1.2.3');
    expect(lines).not.toMatch(/commit|build|checkout/);
  });
});
