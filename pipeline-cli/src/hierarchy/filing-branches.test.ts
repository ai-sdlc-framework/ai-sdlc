import { describe, expect, it } from 'vitest';
import { CLOSE_BRANCH_PREFIX, DOCS_BRANCH_PREFIXES, isFilingBranch } from './filing-branches.js';
import { DOCS_LANE_HEAD_PREFIXES } from '../governance/merge-if-eligible.js';

describe('filing branches (AISDLC-1477)', () => {
  it('classifies ai-sdlc/close-<id> as a filing branch', () => {
    expect(CLOSE_BRANCH_PREFIX).toBe('ai-sdlc/close-');
    expect(isFilingBranch('ai-sdlc/close-x')).toBe(true);
    expect(isFilingBranch('ai-sdlc/update-x-2')).toBe(true);
    expect(isFilingBranch('ai-sdlc/x-thing')).toBe(false);
    expect(isFilingBranch(undefined)).toBe(false);
  });

  it('the docs-lane merge path accepts every filing prefix', () => {
    for (const p of DOCS_BRANCH_PREFIXES) expect(DOCS_LANE_HEAD_PREFIXES).toContain(p);
  });
});
