import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';
import yargs from 'yargs';

import { runCodexTask } from '../codex/driver.js';
import { codexRunCommand } from './codex-run.js';

// The real driver, unless a test replaces one call.
vi.mock('../codex/driver.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../codex/driver.js')>();
  return { ...real, runCodexTask: vi.fn(real.runCodexTask) };
});

const PLUGIN = fileURLToPath(new URL('../../../ai-sdlc-plugin', import.meta.url));

/** Run the command; returns what it wrote to stdout and stderr and its exit calls. */
async function invoke() {
  vi.stubEnv('CLAUDE_PLUGIN_DIR', PLUGIN);
  const written: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk));
    return true;
  });
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  await yargs(['codex-run', '--task', 'AISDLC-900']).command(codexRunCommand()).parseAsync();
  return { stdout: written.join(''), errors, exit };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('codex-run', () => {
  it('prints one stop instruction and exits 1 inside a Codex sandbox', async () => {
    vi.stubEnv('CODEX_SANDBOX', 'seatbelt');
    const { stdout, exit } = await invoke();

    expect(JSON.parse(stdout)).toMatchObject({
      action: 'stop',
      taskId: 'AISDLC-900',
      reason: expect.stringContaining('from a terminal'),
    });
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('prints a thrown error as one stop instruction', async () => {
    vi.mocked(runCodexTask).mockRejectedValueOnce(new Error('disk full'));
    const { stdout, exit } = await invoke();
    expect(JSON.parse(stdout)).toMatchObject({
      action: 'stop',
      outcome: 'aborted',
      reason: 'disk full',
      prUrl: null,
    });
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('keeps a log line of the run off stdout', async () => {
    const log = console.log;
    vi.mocked(runCodexTask).mockImplementationOnce(async () => {
      console.log('a step library line');
      return { action: 'done' } as Awaited<ReturnType<typeof runCodexTask>>;
    });
    const { stdout, errors, exit } = await invoke();
    expect(JSON.parse(stdout)).toEqual({ action: 'done' });
    expect(errors).toHaveBeenCalledWith('a step library line');
    expect(console.log).toBe(log);
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('codex-execute.sh', () => {
  const script = join(PLUGIN, 'scripts', 'codex-execute.sh');

  it('starts codex-run with the task id and the plugin folder', () => {
    const bin = mkdtempSync(join(tmpdir(), 'codex-launch-'));
    try {
      writeFileSync(
        join(bin, 'ai-sdlc-pipeline.mjs'),
        'console.log(JSON.stringify([process.argv.slice(2), process.env.CLAUDE_PLUGIN_DIR]));',
      );
      const out = spawnSync('bash', [script, 'AISDLC-900'], {
        env: { PATH: process.env.PATH, PIPELINE_CLI_BIN: bin },
        encoding: 'utf-8',
      });
      const [args, pluginDir] = JSON.parse(out.stdout) as [string[], string];
      expect(args).toEqual(['codex-run', '--task', 'AISDLC-900']);
      expect(join(pluginDir)).toBe(join(PLUGIN));
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it('refuses a call without a task id', () => {
    const out = spawnSync('bash', [script], { encoding: 'utf-8' });
    expect(out.status).toBe(2);
    expect(out.stderr).toContain('usage');
  });
});
