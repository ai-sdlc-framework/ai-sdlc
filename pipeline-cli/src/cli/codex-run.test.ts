import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';
import yargs from 'yargs';

import { codexRunCommand } from './codex-run.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('codex-run', () => {
  it('prints one stop instruction and exits 1 inside a Codex sandbox', async () => {
    vi.stubEnv('CODEX_SANDBOX', 'seatbelt');
    vi.stubEnv(
      'CLAUDE_PLUGIN_DIR',
      fileURLToPath(new URL('../../../ai-sdlc-plugin', import.meta.url)),
    );
    const written: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

    await yargs(['codex-run', '--task', 'AISDLC-900']).command(codexRunCommand()).parseAsync();

    expect(JSON.parse(written.join(''))).toMatchObject({
      action: 'stop',
      taskId: 'AISDLC-900',
      reason: expect.stringContaining('from a terminal'),
    });
    expect(exit).toHaveBeenCalledWith(1);
  });
});
