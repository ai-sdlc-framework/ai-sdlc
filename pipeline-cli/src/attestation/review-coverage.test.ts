import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FakeRunner, fail, ok } from '../__test-helpers/fake-runner.js';
import {
  computeRequiredReviewers,
  coverageMissing,
  evaluateCoverage,
  requiredKindOf,
  requiredReviewersFor,
  reviewerSetThreeAt,
} from './review-coverage.js';

const THREE = ['code-reviewer', 'test-reviewer', 'security-reviewer'];
const PLAIN = ['pipeline-cli/src/foo.ts'];
const TRUST = ['.ai-sdlc/review-config.yaml'];

describe('requiredReviewersFor (AISDLC-1321)', () => {
  it.each([PLAIN, TRUST, null])('clean-room requires the three UCVG reviewers for %j', (paths) => {
    expect(requiredReviewersFor('clean-room', paths).required).toEqual(THREE);
  });
  it.each([PLAIN, TRUST, null])('pipeline matches computeRequiredReviewers for %j', (paths) => {
    expect(requiredReviewersFor('pipeline', paths)).toEqual(
      computeRequiredReviewers({ changedPaths: paths }),
    );
  });
  it('a pipeline head with a plain diff still needs correctness and security', () => {
    expect(requiredReviewersFor('pipeline', PLAIN).required).toEqual([
      'correctness-reviewer',
      'security-reviewer',
    ]);
  });
  it('writer and checker never call computeRequiredReviewers directly', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    for (const f of ['verdict-check.ts', 'verdict-untrusted.ts']) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src).toContain('requiredReviewersFor(');
      expect(src).not.toContain('computeRequiredReviewers');
    }
  });
});

const CORRECTNESS = ['correctness-reviewer'];
const TWO = ['correctness-reviewer', 'security-reviewer'];

// AISDLC-1473: one role predicate (checkReviewerKindCoverage semantics) for Step 8 and the checker.
describe('coverage predicate (AISDLC-1473)', () => {
  it.each([
    ['three covers two', TWO, THREE, true],
    ['three covers correctness-only', CORRECTNESS, THREE, true],
    ['two covers two', TWO, TWO, true],
    ['two covers correctness-only', CORRECTNESS, TWO, true],
    ['two does not cover three', THREE, TWO, false],
    ['correctness-only does not cover two', TWO, CORRECTNESS, false],
    [
      'codex pair + security covers two',
      TWO,
      ['code-reviewer-codex', 'test-reviewer-codex', 'security-reviewer'],
      true,
    ],
    [
      'codex pair + security covers three',
      THREE,
      ['code-reviewer-codex', 'test-reviewer-codex', 'security-reviewer'],
      true,
    ],
    [
      'codex code alone + security does not cover two',
      TWO,
      ['code-reviewer-codex', 'security-reviewer'],
      false,
    ],
    [
      'code + test without security does not cover two',
      TWO,
      ['code-reviewer', 'test-reviewer'],
      false,
    ],
    ['nothing approved covers nothing', TWO, [], false],
  ] as const)('%s', (_label, required, approved, satisfied) => {
    const cov = evaluateCoverage({ policy: 'p', required: [...required], reason: 'r' }, approved);
    expect(cov.satisfied).toBe(satisfied);
    expect(coverageMissing(required, approved).length === 0).toBe(satisfied);
  });

  it('names the missing roles', () => {
    expect(coverageMissing(THREE, TWO)).toEqual(['code-reviewer', 'test-reviewer']);
    expect(coverageMissing(TWO, CORRECTNESS)).toEqual(['security-reviewer']);
  });

  it('requires an unknown required name by name (codex folded)', () => {
    expect(coverageMissing(['extra-reviewer'], THREE)).toEqual(['extra-reviewer']);
    expect(coverageMissing(['extra-reviewer'], ['extra-reviewer-codex'])).toEqual([]);
  });

  it.each([
    [THREE, 'three'],
    [['test-reviewer-codex'], 'three'],
    [TWO, 'two'],
    [CORRECTNESS, 'correctness-only'],
    [[], null],
  ] as const)('requiredKindOf %j is %s', (required, kind) => {
    expect(requiredKindOf(required)).toBe(kind);
  });
});

describe('reviewerSetThreeAt (AISDLC-1473)', () => {
  const at = (r: FakeRunner, env: Record<string, string | undefined> = {}) =>
    reviewerSetThreeAt(r.toRunner(), '.', 'origin/main', env);

  it('honours AI_SDLC_REVIEWER_SET before the base config', async () => {
    const three = new FakeRunner().on(/^git show/, ok('reviewerSet: three\n'));
    expect(await at(new FakeRunner(), { AI_SDLC_REVIEWER_SET: 'three' })).toBe(true);
    expect(await at(three, { AI_SDLC_REVIEWER_SET: 'code-test-merged' })).toBe(false);
    expect(await at(three, { AI_SDLC_REVIEWER_SET: 'bogus' })).toBe(true);
  });

  it('reads reviewerSet from the base ref', async () => {
    expect(await at(new FakeRunner().on(/^git show/, ok('reviewerSet: three\n')))).toBe(true);
    expect(await at(new FakeRunner().on(/^git show/, ok('reviewerSet: auto\n')))).toBe(false);
    expect(await at(new FakeRunner().on(/^git show/, fail('fatal: bad object')))).toBe(false);
  });

  it('reads a throwing runner as not configured', async () => {
    const boom = async (): Promise<never> => {
      throw new Error('spawn failed');
    };
    expect(await reviewerSetThreeAt(boom, '.', 'origin/main', {})).toBe(false);
  });
});
