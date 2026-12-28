#!/usr/bin/env node
/**
 * macOS check of `ai-sdlc-service install|status|remove` from a release archive (AISDLC-1848). It
 * uses its own home folder, job label and port, so an installed service is not touched. Uses Node
 * built-ins only.
 *
 * Usage: node service-archive-job-check.mjs <ai-sdlc-service_..._macos-....tar.gz>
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
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const archive = path.resolve(process.argv[2] ?? '');
const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'service-job-')));
const [home, project, download] = ['home', 'project', 'download'].map((n) => path.join(base, n));
for (const d of [home, path.join(project, '.ai-sdlc'), download]) mkdirSync(d, { recursive: true });

const port = await new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
const label = `com.ai-sdlc.control-service.check-${process.pid}`;
const domain = `gui/${process.getuid()}/${label}`;
const env = {
  HOME: home,
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  AI_SDLC_SERVICE_LABEL: label,
  AI_SDLC_SERVICE_PORT: String(port),
};

const run = (launcher, command) => {
  const r = spawnSync(launcher, [command], { cwd: project, env, encoding: 'utf8' });
  console.log(`$ ai-sdlc-service ${command}\n${r.stdout}${r.stderr}`);
  if (r.status !== 0) throw new Error(`${command} exited ${r.status}`);
  return r.stdout;
};
const expect = (text, part) => {
  if (!text.includes(part)) throw new Error(`expected "${part}"`);
};
async function answering(launcher) {
  let out = '';
  for (let i = 0; i < 60; i++) {
    out = run(launcher, 'status');
    if (out.includes('service: answering')) break;
    await sleep(1000);
  }
  expect(out, 'job: installed');
  expect(out, 'service: answering');
  expect(out, 'projects: 1');
  expect(out, project);
}

try {
  execFileSync('git', ['init', '-q', project], { env });
  execFileSync('tar', ['-xzf', archive, '-C', download]);
  const unpacked = path.join(download, readdirSync(download)[0]);
  // Refuse before anything touches launchd: an archive that ignores the label would replace the
  // installed service of whoever runs this.
  const registry = path.join(unpacked, 'pipeline-cli/dist/hierarchy/control-registry.js');
  const used = execFileSync(
    path.join(unpacked, 'node/bin/node'),
    [
      '--input-type=module',
      '-e',
      `import * as r from ${JSON.stringify(pathToFileURL(registry).href)};
       process.stdout.write(r.controlServiceLabel?.(process.env) ?? '');`,
    ],
    { env, encoding: 'utf8' },
  );
  if (used !== label)
    throw new Error('this archive ignores AI_SDLC_SERVICE_LABEL: nothing was run');
  run(path.join(unpacked, 'ai-sdlc-service'), 'install');
  await answering(path.join(unpacked, 'ai-sdlc-service'));

  rmSync(download, { recursive: true, force: true });
  const versions = path.join(home, '.local', 'share', 'ai-sdlc', 'service');
  const installed = path.join(versions, readdirSync(versions)[0], 'ai-sdlc-service');
  // Restarted after the download is gone: it runs from the installed copy alone.
  execFileSync('launchctl', ['kickstart', '-k', domain]);
  await sleep(2000);
  await answering(installed);

  run(installed, 'remove');
  expect(run(installed, 'status'), 'job: not installed');
  await sleep(1000);
  if (spawnSync('launchctl', ['print', domain]).status === 0) throw new Error('job still loaded');
  console.log('job check: ok');
} catch (err) {
  const log = path.join(home, '.config', 'ai-sdlc', 'control-service.log');
  if (existsSync(log)) console.error(readFileSync(log, 'utf8').slice(-4000));
  throw err;
} finally {
  spawnSync('launchctl', ['bootout', domain]);
  rmSync(base, { recursive: true, force: true });
}
