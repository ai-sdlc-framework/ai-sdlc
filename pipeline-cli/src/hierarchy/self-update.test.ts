import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { selfUpdateCli } from '../cli/self-update.js';
import { stripGitRedirects } from './git-env.js';
import {
  buildRunning,
  readUpdateState,
  updatePaths,
  updateView,
  versionGap,
} from './self-update-state.js';
import {
  buildOrder,
  requestUpdate,
  runCommand,
  runUpdate,
  type RunCommand,
} from './self-update.js';

let dir: string;
let root: string;
let configDir: string;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: stripGitRedirects(process.env),
  }).trim();

function put(file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function commit(file: string, text: string): string {
  put(file, text);
  git(root, 'add', '--', file);
  git(root, 'commit', '-qm', file);
  return git(root, 'rev-parse', 'HEAD');
}

const PACKAGES: Record<string, [string, string[]]> = {
  'desktop-app': ['@ai-sdlc/desktop-app', ['control-contract']],
  'control-service': ['@ai-sdlc/control-service', ['control-contract', 'pipeline-cli']],
  'control-contract': ['@ai-sdlc/control-contract', []],
  'pipeline-cli': ['@ai-sdlc/pipeline-cli', []],
  other: ['@ai-sdlc/other', []],
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'self-update-'));
  root = path.join(dir, 'repo');
  configDir = path.join(dir, 'config');
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@t.t');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'commit.gpgsign', 'false');
  put('.gitignore', 'dist/\nnode_modules/\ntarget/\n');
  put(
    'pnpm-workspace.yaml',
    `packages:\n${Object.keys(PACKAGES)
      .map((d) => `  - ${d}\n`)
      .join('')}`,
  );
  put('pnpm-lock.yaml', 'lock 1\n');
  for (const [d, [name, deps]] of Object.entries(PACKAGES)) {
    const dependencies = Object.fromEntries(
      deps.map((x) => [PACKAGES[x]![0], 'workspace:*'] as const),
    );
    put(`${d}/package.json`, JSON.stringify({ name, dependencies }));
    put(`${d}/src/index.ts`, `${d} v1\n`);
    put(`${d}/dist/out`, 'running\n');
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'init');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/**
 * git runs for real; `pnpm build` writes the source into `dist/out` and, like the compiler, fails
 * when a dependency's output in the same tree is not of the current source.
 */
function fakeRun(
  opts: { fail?: string; onBuild?: (name: string) => void } = {},
): RunCommand & { calls: string[] } {
  const calls: string[] = [];
  const run = ((program, args, o) => {
    if (program === 'git') {
      git(o.cwd, ...args);
      return { status: 0, output: '' };
    }
    if (args[0] === 'install') {
      calls.push(`install ${o.cwd === root ? 'checkout' : 'side'}`);
      return { status: 0, output: '' };
    }
    const [, name, script] = args;
    calls.push(`${script} ${name}`);
    opts.onBuild?.(name!);
    const [d, [, deps]] = Object.entries(PACKAGES).find(([, v]) => v[0] === name)!;
    for (const dep of deps) {
      const read = (f: string): string =>
        existsSync(path.join(o.cwd, f)) ? readFileSync(path.join(o.cwd, f), 'utf8') : '';
      if (read(`${dep}/dist/out`) !== read(`${dep}/src/index.ts`)) {
        return { status: 2, output: `TS2305: ${dep} is stale` };
      }
    }
    if (opts.fail === name) return { status: 2, output: 'TS1005: broken source' };
    mkdirSync(path.join(o.cwd, d, 'dist'), { recursive: true });
    writeFileSync(
      path.join(o.cwd, d, 'dist', 'out'),
      readFileSync(path.join(o.cwd, d, 'src/index.ts')),
    );
    if (script === 'tauri:build') {
      const bin = path.join(o.cwd, 'desktop-app/src-tauri/target/release');
      mkdirSync(bin, { recursive: true });
      writeFileSync(path.join(bin, 'ai-sdlc-desktop'), `app ${o.env.AI_SDLC_APP_BUILD_STAMP}`);
    }
    return { status: 0, output: 'built' };
  }) as RunCommand & { calls: string[] };
  run.calls = calls;
  return run;
}

const out = (d: string): string => readFileSync(path.join(root, d, 'dist', 'out'), 'utf8');

function request(from: string, to: string, started: string[] = []) {
  return requestUpdate({ root, from, to }, { configDir, startWorker: (r) => void started.push(r) });
}

