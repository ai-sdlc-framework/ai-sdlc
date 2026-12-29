import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  controlConfigDir,
  controlServiceJobInstalled,
  controlServiceUnitPath,
  readRegistry,
  registryFilePath,
} from './control-registry.js';
import {
  installControlServiceJob,
  registerWithService,
  removeControlServiceJob,
} from './control-service-job.js';
import { renderUnit } from './control-service-systemd.js';
import type { HierarchyDeps } from './types.js';

let root: string;
let home: string;
let calls: string[];
let logs: string[];
/** The systemctl verbs that fail; `throw` stands for a machine without systemctl. */
let failing: Set<string>;
/** The systemctl verbs that fail the next time only. */
let failingOnce: Set<string>;

const env = (): Record<string, string> => ({ HOME: home, PATH: '/usr/bin' });
const mkDeps = (extra: Record<string, string> = {}): HierarchyDeps =>
  ({
    boardDir: path.join(root, '.ai-sdlc', 'dispatch'),
    cwd: root,
    env: { ...env(), ...extra },
    log: (l: string) => logs.push(l),
    run: (cmd: string, args: string[]) => {
      calls.push([cmd, ...args].join(' '));
      if (failing.has('throw')) throw new Error('ENOENT');
      const failed = failingOnce.delete(args[1] ?? '') || failing.has(args[1] ?? '');
      return { status: failed ? 1 : 0, stdout: '', stderr: 'refused' };
    },
  }) as unknown as HierarchyDeps;

const options = { platform: 'linux' as const, resolveMain: () => '/pkgs/dist/main.js' };
const install = (extra?: Record<string, string>) =>
  installControlServiceJob(mkDeps(extra), options);
