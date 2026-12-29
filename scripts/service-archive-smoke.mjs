#!/usr/bin/env node
/**
 * Checks an unpacked service archive (AISDLC-1848), run with the archive's own Node and with no
 * Node, pnpm or checkout on the path: its native modules load, the service starts and answers an
 * authenticated `meta` call. Uses Node built-ins only, so it runs beside no checkout.
 *
 * Usage: <archive>/node/bin/node service-archive-smoke.mjs <unpacked archive folder>
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(process.argv[2] ?? '');
const fail = (message) => {
  console.error(`service archive check failed: ${message}`);
  process.exit(1);
};

const windows = process.platform === 'win32';
for (const program of windows ? ['node.exe', 'pnpm.cmd', 'pnpm.exe'] : ['node', 'pnpm']) {
  const found = (process.env.PATH ?? '')
    .split(path.delimiter)
    .find((d) => d && existsSync(path.join(d, program)));
  if (found) fail(`${program} is on the path (${found})`);
}
const release = JSON.parse(readFileSync(path.join(root, 'service-release.json'), 'utf8'));
const serviceDir = path.join(root, 'control-service');
const fromService = createRequire(path.join(serviceDir, 'package.json'));

// node-pty: load it and run a program in a pseudo-terminal.
const pty = fromService('node-pty');
const output = await new Promise((resolve, reject) => {
  let text = '';
  const [program, args] = windows
    ? [path.join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/c', 'echo pty-ok']]
    : ['/bin/echo', ['pty-ok']];
  const env = windows ? { SystemRoot: process.env.SystemRoot } : {};
  const term = pty.spawn(program, args, { env, cwd: os.tmpdir() });
  term.onData((d) => (text += d));
  term.onExit(() => setTimeout(() => resolve(text), 200));
  setTimeout(() => reject(new Error('the pseudo-terminal did not end')), 10_000).unref();
});
if (!output.includes('pty-ok')) fail(`node-pty ran nothing: ${JSON.stringify(output)}`);
console.log('node-pty: ok');

for (const pkg of ['pipeline-cli/package.json', 'control-service/package.json']) {
  const require = createRequire(path.join(root, pkg));
  // The control service's own copy of pipeline-cli has its dependencies beside its real folder.
  const from = pkg.startsWith('pipeline')
    ? require
    : createRequire(
        realpathSync(
          path.join(root, 'control-service/node_modules/@ai-sdlc/pipeline-cli/package.json'),
        ),
      );
  const Database = from('better-sqlite3');
  new Database(':memory:').close();
}
console.log('better-sqlite3: ok');

const tmp = mkdtempSync(path.join(os.tmpdir(), 'service-smoke-'));
const tokenFile = path.join(tmp, 'token');
const child = spawn(
  path.join(root, 'node', 'bin', windows ? 'node.exe' : 'node'),
  [
    path.join(serviceDir, 'dist', 'main.js'),
    ...['--registry', path.join(tmp, 'projects.json')],
    ...['--port', '0'],
    ...['--token-file', tokenFile],
  ],
  { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HOME: tmp, USERPROFILE: tmp } },
);
const cleanup = () => {
  child.kill();
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {
    // Windows holds the files of a process that is still ending.
  }
};
process.on('exit', cleanup);
setTimeout(() => fail('no answer within 60 s'), 60_000).unref();
child.on('exit', (code) => code && fail(`the service exited with ${code}`));

const port = await new Promise((resolve) => {
  let text = '';
  child.stdout.on('data', (d) => {
    text += d;
    const line = text.split('\n').find((l) => l.includes('"listening"'));
    if (line) resolve(JSON.parse(line).listening.port);
  });
});
const token = readFileSync(tokenFile, 'utf8').trim();
const ws = new WebSocket(`ws://127.0.0.1:${port}`, ['ai-sdlc-control.v1', `token.${token}`]);
const answer = await new Promise((resolve, reject) => {
  ws.onopen = () => ws.send(JSON.stringify({ kind: 'request', id: 1, call: 'meta' }));
  ws.onmessage = (m) => resolve(JSON.parse(m.data));
  ws.onerror = () => reject(new Error('the connection was refused'));
});
if (!answer.ok) fail(`meta answered ${JSON.stringify(answer)}`);
if (answer.result.serviceVersion !== release.version) {
  fail(`meta reports version ${answer.result.serviceVersion}, the archive is ${release.version}`);
}
console.log(`meta: ok (service ${answer.result.serviceVersion})`);
ws.close();
process.exit(0);
