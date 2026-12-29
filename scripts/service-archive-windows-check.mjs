#!/usr/bin/env node
/**
 * Windows check of a release archive (AISDLC-1849), run by the archive's own Node with no Node, pnpm
 * or checkout on the path: the smoke check, then `ai-sdlc-service install` from `cmd` and PowerShell,
 * the registered task, a restart after a kill, a second install, an upgrade over the running service
 * and `remove`. It registers a task for the current user under its own label, for a throwaway runner.
 * Uses Node built-ins only.
 *
 * Usage: <archive>\node\bin\node.exe service-archive-windows-check.mjs <ai-sdlc-service_....zip>
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const archive = path.resolve(process.argv[2] ?? '');
const system32 = path.join(process.env.SystemRoot, 'System32');
const powershell = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const schtasks = path.join(system32, 'schtasks.exe');
const git = (process.env.Path ?? process.env.PATH)
  .split(';')
  .find((d) => d && existsSync(path.join(d, 'git.exe')));

// The long form of the temporary folder: git reports long names, the runner's TEMP is a short one.
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'service-job-')));
const [project, download, newer] = ['project', 'download', 'newer'].map((n) => path.join(base, n));
for (const d of [path.join(project, '.ai-sdlc'), download]) mkdirSync(d, { recursive: true });

const port = await new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
const label = `com.ai-sdlc.control-service.check-${process.pid}`;
const taskName = `${label}.${process.env.USERNAME.replace(/[^A-Za-z0-9.-]/g, '-')}`;
// Windows names are case-blind: the old spelling of Path must not survive beside the new one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^(path|home)$/i.test(k)),
);
env.PATH = [system32, path.dirname(powershell), git].filter(Boolean).join(';');
env.AI_SDLC_SERVICE_LABEL = label;
env.AI_SDLC_SERVICE_PORT = String(port);

const config = path.join(process.env.USERPROFILE, '.config', 'ai-sdlc');
const versions = path.join(process.env.USERPROFILE, '.local', 'share', 'ai-sdlc', 'service');

const launch = (folder, command, shell = 'cmd') => {
  const launcher = path.join(folder, 'ai-sdlc-service.cmd');
  const r =
    shell === 'cmd'
      ? spawnSync(
          path.join(system32, 'cmd.exe'),
          ['/d', '/s', '/c', `""${launcher}" ${command}"`],
          {
            cwd: project,
            env,
            encoding: 'utf8',
            windowsVerbatimArguments: true,
          },
        )
      : spawnSync(
          powershell,
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `& '${launcher}' ${command}; exit $LASTEXITCODE`,
          ],
          { cwd: project, env, encoding: 'utf8' },
        );
  console.log(`[${shell}] ai-sdlc-service ${command}\n${r.stdout}${r.stderr}`);
  if (r.status !== 0) throw new Error(`${command} exited ${r.status}`);
  return r.stdout;
};
const expect = (text, part) => {
  if (!text.includes(part)) throw new Error(`expected "${part}"`);
};
const servicePid = () => {
  try {
    return JSON.parse(readFileSync(path.join(config, 'control-service.json'), 'utf8')).pid;
  } catch {
    return undefined;
  }
};
/** Waits until status says the service answers with all of `parts`. */
async function answering(folder, parts = [], notPid = undefined) {
  const until = Date.now() + 180_000;
  let out = '';
  while (Date.now() < until) {
    out = launch(folder, 'status');
    if (
      out.includes('service: answering') &&
      parts.every((p) => out.includes(p)) &&
      servicePid() !== notPid
    ) {
      break;
    }
    await sleep(3000);
  }
  for (const part of ['job: installed', 'service: answering', 'projects: 1', project, ...parts]) {
    expect(out, part);
  }
  if (servicePid() === notPid) throw new Error(`process ${notPid} was not replaced`);
}
const task = () => spawnSync(schtasks, ['/query', '/tn', taskName, '/xml'], { encoding: 'utf8' });
const leftProcesses = () =>
  execFileSync(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -like '*${label}*' -or $_.CommandLine -like '*\\.local\\share\\ai-sdlc\\service\\*') } | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.CommandLine }`,
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .split('\n')
    .filter(Boolean);

try {
  execFileSync(path.join(git, 'git.exe'), ['init', '-q', project], { env });
  execFileSync(path.join(system32, 'tar.exe'), ['-xf', archive, '-C', download]);
  const unpacked = path.join(download, readdirSync(download)[0]);
  const smoke = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'service-archive-smoke.mjs',
  );
  execFileSync(path.join(unpacked, 'node', 'bin', 'node.exe'), [smoke, unpacked], {
    env,
    stdio: 'inherit',
  });

  launch(unpacked, 'install');
  await answering(unpacked);
  const registered = task();
  if (registered.status !== 0) throw new Error(`the task is not registered: ${registered.stderr}`);
  console.log(registered.stdout);
  expect(registered.stdout, '<LogonTrigger>');
  // Task Scheduler leaves the default run level (least privilege) out of what it returns.
  if (registered.stdout.includes('HighestAvailable'))
    throw new Error('the task asks for elevation');

  const version = JSON.parse(readFileSync(path.join(unpacked, 'service-release.json'), 'utf8'));
  const installed = path.join(versions, version.version);
  // The download goes; a copy stays to make the newer version from.
  cpSync(unpacked, newer, { recursive: true });
  rmSync(download, { recursive: true, force: true });

  const first = servicePid();
  execFileSync(path.join(system32, 'taskkill.exe'), ['/F', '/PID', String(first)]);
  await answering(installed, [], first);
  console.log('restart after a kill: ok');

  const second = servicePid();
  expect(launch(installed, 'status', 'powershell'), 'job: installed');
  launch(installed, 'install');
  launch(installed, 'install');
  await answering(installed);
  if (servicePid() !== second) throw new Error('a second install replaced the running service');
  console.log('install twice: ok');

  const next = '999.0.0';
  writeFileSync(
    path.join(newer, 'service-release.json'),
    JSON.stringify({ ...version, version: next, commit: 'check' }),
  );
  const manifest = path.join(newer, 'control-service', 'package.json');
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  writeFileSync(manifest, JSON.stringify({ ...pkg, version: next }));
  launch(newer, 'install', 'powershell');
  await answering(path.join(versions, next), [`versions: service ${next}`], second);
  console.log('newer version over a running one: ok');

  // The same version with another build replaces files the running service has open.
  writeFileSync(
    path.join(newer, 'service-release.json'),
    JSON.stringify({ ...version, version: next, commit: 'check-2' }),
  );
  const third = servicePid();
  launch(newer, 'install');
  await answering(path.join(versions, next), [], third);
  console.log('another build of the same version: ok');

  launch(path.join(versions, next), 'remove');
  expect(launch(path.join(versions, next), 'status'), 'job: not installed');
  if (task().status === 0) throw new Error('the task is still registered');
  // Longer than the repeat of the trigger: nothing may come back.
  await sleep(75_000);
  const left = leftProcesses();
  if (left.length > 0) throw new Error(`processes left:\n${left.join('\n')}`);
  console.log('windows job check: ok');
} catch (err) {
  const log = path.join(config, 'control-service.log');
  if (existsSync(log)) console.error(readFileSync(log, 'utf8').slice(-4000));
  console.error(
    spawnSync(schtasks, ['/query', '/tn', taskName, '/v', '/fo', 'list'], { encoding: 'utf8' })
      .stdout,
  );
  throw err;
} finally {
  spawnSync(schtasks, ['/delete', '/tn', taskName, '/f']);
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    // Files of a process that is still ending.
  }
}