const unit = (): string => controlServiceUnitPath(env());
const registry = (): string => registryFilePath(controlConfigDir(env(), home));

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ctl-unit-'));
  home = path.join(root, 'home');
  mkdirSync(home, { recursive: true });
  mkdirSync(path.join(root, '.ai-sdlc', 'dispatch'), { recursive: true });
  calls = [];
  logs = [];
  failing = new Set();
  failingOnce = new Set();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('service install on Linux', () => {
  it('writes, enables and starts a user unit, and turns on no lingering', () => {
    expect(install()).toBe('installed');
    expect(unit()).toBe(
      path.join(home, '.config', 'systemd', 'user', 'com.ai-sdlc.control-service.service'),
    );
    const body = readFileSync(unit(), 'utf8');
    expect(body).toContain(`"/pkgs/dist/main.js" "--registry" "${registry()}"`);
    expect(body).toContain('Restart=always');
    expect(body).toContain('WantedBy=default.target');
    expect(body).toContain('Environment="AI_SDLC_SERVICE_JOB=com.ai-sdlc.control-service"');
    expect(body).not.toContain('XDG_CONFIG_HOME');
    expect(calls).toEqual([
      'systemctl --user show-environment',
      'systemctl --user daemon-reload',
      'systemctl --user enable com.ai-sdlc.control-service.service',
      'systemctl --user restart com.ai-sdlc.control-service.service',
    ]);
  });

  it('changes nothing on a second install', () => {
    install();
    calls = [];
    expect(install()).toBe('unchanged');
    expect(calls.some((c) => /restart|enable com|daemon-reload/.test(c))).toBe(false);
    expect(logs.join('\n')).toContain('is unchanged');
  });

  it('starts an identical unit that is not running', () => {
    install();
    failing.add('is-active');
    expect(install()).toBe('installed');
  });

  it('replaces the unit for an install from a new path', () => {
    install();
    expect(
      installControlServiceJob(mkDeps(), { ...options, resolveMain: () => '/new/main.js' }),
    ).toBe('installed');
    expect(readFileSync(unit(), 'utf8')).toContain('"/new/main.js"');
  });

  it('gives the service the configuration folder of an absolute XDG_CONFIG_HOME', () => {
    const xdg = path.join(root, 'cfg');
    install({ XDG_CONFIG_HOME: xdg });
    const file = controlServiceUnitPath({ ...env(), XDG_CONFIG_HOME: xdg });
    expect(file.startsWith(xdg)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain(`Environment="XDG_CONFIG_HOME=${xdg}"`);
  });

  it('leaves no unit when the manager refuses it', () => {
    failing.add('enable');
    expect(() => install()).toThrow(/NOT installed[\s\S]*refused/);
    expect(existsSync(unit())).toBe(false);
  });

  const upgrade = () =>
    installControlServiceJob(mkDeps(), { ...options, resolveMain: () => '/new/main.js' });
  const thrown = (): string => {
    try {
      upgrade();
    } catch (err) {
      return (err as Error).message;
    }
    throw new Error('the upgrade did not fail');
  };

  it.each(['daemon-reload', 'enable', 'restart'])(
    'keeps the earlier unit and starts it again when %s fails during an upgrade',
    (verb) => {
      install();
      const earlier = readFileSync(unit(), 'utf8');
      calls = [];
      failingOnce.add(verb);
      const message = thrown();
      expect(readFileSync(unit(), 'utf8')).toBe(earlier);
      expect(calls.slice(-3)).toEqual([
        'systemctl --user daemon-reload',
        'systemctl --user enable com.ai-sdlc.control-service.service',
        'systemctl --user restart com.ai-sdlc.control-service.service',
      ]);
      expect(calls.some((c) => c.includes('disable'))).toBe(false);
      expect(message).toMatch(/upgrade failed; the earlier service was started again/);
      expect(message).toContain('refused');
      expect(message).not.toContain('NOT installed');
    },
  );

  it.each(['daemon-reload', 'restart'])(
    'says the earlier service was not started again when %s keeps failing',
    (verb) => {
      install();
      const earlier = readFileSync(unit(), 'utf8');
      failing.add(verb);
      const message = thrown();
      expect(readFileSync(unit(), 'utf8')).toBe(earlier);
      expect(message).toMatch(/upgrade failed; the earlier service was NOT started again/);
      expect(message).not.toContain('NOT installed');
    },
  );

  it.each(['show-environment', 'throw'])(
    'prints the command and writes no unit without a user manager (%s)',
    (how) => {
      failing.add(how);
      expect(install()).toBe('printed');
      expect(logs.join('\n')).toContain('nothing was installed');
      expect(logs.join('\n')).toContain('/pkgs/dist/main.js --registry');
      expect(existsSync(unit())).toBe(false);
      expect(calls).toEqual(['systemctl --user show-environment']);
    },
  );
});

describe('the unit file', () => {
  it('escapes what systemd would expand', () => {
    const body = renderUnit({
      args: ['/a b/node', '/100%/$HOME/"x"\\m.js'],
      env: { PATH: '/p%h:$q' },
      home: '/h %u',
      logPath: '/l%.log',
    });
    expect(body).toContain('ExecStart="/a b/node" "/100%%/$$HOME/\\"x\\"\\\\m.js"');
    expect(body).toContain('Environment="PATH=/p%%h:$q"');
    expect(body).toContain('WorkingDirectory=/h %%u');
    expect(body).toContain('StandardOutput=append:/l%%.log');
  });

  it('refuses a line break', () => {
    expect(() => renderUnit({ args: ['a\nb'], env: {}, home: '/h', logPath: '/l' })).toThrow(
      'line break',
    );
  });
});

describe('remove and up on Linux', () => {
  it('stops and deletes the unit and keeps the registry', () => {
    install();
    expect(registerWithService(mkDeps())).toBe(true);
    calls = [];
    expect(removeControlServiceJob(mkDeps(), options)).toBe(true);
    expect(calls).toEqual([
      'systemctl --user disable --now com.ai-sdlc.control-service.service',
      'systemctl --user daemon-reload',
    ]);
    expect(existsSync(unit())).toBe(false);
    expect(controlServiceJobInstalled(env())).toBe(false);
    expect(readRegistry(registry())).toEqual([root]);
  });

  it('keeps the unit when the service cannot be stopped', () => {
    install();
    failing.add('disable');
    expect(() => removeControlServiceJob(mkDeps(), options)).toThrow(/disable --now/);
    expect(existsSync(unit())).toBe(true);
  });

  it('registers nothing without the unit', () => {
    failing.add('show-environment');
    install();
    expect(registerWithService(mkDeps())).toBe(false);
    expect(existsSync(registry())).toBe(false);
  });
});
