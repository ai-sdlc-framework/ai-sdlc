import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONFIG_FILE_NAMES, MAX_CONFIG_FILE_BYTES, readConfigFiles } from './config-files.js';

let root: string;
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'control-config-'));
  const dir = path.join(root, '.ai-sdlc');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'pipeline.yaml'), 'a: 1\n');
  writeFileSync(path.join(dir, 'gates.yaml'), 'x'.repeat(MAX_CONFIG_FILE_BYTES + 10));
  writeFileSync(path.join(dir, 'secret-token'), 'hunter2');
  writeFileSync(path.join(root, 'outside.yaml'), 'outside');
  symlinkSync(path.join(root, 'outside.yaml'), path.join(dir, 'quality-gate.yaml'));
  mkdirSync(path.join(dir, 'review-config.yaml'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('readConfigFiles', () => {
  it('returns every listed name, present or not', () => {
    const r = readConfigFiles(root, {});
    if (!r.ok) throw new Error('expected ok');
    expect(r.files.map((f) => f.name)).toEqual([...CONFIG_FILE_NAMES]);
    expect(r.files.find((f) => f.name === 'pipeline.yaml')).toMatchObject({
      present: true,
      text: 'a: 1\n',
      truncated: false,
    });
    expect(r.files.find((f) => f.name === 'agent-role.yaml')?.present).toBe(false);
  });

  it('refuses a name outside the list, a path and a traversal', () => {
    for (const name of ['secret-token', 'outside.yaml', '../outside.yaml', '../../etc/passwd']) {
      expect(readConfigFiles(root, { name })).toEqual({ ok: false, reason: 'not-a-config-file' });
    }
    expect(readConfigFiles(root, { name: './pipeline.yaml' }).ok).toBe(false);
    expect(readConfigFiles(root, { name: '.ai-sdlc/pipeline.yaml' }).ok).toBe(false);
  });

  it('serves one listed name', () => {
    const r = readConfigFiles(root, { name: 'pipeline.yaml' });
    if (!r.ok) throw new Error('expected ok');
    expect(r.files).toHaveLength(1);
  });

  it('cuts a file at the bound, and a request cannot raise the bound', () => {
    const r = readConfigFiles(root, { name: 'gates.yaml', maxBytes: 10 ** 9 });
    if (!r.ok) throw new Error('expected ok');
    expect(r.maxBytes).toBe(MAX_CONFIG_FILE_BYTES);
    expect(r.files[0]).toMatchObject({ bytes: MAX_CONFIG_FILE_BYTES, truncated: true });
    const small = readConfigFiles(root, { name: 'gates.yaml', maxBytes: 5 });
    if (!small.ok) throw new Error('expected ok');
    expect(small.files[0]).toMatchObject({ text: 'xxxxx', truncated: true });
  });

  it('does not follow a symlink or read a directory', () => {
    const r = readConfigFiles(root, {});
    if (!r.ok) throw new Error('expected ok');
    expect(r.files.find((f) => f.name === 'quality-gate.yaml')?.present).toBe(false);
    expect(r.files.find((f) => f.name === 'review-config.yaml')?.present).toBe(false);
    expect(JSON.stringify(r)).not.toContain('outside');
  });
});
