import { describe, expect, it } from 'vitest';
import { localDiffChangedFiles, parseNameStatusZ, type LocalGit } from './local-pr-diff.js';

const BASE = 'b'.repeat(40);
const HEAD = 'a'.repeat(40);

function gitFake(
  over: Partial<Record<'fetch' | 'rev-parse' | 'diff', string | null>> = {},
): LocalGit {
  return (args) => {
    const out = over[args[0] as 'fetch'];
    if (out === null) return { status: 1, stdout: '' };
    if (args[0] === 'rev-parse') return { status: 0, stdout: `${out ?? HEAD}\n` };
    return { status: 0, stdout: out ?? '' };
  };
}

const nameStatus = (n: number, extra = ''): string =>
  Array.from({ length: n }, (_, i) => `A\0docs/f${i}.md\0`).join('') + extra;

describe('parseNameStatusZ', () => {
  it('classifies add, modify, delete, rename and copy, keeping both rename paths', () => {
    expect(parseNameStatusZ('A\0a\0M\0b\0D\0c\0R100\0old\0new\0C50\0src\0dst\0T\0t\0')).toEqual([
      { path: 'a', status: 'added' },
      { path: 'b', status: 'modified' },
      { path: 'c', status: 'removed' },
      { path: 'new', previousPath: 'old', status: 'renamed' },
      { path: 'dst', previousPath: 'src', status: 'copied' },
      { path: 't', status: 'changed' },
    ]);
  });
  it('rejects malformed records', () => {
    expect(parseNameStatusZ('X\0a\0')).toBeUndefined();
    expect(parseNameStatusZ('A\0')).toBeUndefined();
    expect(parseNameStatusZ('R100\0old\0')).toBeUndefined();
    expect(parseNameStatusZ('')).toEqual([]);
  });
});

describe('localDiffChangedFiles', () => {
  it('lists every file of a 317-file diff', () => {
    const r = localDiffChangedFiles(BASE, HEAD, undefined, gitFake({ diff: nameStatus(317) }));
    expect('files' in r && r.files.length).toBe(317);
  });
  it('names a fetch failure', () => {
    expect(localDiffChangedFiles(BASE, HEAD, undefined, gitFake({ fetch: null }))).toEqual({
      refusal: expect.stringMatching(/could not fetch head/),
    });
  });
  it('names a head mismatch', () => {
    const r = localDiffChangedFiles(
      BASE,
      HEAD,
      undefined,
      gitFake({ 'rev-parse': 'c'.repeat(40) }),
    );
    expect(r).toEqual({ refusal: expect.stringMatching(/does not match the head being merged/) });
    const none = localDiffChangedFiles(BASE, HEAD, undefined, gitFake({ 'rev-parse': null }));
    expect(none).toEqual({ refusal: expect.stringMatching(/does not match/) });
  });
  it('names a diff failure and unparseable output', () => {
    expect(localDiffChangedFiles(BASE, HEAD, undefined, gitFake({ diff: null }))).toEqual({
      refusal: expect.stringMatching(/git diff .* failed/),
    });
    expect(localDiffChangedFiles(BASE, HEAD, undefined, gitFake({ diff: 'Z\0x\0' }))).toEqual({
      refusal: expect.stringMatching(/could not parse/),
    });
  });
  it('uses real git by default and refuses outside a repository remote', () => {
    const r = localDiffChangedFiles(BASE, HEAD, '/nonexistent-dir-for-test');
    expect('refusal' in r).toBe(true);
  });
});
