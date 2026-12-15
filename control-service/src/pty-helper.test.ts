import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '..', 'scripts', 'fix-pty-helper.mjs');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'pty-helper-'));
  dirs.push(d);
  return d;
};

describe('the node-pty install step', () => {
  it('makes spawn-helper executable under each prebuild that has one', () => {
    const pre = tmp();
    for (const p of ['darwin-arm64', 'darwin-x64']) {
      mkdirSync(join(pre, p));
      writeFileSync(join(pre, p, 'spawn-helper'), '');
      chmodSync(join(pre, p, 'spawn-helper'), 0o644);
    }
    mkdirSync(join(pre, 'win32-x64')); // no helper there
    const r = spawnSync(process.execPath, [script, pre]);
    expect(r.status).toBe(0);
    for (const p of ['darwin-arm64', 'darwin-x64']) {
      expect(statSync(join(pre, p, 'spawn-helper')).mode & 0o111).toBe(0o111);
    }
  });

  it('exits 0 when there is no prebuild folder', () => {
    const r = spawnSync(process.execPath, [script, join(tmp(), 'missing')]);
    expect(r.status).toBe(0);
  });

  it('exits 0 with no argument (resolves node-pty itself, or finds none)', () => {
    expect(spawnSync(process.execPath, [script]).status).toBe(0);
  });
});
