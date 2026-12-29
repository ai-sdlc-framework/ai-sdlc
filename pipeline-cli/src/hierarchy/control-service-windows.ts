/**
 * The control service's job on Windows (AISDLC-1849): a Task Scheduler task of the current user,
 * registered from XML with `schtasks`, which needs no administrator rights.
 *
 * - A logon trigger of this user starts it at login; `install` also starts it at once.
 * - A second trigger repeats every minute. With `IgnoreNew` it does nothing while the service runs
 *   and starts it again after it ended or was killed. The task's own restart-on-failure setting
 *   does not cover a process that was killed.
 * - The action is `wscript.exe` (no console) running a JScript file that starts the service with a
 *   hidden window and waits for it.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  controlConfigDir,
  controlServiceLabel,
  controlServiceTaskFile,
  readServiceState,
  serviceStateFilePath,
} from './control-registry.js';
import type { HierarchyDeps } from './types.js';

const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const system32 = (env: HierarchyDeps['env']): string =>
  path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32');
const schtasksExe = (env: HierarchyDeps['env']): string =>
  path.win32.join(system32(env), 'schtasks.exe');

/** `DOMAIN\name` of the current user. */
export function windowsUser(env: HierarchyDeps['env']): string {
  const name = env.USERNAME;
  if (!name) throw new Error('USERNAME is not set: the task needs the account it runs as');
  return env.USERDOMAIN ? `${env.USERDOMAIN}\\${name}` : name;
}

/** Task names are per machine, so the account is part of it. */
export function windowsTaskName(env: HierarchyDeps['env']): string {
  return `${controlServiceLabel(env)}.${(env.USERNAME ?? '').replace(/[^A-Za-z0-9.-]/g, '-')}`;
}

const jobScriptFile = (env: HierarchyDeps['env']): string =>
  path.join(path.dirname(controlServiceTaskFile(env)), `${controlServiceLabel(env)}.job.js`);

