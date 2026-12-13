import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRfcCli } from '../cli/rfc.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let root = '';
afterEach(() => {
  vi.restoreAllMocks();
  if (root) removeFixtureDir(root);
  root = '';
});

describe('cli-rfc show wiring', () => {
  it('prints the RFC text through the read seam and exits 1 for an unknown id', async () => {
    root = mkdtempSync(join(tmpdir(), 'rfc-show-'));
    mkdirSync(join(root, 'rfcs'));
    writeFileSync(
      join(root, 'rfcs', 'RFC-0001-a.md'),
      `---\ntitle: A\n---\n${'y'.repeat(70000)}\n`,
    );
    const chunks: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((c) => {
      chunks.push(String(c));
      return true;
    });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await buildRfcCli().parseAsync(['show', 'RFC-0001', '--work-dir', root, '--max-bytes', '100']);
    expect(chunks.join('')).toContain('title: A');
    expect(chunks.join('').length).toBeLessThan(200);
    expect(err).toHaveBeenCalled();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit');
    }) as never);
    try {
      await buildRfcCli().parseAsync(['show', 'RFC-9', '--work-dir', root]);
    } catch {
      /* the mocked exit throws */
    }
    expect(exit).toHaveBeenCalledWith(1);
  });
});
