import { describe, expect, it, vi } from 'vitest';
import { fetchChangedFilesDetailed } from './merge-if-eligible.js';
import { releaseContentRefusal } from './release-merge.js';
import type { Runner } from '../runtime/exec.js';

const BASE = 'b'.repeat(40);
const HEAD = 'a'.repeat(40);

vi.mock('./local-pr-diff.js', async (orig) => ({
  ...(await orig<typeof import('./local-pr-diff.js')>()),
  localDiffChangedFiles: vi.fn(),
}));

describe('300-file compare cap falls back to the local diff (AISDLC-1505)', () => {
  const compare =
    (n: number): Runner =>
    async () => ({
      code: 0,
      stderr: '',
      stdout: Array.from({ length: n }, (_, i) =>
        JSON.stringify({ filename: `docs/f${i}.md`, status: 'added' }),
      ).join('\n'),
    });
  const listing = (n: number, extraPath?: string) => ({
    files: [
      ...Array.from({ length: n }, (_, i) => ({ path: `docs/f${i}.md`, status: 'added' })),
      ...(extraPath ? [{ path: extraPath, status: 'added' }] : []),
    ],
  });

  it('returns the complete 317-file list; fail-closed refusal is propagated', async () => {
    const mod = await import('./local-pr-diff.js');
    vi.mocked(mod.localDiffChangedFiles).mockReturnValueOnce(listing(317));
    const ok = await fetchChangedFilesDetailed(BASE, HEAD, 'o/r', compare(300));
    expect('files' in ok && ok.files.length).toBe(317);
    vi.mocked(mod.localDiffChangedFiles).mockReturnValueOnce({ refusal: 'local diff: boom' });
    expect(await fetchChangedFilesDetailed(BASE, HEAD, 'o/r', compare(300))).toEqual({
      refusal: 'local diff: boom',
    });
    expect(
      await fetchChangedFilesDetailed(BASE, HEAD, 'o/r', async () => ({
        code: 1,
        stdout: '',
        stderr: 'x',
      })),
    ).toEqual({
      refusal: expect.stringMatching(/compare API failed/),
    });
  });

  it('one disallowed file among 317 is still refused by the release path check', async () => {
    const mod = await import('./local-pr-diff.js');
    vi.mocked(mod.localDiffChangedFiles).mockReturnValueOnce(listing(316, 'src/evil.ts'));
    const r = await releaseContentRefusal(BASE, HEAD, 'o/r', compare(300));
    expect(r).toMatch(/not release artifacts: .*docs\/f0\.md/);
    vi.mocked(mod.localDiffChangedFiles).mockReturnValueOnce({ refusal: 'local diff: boom' });
    expect(await releaseContentRefusal(BASE, HEAD, 'o/r', compare(300))).toMatch(
      /local diff: boom/,
    );
  });
});