describe('requestUpdate', () => {
  it('starts one build for a change of a source of the service, the app or a package they use', () => {
    for (const d of ['control-service', 'desktop-app', 'control-contract', 'pipeline-cli']) {
      const from = git(root, 'rev-parse', 'HEAD');
      const started: string[] = [];
      expect(request(from, commit(`${d}/src/index.ts`, `${d} v2\n`), started)).toBe('started');
      expect(started).toEqual([root]);
    }
  });

  it('starts none for a change that alters no build', () => {
    const from = git(root, 'rev-parse', 'HEAD');
    commit('other/src/index.ts', 'x\n');
    commit('control-service/README.md', 'x\n');
    const to = commit('pipeline-cli/src/a.test.ts', 'x\n');
    const started: string[] = [];
    expect(request(from, to, started)).toBe('unchanged');
    expect(started).toEqual([]);
  });

  it('does nothing when switched off, and builds again when switched on', () => {
    const from = git(root, 'rev-parse', 'HEAD');
    const to = commit('control-service/src/index.ts', 'v2\n');
    const lines: string[] = [];
    selfUpdateCli(['off'], 'x', (l) => lines.push(l), { configDir });
    expect(request(from, to)).toBe('off');
    selfUpdateCli(['on'], 'x', (l) => lines.push(l), { configDir });
    expect(request(from, to)).toBe('started');
    expect(lines).toEqual(['automatic rebuild is off', 'automatic rebuild is on']);
  });

  it('never builds outside a checkout of this repository, or where nothing was built', () => {
    const from = git(root, 'rev-parse', 'HEAD');
    const to = commit('control-service/src/index.ts', 'v2\n');
    rmSync(path.join(root, 'control-service/dist'), { recursive: true });
    expect(request(from, to)).toBe('nothing-built');
    rmSync(path.join(root, 'desktop-app'), { recursive: true });
    expect(buildOrder(root)).toEqual([]);
    expect(request(from, to)).toBe('not-this-repository');
    expect(request(from, to)).toBe('not-this-repository');
    expect(buildOrder(dir)).toEqual([]);
  });

  it('orders this repository so that each package follows what it uses', () => {
    const repo = fileURLToPath(new URL('../../..', import.meta.url));
    const names = buildOrder(repo).map((p) => p.name.replace('@ai-sdlc/', ''));
    for (const [first, then] of [
      ['reference', 'pipeline-cli'],
      ['pipeline-cli', 'control-service'],
      ['control-contract', 'control-service'],
      ['control-contract', 'desktop-app'],
    ]) {
      expect(names.indexOf(first!)).toBeGreaterThanOrEqual(0);
      expect(names.indexOf(first!)).toBeLessThan(names.indexOf(then!));
    }
  });

  it('returns at once and starts the worker as a process of its own', async () => {
    const from = git(root, 'rev-parse', 'HEAD');
    const to = commit('control-service/src/index.ts', 'v2\n');
    const marker = path.join(dir, 'started');
    const script = path.join(dir, 'worker.cjs');
    writeFileSync(
      script,
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' '))`,
    );
    const lines: string[] = [];
    const argv = ['request', '--root', root, '--from', from, '--to', to];
    selfUpdateCli(argv, script, (l) => lines.push(l), { configDir });
    expect(lines).toEqual(['self-update: started']);
    await expect.poll(() => existsSync(marker), { timeout: 30_000 }).toBe(true);
    expect(readFileSync(marker, 'utf8')).toBe(`run --root ${root}`);
  });

  it('runs a build command and returns its status and output', () => {
    const r = runCommand(process.execPath, ['-e', 'console.log("out"); process.exit(3)'], {
      cwd: dir,
      env: process.env,
    });
    expect(r.status).toBe(3);
    expect(r.output).toContain('out');
  });

  it('refuses an incomplete command line', () => {
    expect(selfUpdateCli(['request', '--root', root], 'x', () => undefined, { configDir })).toBe(2);
  });
});

function syncAndBuild(file: string, text: string, run: RunCommand): void {
  const from = git(root, 'rev-parse', 'HEAD');
  request(from, commit(file, text));
  runUpdate(root, { configDir, run });
}

describe('runUpdate', () => {
  it('builds in dependency order and replaces the output; a stale contract build fails nothing', () => {
    put('control-contract/dist/out', 'old contract\n');
    const run = fakeRun();
    syncAndBuild('control-service/src/index.ts', 'service v2\n', run);
    expect(readUpdateState(configDir)?.lastBuild?.status).toBe('ok');
    expect(out('control-service')).toBe('service v2\n');
    expect(out('control-contract')).toBe('control-contract v1\n');
    expect(run.calls.indexOf('build @ai-sdlc/control-contract')).toBeLessThan(
      run.calls.indexOf('build @ai-sdlc/control-service'),
    );
    expect(run.calls).not.toContain('build @ai-sdlc/other');
  });

  it('then builds only the changed package and what depends on it', () => {
    syncAndBuild('control-service/src/index.ts', 'service v2\n', fakeRun());
    const run = fakeRun();
    syncAndBuild('pipeline-cli/src/index.ts', 'cli v2\n', run);
    expect(run.calls).toEqual([
      'install side',
      'build @ai-sdlc/pipeline-cli',
      'build @ai-sdlc/control-service',
    ]);
    expect(out('pipeline-cli')).toBe('cli v2\n');
  });

  it('installs the dependencies of the checkout only when the lockfile moved', () => {
    syncAndBuild('control-service/src/index.ts', 'service v2\n', fakeRun());
    commit('pnpm-lock.yaml', 'lock 2\n');
    const run = fakeRun();
    syncAndBuild('control-service/src/index.ts', 'service v3\n', run);
    expect(run.calls).toContain('install checkout');
  });

  it('puts a new app binary in place with the stamp it was built with', () => {
    put('desktop-app/src-tauri/target/release/ai-sdlc-desktop', 'old app');
    const run = fakeRun();
    syncAndBuild('desktop-app/src/index.ts', 'app v2\n', run);
    const stamp = readUpdateState(configDir)?.appBuildStamp;
    expect(run.calls).toContain('tauri:build @ai-sdlc/desktop-app');
    expect(
      readFileSync(path.join(root, 'desktop-app/src-tauri/target/release/ai-sdlc-desktop'), 'utf8'),
    ).toBe(`app ${stamp}`);
  });

  it('leaves the running files unchanged when a build fails, and records the error', () => {
    syncAndBuild(
      'control-contract/src/index.ts',
      'contract v2\n',
      fakeRun({ fail: '@ai-sdlc/control-service' }),
    );
    for (const d of Object.keys(PACKAGES)) expect(out(d)).toBe('running\n');
    const view = updateView(configDir, {});
    expect(view.build.status).toBe('failed');
    expect(view.build.error).toContain('TS1005: broken source');
    expect(buildRunning(configDir)).toBe(false);
  });

  it('records a failure when a request cannot read the checkout', () => {
    mkdirSync(updatePaths(configDir).dir, { recursive: true });
    writeFileSync(updatePaths(configDir).pending, 'x');
    rmSync(path.join(root, '.git'), { recursive: true });
    runUpdate(root, { configDir, run: fakeRun() });
    expect(readUpdateState(configDir)?.lastBuild?.error).toContain('cannot read HEAD');
  });

  it('runs exactly one more build for two syncs during a build', () => {
    const outcomes: string[] = [];
    let synced = false;
    const run = fakeRun({
      onBuild: (name) => {
        if (synced || name !== '@ai-sdlc/control-service') return;
        synced = true;
        expect(updateView(configDir, {}).build.status).toBe('building');
        expect(runUpdate(root, { configDir, run })).toBe(0);
        for (const v of ['v3', 'v4']) {
          const from = git(root, 'rev-parse', 'HEAD');
          outcomes.push(request(from, commit('control-service/src/index.ts', `${v}\n`)));
        }
      },
    });
    const from = git(root, 'rev-parse', 'HEAD');
    request(from, commit('control-service/src/index.ts', 'v2\n'));
    expect(runUpdate(root, { configDir, run })).toBe(2);
    expect(outcomes).toEqual(['queued', 'queued']);
    expect(out('control-service')).toBe('v4\n');
  });

  it('takes over the lock of a worker that is gone', () => {
    mkdirSync(updatePaths(configDir).dir, { recursive: true });
    writeFileSync(updatePaths(configDir).lock, '999999999');
    writeFileSync(updatePaths(configDir).pending, 'x');
    expect(
      selfUpdateCli(['run', '--root', root], 'x', undefined, { configDir, run: fakeRun() }),
    ).toBe(0);
    expect(readUpdateState(configDir)?.lastBuild?.status).toBe('ok');
  });
});

describe('versionGap', () => {
  it('is behind only for a change of a source of the service', () => {
    const running = git(root, 'rev-parse', 'HEAD');
    commit('desktop-app/src/index.ts', 'x\n');
    expect(versionGap(root, running)?.behind).toBe(false);
    commit('pipeline-cli/src/index.ts', 'x\n');
    const gap = versionGap(root, running);
    expect(gap).toMatchObject({ behind: true, main: git(root, 'rev-parse', 'HEAD') });
    expect(gap?.since).toBeDefined();
    expect(versionGap(dir, running)).toBeUndefined();
  });

  it('says a newer build waits when the output is not the running one', () => {
    put(
      'control-service/dist/build-info.json',
      JSON.stringify({ commit: 'b', builtAt: '2026-01-02' }),
    );
    const view = updateView(configDir, { checkout: root, commit: 'a', builtAt: '2026-01-01' });
    expect(view.newerBuildWaiting).toBe(true);
    expect(updateView(configDir, { checkout: root }).main).toBe(git(root, 'rev-parse', 'HEAD'));
  });
});
