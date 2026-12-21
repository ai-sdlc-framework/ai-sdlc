/** Scripts the reads of a published verdict record on a {@link FakeRunner} (AISDLC-1674). */

import { DEFAULT_HARNESS } from '../harness-defaults.js';
import type { VerdictRecord } from '../attestation/verdict-record.js';
import { ok, type FakeRunner } from './fake-runner.js';

export function makeRecord(
  headSha: string,
  names: readonly string[],
  required: readonly string[] = names,
): VerdictRecord {
  return {
    schema: 'ai-sdlc/review-verdict/v1',
    subject: {
      headSha,
      treeSha: 'c'.repeat(40),
      baseSha: 'd'.repeat(40),
      repository: 'o/n',
      pullRequest: 7,
    },
    verdict: 'approved',
    reviewers: names.map((name) => ({
      name,
      harness: DEFAULT_HARNESS,
      model: '',
      independenceTier: 'attested',
      verdict: 'approved',
    })),
    coverage: { policy: 'p', required: [...required], satisfied: true },
    evidence: { leaves: 'leaves.jsonl', digest: `sha256:${'e'.repeat(64)}` },
    issuedBy: { principal: 'pipeline-step-11', at: '2026-11-03T00:00:00Z' },
    carriedForwardFrom: null,
  };
}

export function scriptRecord(runner: FakeRunner, record: VerdictRecord): void {
  runner.on(/rev-parse FETCH_HEAD/, ok(`${'f'.repeat(40)}\n`));
  runner.on(/show f{40}:record\.json/, ok(JSON.stringify(record)));
}
