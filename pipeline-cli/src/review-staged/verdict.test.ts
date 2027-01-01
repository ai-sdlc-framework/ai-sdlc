/**
 * Step 8 aggregates the staged set's single verdict by the same rules as any other set:
 * a critical or major finding blocks, and without one a verdict that approves passes.
 */
import { describe, expect, it } from 'vitest';
import { aggregateVerdicts } from '../steps/08-aggregate-verdicts.js';
import type { StagedVerdict } from '../review-synth/types.js';
import { MIN_CUT_BYTES_PER_HUNK, uncoveredHunkIds } from '../review-synth/ground.js';
import { EVIDENCE_TRUNCATION_MARKER, type EvidenceEntry } from '../review-plan/executor.js';
import { applyCoverageGate, toReviewerVerdict } from './verdict.js';

const base = (over: Partial<StagedVerdict> = {}): StagedVerdict => ({
  approved: true,
  findings: [],
  summary: 'Looks right.',
  promptInjectionDetected: false,
  ...over,
});

const finding = (severity: 'critical' | 'major' | 'minor' | 'suggestion') => ({
  severity,
  file: 'src/a.ts',
  line: 4,
  message: `a ${severity} problem`,
  evidence: [{ probeId: 'file-read-0' }],
});

describe('toReviewerVerdict', () => {
  it('is one verdict named for the set, with findings in the Step 8 shape', () => {
    const v = toReviewerVerdict(base({ approved: false, findings: [finding('major')] }));
    expect(v).toEqual({
      agentId: 'staged-review',
      harness: 'claude-code',
      approved: false,
      findings: [{ severity: 'major', file: 'src/a.ts', line: 4, message: 'a major problem' }],
      summary: 'Looks right.',
    });
  });

  it('omits a null file or line instead of carrying null', () => {
    const v = toReviewerVerdict(
      base({ findings: [{ ...finding('minor'), file: null, line: null }] }),
    );
    expect(v.findings[0]).toEqual({ severity: 'minor', message: 'a minor problem' });
  });

  it('says what was dropped and which hunks no probe covered', () => {
    const many = Array.from({ length: 25 }, (_, i) => `h${i}`);
    const v = toReviewerVerdict(base({ groundingDropped: 2 }), many);
    expect(v.summary).toContain('2 finding(s) were dropped');
    expect(v.summary).toContain('h0, h1');
    expect(v.summary).toContain('and 5 more');
    expect(toReviewerVerdict(base({ groundingDropped: 0 })).summary).toBe('Looks right.');
  });
});

describe('Step 8 over a set of one verdict', () => {
  it('blocks on a critical finding', async () => {
    const result = await aggregateVerdicts({
      verdicts: [toReviewerVerdict(base({ approved: false, findings: [finding('critical')] }))],
    });
    expect(result.decision).toBe('CHANGES_REQUESTED');
    expect(result.approved).toBe(false);
    expect(result.counts.critical).toBe(1);
    expect(result.summary).toContain('across 1 reviewers');
  });

  it('blocks on a major finding even when the verdict says approved', async () => {
    const result = await aggregateVerdicts({
      verdicts: [toReviewerVerdict(base({ approved: true, findings: [finding('major')] }))],
    });
    expect(result.decision).toBe('CHANGES_REQUESTED');
  });

  it('approves without a blocking finding, and minor findings do not block', async () => {
    const clean = await aggregateVerdicts({ verdicts: [toReviewerVerdict(base())] });
    expect(clean).toMatchObject({ decision: 'APPROVED', approved: true });
    const minor = await aggregateVerdicts({
      verdicts: [toReviewerVerdict(base({ findings: [finding('minor'), finding('suggestion')] }))],
    });
    expect(minor.decision).toBe('APPROVED');
    expect(minor.counts).toMatchObject({ minor: 1, suggestion: 1 });
  });

  it('does not approve a rejected verdict that has no findings left', async () => {
    const result = await aggregateVerdicts({
      verdicts: [toReviewerVerdict(base({ approved: false }))],
    });
    expect(result.decision).toBe('CHANGES_REQUESTED');
  });

  it('aggregates beside the standalone security reviewer by the same rules', async () => {
    const security = {
      agentId: 'security-reviewer',
      harness: 'claude-code',
      approved: true,
      findings: [],
    };
    const both = await aggregateVerdicts({ verdicts: [toReviewerVerdict(base()), security] });
    expect(both.decision).toBe('APPROVED');
    const blocked = await aggregateVerdicts({
      verdicts: [
        toReviewerVerdict(base()),
        { ...security, approved: false, findings: [{ severity: 'critical', message: 'x' }] },
      ],
    });
    expect(blocked.decision).toBe('CHANGES_REQUESTED');
  });
});

