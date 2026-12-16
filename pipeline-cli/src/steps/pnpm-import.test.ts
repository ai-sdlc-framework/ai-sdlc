import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  defaultImportProbe,
  mountType,
  resolveImportMethod,
  type ImportProbe,
} from './pnpm-import.js';
import { ensureWorktreeHooks, restoreWorktreeDependencies } from './hooks-check.js';

const probe = (over: Partial<ImportProbe>): ImportProbe => ({
  platform: 'darwin',
  storeDir: () => '/store',
  sameDevice: () => true,
  canClone: () => true,
  warn: () => {},
  ...over,
});

describe('resolveImportMethod (AISDLC-1646)', () => {
  it('clones where the filesystem supports it, never a method that may copy', () => {
    expect(resolveImportMethod('/wt', probe({}))).toBe('clone');
    expect(resolveImportMethod('/wt', probe({ storeDir: () => null }))).toBe('clone');
    expect(resolveImportMethod('/wt', probe({ canClone: () => false }))).toBe('hardlink');
  });

  it('says so when the store is on another volume', () => {
    const warn = vi.fn();
    expect(resolveImportMethod('/wt', probe({ sameDevice: () => false, warn }))).toBe('hardlink');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('full copies'));
  });

  it('reads the filesystem type of the longest mount holding the path', () => {
    const out = '/dev/a on / (apfs, local)\n/dev/b on /Volumes/x (hfs, local)\n';
    expect(mountType(out, '/Users/me')).toBe('apfs');
    expect(mountType(out, '/Volumes/x/repo')).toBe('hfs');
    expect(mountType('', '/x')).toBeNull();
  });

  it('answers clone on a real filesystem that clones', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clone-')));
    try {
      const clones =
        process.platform === 'darwin'
          ? mountType(execFileSync('/sbin/mount', { encoding: 'utf8' }), dir) === 'apfs'
          : defaultImportProbe.canClone(dir, process.platform);
      expect(resolveImportMethod(dir, { ...defaultImportProbe, storeDir: () => dir })).toBe(
        clones ? 'clone' : 'hardlink',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reinstalls swept dependencies of a resumed worktree only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'restore-'));
    try {
      const calls: string[] = [];
      let code = 0;
      const run = () =>
        restoreWorktreeDependencies(
          async (cmd, args, opts) => {
            calls.push(`${cmd} ${args[0]} ${opts?.env?.['npm_config_package_import_method']}`);
            return { stdout: '', stderr: 'boom', code };
          },
          dir,
          () => 'clone',
        );
      expect(await run()).toBe(false);
      writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
      expect(await run()).toBe(true);
      expect(calls).toEqual(['pnpm install clone']);
      code = 1;
      await expect(run()).rejects.toThrow('boom');
      mkdirSync(join(dir, 'node_modules'));
      expect(await run()).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the worktree install carries the method explicitly', async () => {
    const envs: Array<NodeJS.ProcessEnv | undefined> = [];
    let asked = 0;
    await ensureWorktreeHooks({
      workDir: '/main',
      worktreePath: '/wt',
      importMethod: () => 'clone',
      runner: async (cmd, args, opts) => {
        if (cmd === 'pnpm' && args[0] === 'install') envs.push(opts?.env);
        const root = args[1];
        return {
          stdout: root === '/main' ? '/main-hooks\n' : '/wt-hooks\n',
          stderr: '',
          code: 0,
        };
      },
      fs: {
        exists: () => false,
        isExecutableFile: (p) => {
          asked++;
          return p.startsWith('/main-hooks');
        },
        readFile: () => null,
      },
    });
    expect(asked).toBeGreaterThan(0);
    expect(envs).toEqual([{ npm_config_package_import_method: 'clone' }]);
  });
});
