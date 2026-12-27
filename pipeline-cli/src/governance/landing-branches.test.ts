import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { LANDING_NAMES as names } from '../hierarchy/landing-names.js';
import {
  DECISIONS_SYNC_HEAD,
  DEPS_HEAD_PREFIX,
  DOCS_LANE_HEAD_PREFIXES,
  ENVELOPE_HEAD_RE,
  deriveTaskId,
} from './merge-if-eligible.js';

const { loadLandingNames } = createRequire(import.meta.url)(
  '../../../ai-sdlc-plugin/hooks/lib/pr-create-guard.js',
) as { loadLandingNames: (env: Record<string, string>) => unknown };

describe('accepted head branch names (AISDLC-1799)', () => {
  it('the merge gate and the pull request hook read one definition', () => {
    expect(loadLandingNames({})).toEqual(names);
    expect(DOCS_LANE_HEAD_PREFIXES).toEqual([
      names.filePrefix,
      names.updatePrefix,
      names.closePrefix,
      names.docsPrefix,
    ]);
    expect(DECISIONS_SYNC_HEAD).toBe(names.decisionsSyncHead);
    expect(DEPS_HEAD_PREFIX).toBe(names.depsPrefix);
    expect(ENVELOPE_HEAD_RE.source).toBe(new RegExp(names.envelopeHeadPattern).source);
  });

  it('derives the task id from the shared shapes', () => {
    expect(deriveTaskId('ai-sdlc/aisdlc-12.1-x', 'fix: y (AISDLC-12.1)').taskId).toBe(
      'aisdlc-12.1',
    );
    expect(deriveTaskId('ai-sdlc/rfc-text-0026-0032', 'docs: y').taskId).toBeNull();
  });
});