describe('applyCoverageGate (DEC-0040)', () => {
  const hunks = [
    { id: 'h1', file: 'src/a.ts', startLine: 1, endLine: 5 },
    { id: 'h2', file: 'src/b.ts', startLine: 10, endLine: 20 },
  ];
  const isHigh = (h: { id: string }) => h.id === 'h1';

  it('leaves the verdict alone when every hunk is covered', () => {
    const v = base();
    expect(applyCoverageGate(v, hunks, [], isHigh)).toBe(v);
  });

  it('fails closed on an uncovered high-risk hunk, naming file and range', () => {
    const v = applyCoverageGate(base(), hunks, ['h1'], isHigh);
    expect(v.approved).toBe(false);
    expect(v.reason).toBe('incomplete-coverage');
    expect(v.uncoveredHunks).toEqual([
      { id: 'h1', file: 'src/a.ts', startLine: 1, endLine: 5, risk: 'high' },
    ]);
    expect(toReviewerVerdict(v, ['h1']).summary).toContain('src/a.ts:1-5');
  });

  it('reports an uncovered medium or low hunk without flipping the verdict', () => {
    const v = applyCoverageGate(base(), hunks, ['h2'], isHigh);
    expect(v.approved).toBe(true);
    expect(v.reason).toBeUndefined();
    expect(v.uncoveredHunks).toEqual([
      { id: 'h2', file: 'src/b.ts', startLine: 10, endLine: 20, risk: 'other' },
    ]);
  });

  it('does nothing for an empty plan with no hunks', () => {
    const v = base();
    expect(applyCoverageGate(v, [], [], isHigh)).toBe(v);
  });
});

describe('coverage of a grouped probe', () => {
  const hunks = [
    { id: 'h1', file: 'src/a.ts', startLine: 1, endLine: 5 },
    { id: 'h2', file: 'src/a.ts', startLine: 10, endLine: 15 },
  ];
  const probes = [{ id: 'hunk-read-0', covers: ['h1', 'h2'] }];
  const gate = (over: Partial<EvidenceEntry>) => {
    const entry: EvidenceEntry = {
      probeId: 'hunk-read-0',
      status: 'ok',
      harness: 'claude-code',
      model: 'm',
      observations: [],
      excerpts: [],
      commands: [],
      evidenceBytes: 0,
      metrics: { latencyMs: 0, transcriptCaptured: false },
      ...over,
    };
    const uncovered = uncoveredHunkIds(['h1', 'h2'], probes, {
      schemaVersion: 1,
      budget: { perProbeBytes: 1, totalBytes: 1 },
      totalBytes: 0,
      entries: [entry],
    });
    return applyCoverageGate(base(), hunks, uncovered, () => true);
  };
  const blocked = {
    approved: false,
    reason: 'incomplete-coverage',
    uncoveredHunks: [{ id: 'h1' }, { id: 'h2' }],
  };
  const cut = { truncated: true };
  const enough = 'x'.repeat(2 * MIN_CUT_BYTES_PER_HUNK);

  it.each([
    ['failed', { status: 'failed' as const, observations: ['The probe did not complete.'] }],
    ['refused', { status: 'refused' as const }],
    ['empty', {}],
    ['only the truncation marker', { ...cut, observations: [EVIDENCE_TRUNCATION_MARKER] }],
    ['cut to a small remainder', { ...cut, observations: [enough.slice(1)] }],
  ])('leaves all its hunks uncovered when it is %s', (_name, over) => {
    expect(gate(over)).toMatchObject(blocked);
  });

  it('covers its hunks when a cut entry kept enough for each, or a short one was not cut', () => {
    expect(gate({ ...cut, observations: [enough] }).approved).toBe(true);
    expect(gate({ observations: ['seen'] }).approved).toBe(true);
  });
});