/** The JScript file the task runs: it starts the service without a window and waits for it. */
export function renderJobScript(
  env: HierarchyDeps['env'],
  args: string[],
  logPath: string,
): string {
  // cmd expands `%name%` even inside quotes; such a path cannot be passed through it.
  const unsafe = [...args, logPath].find((a) => /["%]/.test(a));
  if (unsafe) throw new Error(`the Windows job cannot run a path with " or %: ${unsafe}`);
  const inner = [
    `set "AI_SDLC_SERVICE_JOB=${controlServiceLabel(env)}" &&`,
    ...args.map((a) => `"${a}"`),
    `>> "${logPath}" 2>&1`,
  ].join(' ');
  const command = `"${path.win32.join(system32(env), 'cmd.exe')}" /d /s /c "${inner}"`;
  return `var shell = new ActiveXObject('WScript.Shell');\r\nWScript.Quit(shell.Run(${JSON.stringify(command)}, 0, true));\r\n`;
}

export function renderTaskXml(env: HierarchyDeps['env'], scriptFile: string, home: string): string {
  const user = xml(windowsUser(env));
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>AI-SDLC control service</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled><UserId>${user}</UserId></LogonTrigger>
    <TimeTrigger>
      <Repetition><Interval>PT1M</Interval></Repetition>
      <StartBoundary>2020-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(path.win32.join(system32(env), 'wscript.exe'))}</Command>
      <Arguments>//B //Nologo //E:JScript "${xml(scriptFile)}"</Arguments>
      <WorkingDirectory>${xml(home)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

/** UTF-16 with a byte order mark: what `schtasks` and `wscript` read without guessing a code page. */
const utf16 = (text: string): Buffer => Buffer.from(`\uFEFF${text}`, 'utf16le');

const readUtf16 = (file: string): string | undefined => {
  try {
    return readFileSync(file, 'utf16le').replace(/^\uFEFF/, '');
  } catch {
    return undefined;
  }
};

/**
 * Ends the job's processes: the command processes that carry the job's marker, with their trees, and
 * the service the state file names when it was left without them.
 */
export function stopScript(env: HierarchyDeps['env'], servicePid: number | undefined): string {
  const marker = `AI_SDLC_SERVICE_JOB=${controlServiceLabel(env)}"`;
  const scriptName = `${controlServiceLabel(env)}.job.js`;
  return [
    '$all = @(Get-CimInstance Win32_Process)',
    `$ids = @($all | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine.Contains('${marker}') -or $_.CommandLine.Contains('${scriptName}')) } | ForEach-Object { $_.ProcessId })`,
    ...(servicePid && Number.isInteger(servicePid)
      ? [
          `$ids += @($all | Where-Object { $_.ProcessId -eq ${servicePid} -and $_.Name -eq 'node.exe' -and $_.CommandLine -like '*control-service*main.js*' } | ForEach-Object { $_.ProcessId })`,
        ]
      : []),
    'foreach ($id in $ids) { & "$env:SystemRoot\\System32\\taskkill.exe" /T /F /PID $id 2>&1 | Out-Null }',
    'exit 0',
  ].join('\n');
}

function stopProcesses(deps: HierarchyDeps, home: string): void {
  const state = readServiceState(serviceStateFilePath(controlConfigDir(deps.env, home)));
  const encoded = Buffer.from(stopScript(deps.env, state?.pid), 'utf16le').toString('base64');
  const powershell = path.win32.join(
    system32(deps.env),
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const r = deps.run(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    cwd: home,
  });
  if (r?.status !== 0) {
    throw new Error(`the running control service could not be stopped:\n${r?.stderr ?? ''}`);
  }
}

const schtasks = (deps: HierarchyDeps, home: string, args: string[]) =>
  deps.run(schtasksExe(deps.env), args, { cwd: home });

/**
 * Keeps the task from starting anything and ends what runs, so that files in use can be replaced.
 * Registering the task again enables it.
 */
export function disableWindowsTask(deps: HierarchyDeps, home: string): void {
  if (!existsSync(controlServiceTaskFile(deps.env))) return;
  schtasks(deps, home, ['/change', '/tn', windowsTaskName(deps.env), '/disable']);
  stopProcesses(deps, home);
}

export interface WindowsJob {
  /** node, the service entry and its arguments. */
  args: string[];
  home: string;
  configDir: string;
  logPath: string;
  /** Whether the files the job runs were just replaced. */
  copied: boolean;
}

/** Register and start the task. @throws when Task Scheduler refuses it. */
export function installWindowsJob(deps: HierarchyDeps, job: WindowsJob): 'installed' | 'unchanged' {
  const name = windowsTaskName(deps.env);
  const scriptFile = jobScriptFile(deps.env);
  const taskFile = controlServiceTaskFile(deps.env);
  const script = renderJobScript(deps.env, job.args, job.logPath);
  const task = renderTaskXml(deps.env, scriptFile, job.home);
  if (
    !job.copied &&
    readUtf16(scriptFile) === script &&
    readUtf16(taskFile) === task &&
    schtasks(deps, job.home, ['/query', '/tn', name])?.status === 0
  ) {
    // Starts it when it does not run; a running task ignores this.
    schtasks(deps, job.home, ['/run', '/tn', name]);
    return 'unchanged';
  }
  disableWindowsTask(deps, job.home);
  mkdirSync(job.configDir, { recursive: true });
  writeFileSync(scriptFile, utf16(script));
  // Takes the final name only once the task exists: the name is what says "installed".
  const pending = `${taskFile}.new`;
  writeFileSync(pending, utf16(task));
  const created = schtasks(deps, job.home, ['/create', '/tn', name, '/xml', pending, '/f']);
  if (created?.status !== 0) {
    rmSync(pending, { force: true });
    throw new Error(
      `schtasks /create failed, the control service job is NOT installed:\n${(created?.stderr ?? '').trim()}`,
    );
  }
  renameSync(pending, taskFile);
  const started = schtasks(deps, job.home, ['/run', '/tn', name]);
  if (started?.status !== 0) {
    deps.log(
      `the task is registered but was not started now: ${(started?.stderr ?? '').trim()}; it starts at the next login`,
    );
  }
  deps.log(`control service job ${name} registered`);
  return 'installed';
}

/** Delete the task, end its processes and delete its files; the registry stays. */
export function removeWindowsJob(deps: HierarchyDeps, home: string): void {
  const name = windowsTaskName(deps.env);
  // Deleted before the processes end, so nothing starts them again.
  const deleted = schtasks(deps, home, ['/delete', '/tn', name, '/f']);
  if (deleted?.status !== 0 && schtasks(deps, home, ['/query', '/tn', name])?.status === 0) {
    throw new Error(`schtasks /delete failed:\n${(deleted?.stderr ?? '').trim()}`);
  }
  stopProcesses(deps, home);
  rmSync(controlServiceTaskFile(deps.env), { force: true });
  rmSync(jobScriptFile(deps.env), { force: true });
}
