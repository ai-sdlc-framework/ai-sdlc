#!/usr/bin/env node
/**
 * Linux check of `ai-sdlc-service install|status|remove` from a release archive against the real
 * systemd user manager (AISDLC-1850). The manager reads units from the account's real home folder
 * and the check restarts it, so it runs on a throwaway CI machine only. Uses Node built-ins only.
 *
 * Usage: node service-archive-linux-check.mjs <ai-sdlc-service_..._linux-x64.tar.gz>
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

if (!process.env.GITHUB_ACTIONS) throw new Error('runs on a CI machine only: nothing was run');

const archive = path.resolve(process.argv[2] ?? '');
const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'service-job-')));
const [project, download] = ['project', 'download'].map((n) => path.join(base, n));
for (const d of [path.join(project, '.ai-sdlc'), download]) mkdirSync(d, { recursive: true });

const uid = process.getuid();
const home = os.homedir();
const label = 'com.ai-sdlc.control-service';
const name = `${label}.service`;
const unit = path.join(home, '.config', 'systemd', 'user', name);
const bare = { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
const env = { ...bare, XDG_RUNTIME_DIR: `/run/user/${uid}` };

const sh = (cmd, args, e = env) => {
  const r = spawnSync(cmd, args, { cwd: project, env: e, encoding: 'utf8' });
  console.log(`$ ${path.basename(cmd)} ${args.join(' ')}\n${r.stdout}${r.stderr}`);
  return r;
};
const run = (launcher, command, e = env) => {
  const r = sh(launcher, [command], e);
  if (r.status !== 0) throw new Error(`${command} exited ${r.status}`);
  return r.stdout;
};
const expect = (text, part) => {
  if (!text.includes(part)) throw new Error(`expected "${part}"`);
};
const mainPid = () =>
  Number(sh('systemctl', ['--user', 'show', '-p', 'MainPID', '--value', name]).stdout);
async function answering(launcher) {
  let out = '';
  for (let i = 0; i < 60; i++) {
    out = run(launcher, 'status');
    if (out.includes('service: answering')) break;
    await sleep(1000);
  }
  for (const part of ['job: installed', 'service: answering', 'projects: 1', project]) {
    expect(out, part);
  }
}

try {
  execFileSync('git', ['init', '-q', project], { env });
  execFileSync('tar', ['-xzf', archive, '-C', download]);
  const unpacked = path.join(download, readdirSync(download)[0]);
  const launcher = path.join(unpacked, 'ai-sdlc-service');

  // A runner image can have lingering on for its account. It is left alone (changing it makes logind
  // stop the manager under the check); turning it on would create or touch the marker file.
  const marker = `/var/lib/systemd/linger/${os.userInfo().username}`;
  const lingering = () => (existsSync(marker) ? `on since ${statSync(marker).mtimeMs}` : 'off');
  const lingerBefore = lingering();

  console.log('== without a user manager');
  expect(run(launcher, 'install', bare), 'nothing was installed');
  if (existsSync(unit)) throw new Error('a unit was written without a user manager');

  console.log('== start the user manager, as a login does');
  execFileSync('sudo', ['systemctl', 'start', `user@${uid}.service`]);

  console.log('== install');
  run(launcher, 'install');
  await answering(launcher);
  rmSync(download, { recursive: true, force: true });
  const versions = path.join(home, '.local', 'share', 'ai-sdlc', 'service');
  const installed = path.join(versions, readdirSync(versions)[0], 'ai-sdlc-service');

  console.log('== second install');
  const before = mainPid();
  expect(run(installed, 'install'), 'is unchanged');
  if (mainPid() !== before) throw new Error('a second install restarted the service');

  console.log('== killed');
  process.kill(before, 'SIGKILL');
  await sleep(5000);
  await answering(installed);
  if ([0, before].includes(mainPid())) throw new Error('no new process after the kill');

  console.log('== new login session: the user manager ends and starts again');
  const old = mainPid();
  execFileSync('sudo', ['systemctl', 'stop', `user@${uid}.service`]);
  expect(run(installed, 'status', bare), 'service: not answering');
  execFileSync('sudo', ['systemctl', 'start', `user@${uid}.service`]);
  // Nothing here starts the service: the enabled unit does.
  await answering(installed);
  if (mainPid() === old) throw new Error('the same process survived the session');
  expect(sh('systemctl', ['--user', 'is-enabled', name]).stdout, 'enabled');
  console.log(`lingering: before ${lingerBefore}, after ${lingering()}`);
  if (lingering() !== lingerBefore) throw new Error('lingering was changed');

  console.log('== remove');
  const last = mainPid();
  run(installed, 'remove');
  expect(run(installed, 'status'), 'job: not installed');
  await sleep(2000);
  if (existsSync(unit)) throw new Error('the unit is still there');
  if (sh('systemctl', ['--user', 'is-active', name]).status === 0) throw new Error('still active');
  if (existsSync(`/proc/${last}`)) throw new Error('the process is still there');
  if (sh('pgrep', ['-af', 'control-service/dist/main.js']).status === 0) {
    throw new Error('a service process is left');
  }
  console.log('job check: ok');
} catch (err) {
  const log = path.join(home, '.config', 'ai-sdlc', 'control-service.log');
  if (existsSync(log)) console.error(readFileSync(log, 'utf8').slice(-4000));
  sh('journalctl', ['--user', '-u', name, '-n', '50', '--no-pager']);
  throw err;
} finally {
  sh('systemctl', ['--user', 'disable', '--now', name]);
  rmSync(unit, { force: true });
  rmSync(base, { recursive: true, force: true });
}
