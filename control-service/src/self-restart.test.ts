import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTROL_SERVICE_LABEL } from '@ai-sdlc/pipeline-cli/control-registry';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { exitOnNewBuild } from './self-restart.js';

let dir: string;
let infoFile: string;
const build = (builtAt: string): void =>
  writeFileSync(infoFile, JSON.stringify({ commit: 'c', builtAt }));

beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(path.join(tmpdir(), 'self-restart-'));
  infoFile = path.join(dir, 'build-info.json');
  build('1');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe('exitOnNewBuild', () => {
  it('under the launchd job, exits once the build is replaced and the writes are done', async () => {
    let done: () => void = () => undefined;
    const drain = vi.fn(() => new Promise<void>((r) => (done = r)));
    const exit = vi.fn();
    exitOnNewBuild({
      infoFile,
      drain,
      exit,
      intervalMs: 10,
      env: { XPC_SERVICE_NAME: CONTROL_SERVICE_LABEL },
    });
    await vi.advanceTimersByTimeAsync(30);
    // The output is missing while it is swapped.
    rmSync(infoFile);
    await vi.advanceTimersByTimeAsync(30);
    expect(drain).not.toHaveBeenCalled();
    build('2');
    await vi.advanceTimersByTimeAsync(30);
    expect(drain).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
    done();
    await vi.advanceTimersByTimeAsync(0);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('keeps running without the job, and after the watch is ended', async () => {
    const drain = vi.fn(async () => undefined);
    exitOnNewBuild({ infoFile, drain, exit: vi.fn(), intervalMs: 10, env: {} })();
    const stop = exitOnNewBuild({
      infoFile,
      drain,
      exit: vi.fn(),
      intervalMs: 10,
      env: { XPC_SERVICE_NAME: CONTROL_SERVICE_LABEL },
    });
    stop();
    build('2');
    await vi.advanceTimersByTimeAsync(50);
    expect(drain).not.toHaveBeenCalled();
  });
});

describe('the built service under the job', () => {
  const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
  const INFO = fileURLToPath(new URL('../dist/build-info.json', import.meta.url));

  it('ends when its build is replaced, and the next start watches the new one', async () => {
    vi.useRealTimers();
    const saved = existsSync(INFO) ? readFileSync(INFO) : undefined;
    const fx = createFixture();
    const replace = (builtAt: string): void =>
      writeFileSync(INFO, JSON.stringify({ commit: builtAt, builtAt }));
    // What launchd does with a job it keeps alive: start the same program again.
    const start = async () => {
      const child = spawn(
        process.execPath,
        [MAIN, '--project', fx.root, '--port', '0', '--token-file', fx.tokenFile],
        {
          env: {
            PATH: process.env.PATH,
            HOME: fx.home,
            AI_SDLC_LOG_DIR: 'off',
            XPC_SERVICE_NAME: CONTROL_SERVICE_LABEL,
          },
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      );
      children.push(child);
      const exited = new Promise<number | null>((r) => child.once('exit', (c) => r(c)));
      // Listening, or gone: a child that failed to start must not leave the test waiting.
      await Promise.race([new Promise((r) => child.stdout.once('data', r)), exited]);
      expect(child.exitCode).toBeNull();
      return { child, exited };
    };
    const children: { kill(signal: NodeJS.Signals): boolean }[] = [];
    try {
      replace('1');
      const first = await start();
      replace('2');
      expect(await first.exited).toBe(0);
      const second = await start();
      replace('3');
      expect(await second.exited).toBe(0);
    } finally {
      // A child that did not end by itself is not left behind.
      for (const c of children) c.kill('SIGKILL');
      if (saved) writeFileSync(INFO, saved);
      else rmSync(INFO, { force: true });
      removeTmpDirs();
    }
    // Two process starts and two looks at the build record, on a loaded machine.
  }, 240_000);
});
