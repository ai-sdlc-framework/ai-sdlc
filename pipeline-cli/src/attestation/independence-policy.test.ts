/** RFC-0046 Phase 4: parsing and reading the `requiredTier` policy at a ref. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INDEPENDENCE_POLICY,
  loadIndependencePolicyAt,
  meetsTier,
  parseIndependencePolicyYaml,
  stricterTier,
} from './independence-policy.js';

describe('parseIndependencePolicyYaml — flat scalar parser', () => {
  it('parses requiredTier: attested', () => {
    expect(parseIndependencePolicyYaml('requiredTier: attested\n')).toEqual({
      requiredTier: 'attested',
    });
  });

  it('parses requiredTier: isolated', () => {
    expect(parseIndependencePolicyYaml('requiredTier: isolated\n')).toEqual({
      requiredTier: 'isolated',
    });
  });

  it('unwraps quoted values', () => {
    expect(parseIndependencePolicyYaml("requiredTier: 'attested'\n")).toEqual({
      requiredTier: 'attested',
    });
    expect(parseIndependencePolicyYaml('requiredTier: "attested"\n')).toEqual({
      requiredTier: 'attested',
    });
  });

  it('ignores comments and blank lines, defaults to none when key absent', () => {
    expect(parseIndependencePolicyYaml('# comment\n\n')).toEqual({ requiredTier: 'none' });
  });

  it('throws on an unrecognized requiredTier value (fail loud, not silent downgrade)', () => {
    expect(() => parseIndependencePolicyYaml('requiredTier: bogus\n')).toThrow(
      /invalid requiredTier/,
    );
  });
});

describe('parseIndependencePolicyYaml — strictness (AISDLC-1933)', () => {
  it('accepts trailing comments and a document marker', () => {
    expect(
      parseIndependencePolicyYaml('---\nrequiredTier: attested   # none | attested\n'),
    ).toEqual({ requiredTier: 'attested' });
  });

  it.each(['requiredTiers: attested\n', 'requiredTier attested\n', 'requiredTier:\n', '{}\n'])(
    'throws on malformed input %j',
    (yaml) => {
      expect(() => parseIndependencePolicyYaml(yaml)).toThrow();
    },
  );
});

describe('CRLF policy files (AISDLC-1933.1)', () => {
  const lf = '# who may review\n---\n\nrequiredTier: attested   # none | attested\n# end\n';

  it('parses to the same tier as the LF file', () => {
    const crlf = lf.replaceAll('\n', '\r\n');
    expect(parseIndependencePolicyYaml(crlf)).toEqual(parseIndependencePolicyYaml(lf));
    expect(parseIndependencePolicyYaml(crlf)).toEqual({ requiredTier: 'attested' });
  });
});

describe('meetsTier (AISDLC-1933.1)', () => {
  it('satisfies nothing with an unknown tier or an unreadable requirement', () => {
    expect(meetsTier('bogus', 'attested')).toBe(false);
    expect(meetsTier('bogus', 'none')).toBe(false);
    expect(meetsTier('isolated', null)).toBe(false);
    expect(meetsTier('attested', 'attested')).toBe(true);
    expect(meetsTier('none', 'attested')).toBe(false);
  });
});

describe('loadIndependencePolicyAt (AISDLC-1933)', () => {
  const run = (results: Record<string, { code: number; stdout: string }>) =>
    loadIndependencePolicyAt(
      async (_c, args) => ({ stderr: 'boom', ...results[args[0]!]! }),
      '.',
      'base',
    );

  it('reads none when the file is absent at the ref', async () => {
    await expect(run({ 'ls-tree': { code: 0, stdout: '' } })).resolves.toEqual(
      DEFAULT_INDEPENDENCE_POLICY,
    );
  });

  it('throws when the ref cannot be listed or the file cannot be read', async () => {
    await expect(run({ 'ls-tree': { code: 128, stdout: '' } })).rejects.toThrow(/cannot read/);
    await expect(
      run({ 'ls-tree': { code: 0, stdout: 'x' }, show: { code: 128, stdout: '' } }),
    ).rejects.toThrow(/cannot read/);
  });
});

describe('stricterTier (AISDLC-1933)', () => {
  it('takes the stronger side in either order', () => {
    expect(stricterTier('none', 'attested')).toBe('attested');
    expect(stricterTier('isolated', 'attested')).toBe('isolated');
    expect(stricterTier('attested')).toBe('attested');
  });
});
