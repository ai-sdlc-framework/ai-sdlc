// The built app served to a normal browser against a seeded throwaway project (AISDLC-1856), for
// an agent that uses it like an operator (`operator-agent-prompt.md`). The control service, its
// token, its tmux socket and HOME are all the sandbox's own; programs the app could start are
// stubbed. Needs `pnpm build` and `tmux`. Runs until Ctrl-C or SIGTERM.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, runnerImport } from 'vite';
import { startSandbox } from './typing-sandbox.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
/** Programs the app or its service may start that would reach the person who runs this. */
const STUBBED = ['claude', 'codex', 'opencode', 'gh', 'code', 'cursor', 'open', 'osascript'];

/** Stands in for the Tauri core. Served as a file: the page's CSP refuses inline scripts. */
const coreStub = (token, port) => `(() => {
  const invoke = async (command) => {
    if (command === 'read_token') return ${JSON.stringify(token)};
    if (command === 'restart_app') location.reload();
    return null;
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 0,
    invoke,
  };
  // The app connects to a fixed port; here every socket goes to the sandbox's service only.
  const Real = WebSocket;
  window.WebSocket = class extends Real {
    constructor(url, protocols) {
      const to = new URL(url);
      to.hostname = '127.0.0.1';
      to.port = '${port}';
      super(to.href, protocols);
    }
  };
})();
`;

/** Fixed figures: the sampler would otherwise list the processes of the real machine. */
const SAMPLER = {
  platform: process.platform,
  // One made-up process: an empty listing shows as an error in Resources.
  list: async () => ({ stdout: '1 0 1024 0:01.00 /sbin/init\n' }),
  host: async () => ({
    load: [1, 1, 1],
    cores: 8,
    busy: 0,
    total: 0,
    memBytes: 16 * 1024 ** 3,
    availBytes: 8 * 1024 ** 3,
    swapBytes: 0,
    upSec: 3600,
  }),
  diskFree: async () => 100 * 1024 ** 3,
};
const WARNINGS = {
  platform: process.platform,
  diskFreePercent: async () => 50,
  launchJobs: async () => [],
  lastRun: () => undefined,
};

/** Sets the environment the sandbox's programs inherit; returns how to undo it. */
function isolate(dir) {
  const before = { ...process.env };
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  for (const name of STUBBED) {
    writeFileSync(
      join(bin, name),
      '#!/bin/sh\necho "not available in the seeded app" >&2\nexit 1\n',
    );
    chmodSync(join(bin, name), 0o755);
  }
  for (const key of Object.keys(process.env)) {
    if (/^(AI_SDLC_|CLAUDE|ANTHROPIC_|GH_|GITHUB_|ARTIFACTS_DIR$)/.test(key)) {
      delete process.env[key];
    }
  }
  process.env.HOME = dir;
  process.env.SHELL = '/bin/sh';
  process.env.PATH = `${bin}${delimiter}${before.PATH}`;
  return () => {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  };
}

async function serve(dist, core, port) {
  const index = readFileSync(join(dist, 'index.html'), 'utf8').replace(
    '<head>',
    '<head>\n    <script src="/__core.js"></script>',
  );
  const server = createServer((req, res) => {
    // The token is in `/__core.js`: a page of another host name that resolves here gets nothing.
    const own = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== own) return res.writeHead(403).end();
    const path = new URL(req.url, `http://${own}`).pathname;
    // Any site can load a script from loopback with the right Host; only our page may get this one.
    if (path === '/__core.js' && req.headers['sec-fetch-site'] !== 'same-origin') {
      return res.writeHead(403).end();
    }
    const send = (type, body) =>
      res
        .writeHead(200, {
          'content-type': type,
          'cross-origin-resource-policy': 'same-origin',
          // A framed app could be clicked by the page around it.
          'x-frame-options': 'DENY',
        })
        .end(body);
    if (path === '/') return send(TYPES['.html'], index);
    if (path === '/__core.js') return send(TYPES['.js'], core);
    try {
      return send(
        TYPES[extname(path)] ?? 'application/octet-stream',
        readFileSync(join(dist, path)),
      );
    } catch {
      return res.writeHead(404).end();
    }
  });
  await new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done));
  return server;
}

/** Builds, seeds and serves the app. `port` 0 picks a free one. */
export async function startSeededApp({ port = 0 } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seeded-app-')));
  let restore;
  let sandbox;
  let server;
  const close = async () => {
    server?.closeAllConnections();
    server?.close();
    await sandbox?.close();
    restore?.();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const dist = join(dir, 'dist');
    await build({ root: ROOT, logLevel: 'silent', build: { outDir: dist, emptyOutDir: true } });
    restore = isolate(dir);
    sandbox = await startSandbox({
      service: {
        launch: async () => ({ ok: false, reason: 'not available in the seeded app' }),
        sampler: { system: SAMPLER },
        warnings: WARNINGS,
      },
    });
    // The seed of the layout check is TypeScript; vite loads it.
    const { module } = await runnerImport(join(ROOT, 'e2e', '__test-helpers', 'seed.ts'));
    await module.seed(sandbox);
    server = await serve(dist, coreStub(sandbox.service.token, sandbox.service.address.port), port);
    return { url: `http://127.0.0.1:${server.address().port}/`, sandbox, close };
  } catch (e) {
    await close();
    throw e;
  }
}

async function main() {
  const at = process.argv.indexOf('--port');
  let started;
  let stopping = false;
  // Before the start: a stop during it waits for it to finish, then removes what it made.
  const stop = () => {
    if (stopping) return;
    stopping = true;
    started.then((app) => app.close()).then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  started = startSeededApp({ port: at < 0 ? 0 : Number(process.argv[at + 1]) });
  const app = await started;
  if (stopping) return;
  const { sandbox } = app;
  console.log(
    JSON.stringify({
      url: app.url,
      dir: sandbox.dir,
      servicePort: sandbox.service.address.port,
      tmuxSocket: join(sandbox.dir, 'tmux', `tmux-${process.getuid()}`, 'default'),
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
