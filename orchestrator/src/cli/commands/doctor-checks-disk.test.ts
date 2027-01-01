import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildProductionCheckAdapters,
  checkDiskBoard,
  checkDiskMachine,
  type DoctorRunContext,
} from './doctor-checks.js';
import { ensureVscodeExcludes } from './init.js';
import { readFileSync } from 'node:fs';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'doctor-disk-'));
  roots.push(d);
  return d;
};

function ctx(): DoctorRunContext {
  const projectDir = tmp();
  const home = tmp();
  const cache = join(home, '.claude', 'plugins', 'cache', 'm', 'ai-sdlc');
  for (const v of ['0.1.0', '0.2.0']) mkdirSync(join(cache, v), { recursive: true });
  writeFileSync(
    join(home, '.claude', 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: { 'ai-sdlc@m': [{ version: '0.2.0' }] } }),
  );
  return {
    projectDir,
    adapters: {
      ...buildProductionCheckAdapters(),
      homeDir: () => home,
      runCommand: () => ({
        exitCode: 0,
        stdout: `9 02:00:00 node ${cache}/0.1.0/bin/cli-dispatch.mjs reconcile --watch --board-dir /b`,
      }),
    },
  };
}

describe('doctor disk sections (AISDLC-1646)', () => {
  it('prints every board figure with its limit', () => {
    const titles = checkDiskBoard(ctx()).map((r) => r.title);
    for (const label of ['worktrees', 'oldest worktree age', 'logs', 'board backups']) {
      expect(titles.some((t) => t.startsWith(label) && t.includes('limit'))).toBe(true);
    }
  });

  it('names a process on an older version with the restart command', () => {
    const results = checkDiskMachine(ctx());
    const old = results.find((r) => r.title.startsWith('pid 9'));
    expect(old?.severity).toBe('warn');
    expect(old?.remediation).toContain('cli-hierarchy restart --all --board-dir /b');
  });
});

describe('init VS Code excludes (AISDLC-1646)', () => {
  const read = (dir: string): Record<string, Record<string, boolean>> =>
    JSON.parse(readFileSync(join(dir, '.vscode', 'settings.json'), 'utf8'));

  it('writes the excludes and keeps the adopter settings', () => {
    const dir = tmp();
    mkdirSync(join(dir, '.vscode'));
    writeFileSync(
      join(dir, '.vscode', 'settings.json'),
      JSON.stringify({ x: 1, 'files.exclude': { '**/node_modules/**': false } }),
    );
    ensureVscodeExcludes(dir, false);
    const s = read(dir);
    expect(s.x).toBe(1);
    expect(s['search.exclude']).toEqual({
      '**/.worktrees/**': true,
      '**/node_modules/**': true,
    });
    expect(s['files.exclude']!['**/node_modules/**']).toBe(false);
    ensureVscodeExcludes(dir, false);
    expect(read(dir)).toEqual(s);
  });

  it('leaves a settings file with comments alone, and writes nothing on a dry run', () => {
    const dir = tmp();
    ensureVscodeExcludes(dir, true);
    mkdirSync(join(dir, '.vscode'));
    const text = '{ // mine\n}';
    writeFileSync(join(dir, '.vscode', 'settings.json'), text);
    ensureVscodeExcludes(dir, false);
    expect(readFileSync(join(dir, '.vscode', 'settings.json'), 'utf8')).toBe(text);
  });
});
