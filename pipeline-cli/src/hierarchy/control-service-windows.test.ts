/** AISDLC-1849: `service install|remove` as a Windows scheduled task, with `schtasks` stood in. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  controlConfigDir,
  controlServiceJobInstalled,
  controlServiceTaskFile,
  serviceStateFilePath,
  userHome,
  writeServiceState,
} from './control-registry.js';
import { installControlServiceJob, removeControlServiceJob } from './control-service-job.js';
import {
  renderJobScript,
  renderTaskXml,
  stopScript,
  windowsTaskName,
  windowsUser,
} from './control-service-windows.js';
import { SERVICE_RELEASE_FILE, findServiceRelease, serviceDataDir } from './service-release.js';
import type { HierarchyDeps } from './types.js';

let root: string;
let home: string;
let calls: string[][];
let logs: string[];
let registered: boolean;
let refuse: string[];

const env = (): Record<string, string> => ({
  HOME: home,
  USERPROFILE: home,
  USERNAME: 'dom user',
  USERDOMAIN: 'BOX',
  SystemRoot: 'C:\\Windows',
});

const mkDeps = (): HierarchyDeps =>
  ({
    boardDir: path.join(root, 'board'),
    cwd: root,
    env: env(),
    log: (l: string) => logs.push(l),
    run: (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      const verb = cmd.endsWith('schtasks.exe') ? args[0]! : 'powershell';
      if (refuse.includes(verb)) return { status: 1, stdout: '', stderr: 'denied' };
      if (verb === '/create') registered = true;
      if (verb === '/delete') registered = false;
      if (verb === '/query') return { status: registered ? 0 : 1, stdout: '', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    },
  }) as unknown as HierarchyDeps;

const verbs = (): string[] =>
  calls.map((c) => (c[0]!.endsWith('schtasks.exe') ? c[1]! : 'powershell'));
const options = {
  platform: 'win32' as const,
  resolveMain: () => '/pkg/dist/main.js',
  findRelease: () => undefined,
};
const install = () => installControlServiceJob(mkDeps(), options);
const jobFile = (): string =>
  path.join(controlConfigDir(env(), home), 'com.ai-sdlc.control-service.job.js');
const read = (file: string): string => readFileSync(file, 'utf16le');

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ctl-win-'));
  home = path.join(root, 'home');
  mkdirSync(home, { recursive: true });
  calls = [];
  logs = [];
  registered = false;
  refuse = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the task', () => {
  it('starts at login of this user, repeats every minute and asks for no elevation', () => {
    const xml = renderTaskXml(env(), 'C:\\a & b\\job.js', 'C:\\Users\\u');
    expect(xml).toContain('<LogonTrigger><Enabled>true</Enabled><UserId>BOX\\dom user</UserId>');
    expect(xml).toContain('<Interval>PT1M</Interval>');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>');
    expect(xml).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>');
    expect(xml).toContain('C:\\Windows\\System32\\wscript.exe');
    expect(xml).toContain('"C:\\a &amp; b\\job.js"');
  });

  it('runs the service hidden, with its job named and its output in the log', () => {
    const script = renderJobScript(env(), ['C:\\n o\\node.exe', 'C:\\m.js'], 'C:\\l.log');
    expect(script).toContain(', 0, true)');
    const command = JSON.parse(/shell\.Run\((".*"), 0, true\)/.exec(script)![1]!) as string;
    expect(command).toBe(
      '"C:\\Windows\\System32\\cmd.exe" /d /s /c "set "AI_SDLC_SERVICE_JOB=com.ai-sdlc.control-service" && "C:\\n o\\node.exe" "C:\\m.js" >> "C:\\l.log" 2>&1"',
    );
    expect(() => renderJobScript(env(), ['C:\\50%\\node.exe'], 'C:\\l')).toThrow(/cannot run/);
  });

  it('names the account, with or without a domain', () => {
    expect(windowsTaskName(env())).toBe('com.ai-sdlc.control-service.dom-user');
    expect(windowsUser({ USERNAME: 'u' })).toBe('u');
    expect(() => windowsUser({})).toThrow(/USERNAME/);
  });

  it('stops the processes of the job, and the service the state names', () => {
    expect(stopScript(env(), 42)).toContain('$_.ProcessId -eq 42');
    expect(stopScript(env(), undefined)).not.toContain('$_.ProcessId -eq');
    expect(stopScript(env(), 42)).toContain('AI_SDLC_SERVICE_JOB=com.ai-sdlc.control-service"');
  });
});

describe('service install and remove on Windows', () => {
  it('takes the profile folder as home, not the HOME of a shell', () => {
    expect(userHome({ HOME: '/c/Users/x', USERPROFILE: home }, 'win32')).toBe(home);
    expect(userHome({ HOME: '/h', USERPROFILE: home }, 'linux')).toBe('/h');
  });

  it('registers, starts and marks the job installed', () => {
    expect(install()).toBe('installed');
    expect(verbs()).toEqual(['/create', '/run']);
    expect(read(jobFile())).toContain('/pkg/dist/main.js');
    expect(read(controlServiceTaskFile(env()))).toContain('<LogonTrigger>');
    expect(controlServiceJobInstalled(env())).toBe(true);
  });

  it('is unchanged the second time', () => {
    install();
    calls = [];
    expect(install()).toBe('unchanged');
    expect(verbs()).toEqual(['/query', '/run']);
  });

  it('stops the running service before it registers a changed job', () => {
    install();
    writeServiceState(serviceStateFilePath(controlConfigDir(env(), home)), {
      pid: 42,
      port: 1,
      serviceVersion: 'a',
      contractVersion: 'b',
      startedAt: 'c',
    });
    calls = [];
    expect(
      installControlServiceJob(mkDeps(), { ...options, resolveMain: () => '/new/main.js' }),
    ).toBe('installed');
    expect(verbs()).toEqual(['/change', 'powershell', '/create', '/run']);
  });

  it('leaves no job behind when the task is refused', () => {
    refuse = ['/create'];
    expect(install).toThrow(/NOT installed/);
    expect(controlServiceJobInstalled(env())).toBe(false);
    expect(existsSync(`${controlServiceTaskFile(env())}.new`)).toBe(false);
  });

  it('keeps the job when it cannot be started now', () => {
    refuse = ['/run'];
    expect(install()).toBe('installed');
    expect(logs.join('\n')).toContain('next login');
  });

  it('remove deletes the task first, then ends the processes and the files', () => {
    install();
    calls = [];
    expect(removeControlServiceJob(mkDeps(), options)).toBe(true);
    expect(verbs()).toEqual(['/delete', 'powershell']);
    expect(existsSync(jobFile())).toBe(false);
    expect(controlServiceJobInstalled(env())).toBe(false);
    expect(removeControlServiceJob(mkDeps(), options)).toBe(false);
  });

  it('remove fails when the task stays or its processes cannot be ended', () => {
    install();
    refuse = ['/delete'];
    expect(() => removeControlServiceJob(mkDeps(), options)).toThrow(/delete failed/);
    refuse = ['powershell'];
    expect(() => removeControlServiceJob(mkDeps(), options)).toThrow(/could not be stopped/);
    expect(controlServiceJobInstalled(env())).toBe(true);
  });

  it('installs from an archive with node.exe, and stops the service before replacing files', () => {
    const download = path.join(root, 'download');
    const unpack = (commit: string): void => {
      mkdirSync(path.join(download, 'control-service', 'dist'), { recursive: true });
      writeFileSync(
        path.join(download, SERVICE_RELEASE_FILE),
        JSON.stringify({ version: '1.2.3', platform: 'windows-x64', commit }),
      );
    };
    const fromArchive = () =>
      installControlServiceJob(mkDeps(), {
        platform: 'win32',
        findRelease: () => findServiceRelease(download),
      });
    unpack('c1');
    expect(fromArchive()).toBe('installed');
    const installed = path.join(serviceDataDir(env(), home), '1.2.3');
    expect(read(jobFile())).toContain('node.exe');
    expect(logs.join('\n')).toContain(path.join(installed, 'ai-sdlc-service.cmd'));
    unpack('c2');
    calls = [];
    expect(fromArchive()).toBe('installed');
    expect(verbs().slice(0, 2)).toEqual(['/change', 'powershell']);
    expect(verbs()).toContain('/create');
  });
});
