import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Runner } from '../runtime/exec.js';
import { prepareWorktreeForReuse } from './worktree-reuse.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function worktree(): string {
  const wt = mkdtempSync(join(tmpdir(), 'reuse-'));
  roots.push(wt);
  return wt;
}

function fakeRunner(wt: string, calls: string[], buildCode = 0): Runner {
  return async (cmd, args) => {
    calls.push(`${cmd} ${args.join(' ')}`);
    if (args[0] === 'install') mkdirSync(join(wt, 'node_modules'), { recursive: true });
    const code = args[0] === 'build' ? buildCode : 0;
    return { stdout: '', stderr: code === 0 ? '' : 'boom', code };
  };
}

describe('prepareWorktreeForReuse (AISDLC-1646)', () => {
  it('reinstalls and builds a swept worktree and writes the sentinel', async () => {
    const wt = worktree();
    writeFileSync(join(wt, 'pnpm-lock.yaml'), '');
    const calls: string[] = [];
    const result = await prepareWorktreeForReuse(fakeRunner(wt, calls), wt, 'AISDLC-1');
    expect(result).toEqual({ installed: true });
    expect(calls).toContain('pnpm install --frozen-lockfile');
    expect(calls).toContain('pnpm build');
    expect(readFileSync(join(wt, '.active-task'), 'utf-8')).toBe('aisdlc-1\n');
  });

  it('refreshes an old sentinel without rewriting it', async () => {
    const wt = worktree();
    const sentinel = join(wt, '.active-task');
    writeFileSync(sentinel, 'AISDLC-1\n');
    utimesSync(sentinel, new Date(0), new Date(0));
    const result = await prepareWorktreeForReuse(fakeRunner(wt, []), wt, 'AISDLC-1');
    expect(result).toEqual({ installed: false });
    expect(Date.now() - statSync(sentinel).mtimeMs).toBeLessThan(60_000);
    expect(readFileSync(sentinel, 'utf-8')).toBe('AISDLC-1\n');
    expect(existsSync(join(wt, 'node_modules'))).toBe(false);
  });

  it('reports a failed build', async () => {
    const wt = worktree();
    writeFileSync(join(wt, 'pnpm-lock.yaml'), '');
    const result = await prepareWorktreeForReuse(fakeRunner(wt, [], 1), wt, 'AISDLC-1');
    expect(result.buildFailure).toContain('pnpm build failed');
  });
});
