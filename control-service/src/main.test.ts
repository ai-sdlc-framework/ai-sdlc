import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFixture, removeTmpDirs, type Fixture } from './__test-helpers/fixture.js';

let fx: Fixture;
beforeAll(() => {
  fx = createFixture();
  return () => removeTmpDirs();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('the process entry', () => {
  it('prints usage and exits 2 without a project', async () => {
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'main']);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit called');
    });
    await expect(import('./main.js')).rejects.toThrow('exit called');
    expect(exit).toHaveBeenCalledWith(2);
    expect(String(err.mock.calls[0]?.[0])).toContain('usage:');
  });

  it('starts the service, prints where it listens and stops on SIGTERM', async () => {
    vi.spyOn(process, 'argv', 'get').mockReturnValue([
      'node',
      'main',
      '--project',
      fx.root,
      '--port',
      '0',
      '--token-file',
      fx.tokenFile,
    ]);
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const exited = new Promise<number>((resolve) => {
      vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
        resolve(code);
        return undefined as never;
      }) as typeof process.exit);
    });
    const before = process.listenerCount('SIGTERM');
    await import('./main.js');
    const line = JSON.parse(String(out.mock.calls[0]?.[0])) as {
      listening: { address: string };
      tokenFile: string;
    };
    expect(line.listening.address).toBe('127.0.0.1');
    expect(readFileSync(line.tokenFile, 'utf8').trim().length).toBeGreaterThan(20);
    process.emit('SIGTERM');
    expect(await exited).toBe(0);
    process.removeAllListeners('SIGINT');
    const added = process.listeners('SIGTERM').slice(before);
    for (const l of added) process.off('SIGTERM', l as () => void);
  });
});
