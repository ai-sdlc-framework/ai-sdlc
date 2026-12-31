import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendDecisionEvent,
  makeOperatorAnsweredEvent,
  resolveDecisionsDir,
} from './event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import type { DecisionEvent } from './decision-record.js';
import { writeSpendFixture } from '../__test-helpers/spend-fixture.js';
import {
  attachSpend,
  buildOperatorDigest,
  gitProvenanceResolver,
  gitGovernanceChangeResolver,
  classifyDecision,
  renderOperatorDigestMarkdown,
  runOperatorDigest,
} from './operator-digest.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const opened = (id: string, extra: Record<string, unknown> = {}): DecisionEvent =>
  ({
    eventVersion: 'v1',
    type: 'decision-opened',
    by: 'test-author',
    ts: '2026-10-04T00:00:00.000Z',
    decisionId: id,
    source: 'ad-hoc',
    scope: 'workspace',
    summary: `summary ${id}`,
    options: [
      { id: 'opt-a', description: 'first' },
      { id: 'opt-b', description: 'second' },
    ],
    ...extra,
  }) as unknown as DecisionEvent;

const answered = (id: string, ts: string, type = 'operator-answered'): DecisionEvent =>
  ({
    eventVersion: 'v1',
    type,
    ts,
    decisionId: id,
    chosenOptionId: 'opt-b',
    rationale: 'because',
    by: 'planner',
  }) as unknown as DecisionEvent;

const NOW = new Date('2026-10-05T00:00:00.000Z');

describe('classifyDecision', () => {
  it('derives (a) without a timebox and (b) with one', () => {
    expect(classifyDecision(opened('DEC-1') as never)).toBe('a');
    expect(classifyDecision(opened('DEC-2', { timebox: 'P1D' }) as never)).toBe('b');
  });
  it('honours an explicit Class line, including (c)', () => {
    expect(classifyDecision(opened('DEC-3', { body: 'x\nClass: (c)\n' }) as never)).toBe('c');
  });
});

describe('buildOperatorDigest', () => {
  it('lists only decisions answered after the cutoff, with reverse hints', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1'),
        answered('DEC-1', '2026-10-04T12:00:00.000Z'),
        opened('DEC-2'),
        answered('DEC-2', '2026-10-01T12:00:00.000Z'),
      ],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.answered.map((a) => a.decisionId)).toEqual(['DEC-1']);
    expect(d.answered[0]!.reverse).toContain('cli-decisions answer DEC-1 opt-a');
  });

  it('marks auto-expired answers and lists unexpired timeboxed decisions', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', { timeboxExpiresAt: '2026-10-04T06:00:00.000Z' }),
        answered('DEC-1', '2026-10-04T06:00:01.000Z', 'auto-expired'),
        opened('DEC-2', {
          timeboxExpiresAt: '2026-10-05T10:00:00.000Z',
          autonomousFallbackOptionId: 'opt-a',
        }),
        opened('DEC-3', { timeboxExpiresAt: '2026-10-04T10:00:00.000Z' }),
      ],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.answered[0]!.answeredBy).toBe('auto-expired');
    expect(d.pending.map((p) => p.decisionId)).toEqual(['DEC-2']);
    expect(renderOperatorDigestMarkdown(d)).toContain('applies `opt-a` in about 10h');
  });

  it('extends a window via timebox-extended', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', { timeboxExpiresAt: '2026-10-04T10:00:00.000Z' }),
        {
          eventVersion: 'v1',
          type: 'timebox-extended',
          ts: '2026-10-04T09:00:00.000Z',
          decisionId: 'DEC-1',
          newTimebox: 'P2D',
          newTimeboxExpiresAt: '2026-10-06T00:00:00.000Z',
          previousTimeboxExpiresAt: '2026-10-04T10:00:00.000Z',
        } as unknown as DecisionEvent,
      ],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.pending).toHaveLength(1);
  });

  it('prints the recommended option for answered and pending decisions (AISDLC-1447)', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', { recommendedOptionId: 'opt-a' }),
        answered('DEC-1', '2026-10-04T12:00:00.000Z'),
        opened('DEC-2', {
          timeboxExpiresAt: '2026-10-05T10:00:00.000Z',
          recommendedOptionId: 'opt-b',
        }),
        opened('DEC-3'),
        answered('DEC-3', '2026-10-04T12:00:00.000Z'),
      ],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.answered.find((a) => a.decisionId === 'DEC-1')!.recommendedOptionId).toBe('opt-a');
    expect(d.answered.find((a) => a.decisionId === 'DEC-3')!.recommendedOptionId).toBeUndefined();
    expect(d.pending[0]!.recommendedOptionId).toBe('opt-b');
    const md = renderOperatorDigestMarkdown(d);
    expect(md).toContain('  - recommended: `opt-a`');
    expect(md).toContain('  - recommended: `opt-b`');
    expect(md.match(/recommended:/g)).toHaveLength(2);
  });

  it('AISDLC-1612: shows the scribe and the cited operator prompt when they differ', () => {
    const delegated = {
      ...(answered('DEC-1', '2026-10-04T12:00:00.000Z') as unknown as Record<string, unknown>),
      by: 'operator',
      recordedBy: 'planner-1',
      operatorPrompt: { uuid: 'u', sessionId: 's', timestamp: 't', quote: 'defer the Apple ID' },
    } as unknown as DecisionEvent;
    const same = {
      ...(answered('DEC-3', '2026-10-04T12:00:00.000Z') as unknown as Record<string, unknown>),
      recordedBy: 'planner',
    } as unknown as DecisionEvent;
    const d = buildOperatorDigest(
      [opened('DEC-1'), delegated, opened('DEC-3'), same],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    const md = renderOperatorDigestMarkdown(d);
    expect(md).toContain('(by operator, recorded by planner-1)');
    expect(md).toContain('  - operator prompt: "defer the Apple ID"');
    expect(md).toContain('(by planner)');
    expect(d.answered.find((a) => a.decisionId === 'DEC-3')!.recordedBy).toBeUndefined();
    expect(md).not.toContain('said before this record was written');
  });

  it('marks an operator prompt that is older than the decision record', () => {
    const early = {
      ...(answered('DEC-1', '2026-10-04T12:00:00.000Z') as unknown as Record<string, unknown>),
      by: 'operator',
      operatorPrompt: {
        uuid: 'u',
        sessionId: 's',
        timestamp: 't',
        quote: 'yes to both',
        beforeOpened: true,
      },
    } as unknown as DecisionEvent;
    const d = buildOperatorDigest([opened('DEC-1'), early], '2026-10-03T00:00:00.000Z', NOW);
    expect(renderOperatorDigestMarkdown(d)).toContain(
      '  - operator prompt: "yes to both" (said before this record was written; check that it matches)',
    );
  });

  it('renders empty sections', () => {
    const md = renderOperatorDigestMarkdown(buildOperatorDigest([], '2026-10-03T00:00:00Z', NOW));
    expect(md).toContain('## Decided (0)');
    expect(md).toContain('None.');
  });
});

describe('runOperatorDigest', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'op-digest-'));
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 's',
        options: [
          { id: 'opt-a', description: 'a' },
          { id: 'opt-b', description: 'b' },
        ],
      }),
      { workDir: dir },
    );
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        chosenOptionId: 'opt-a',
      }),
      { workDir: dir },
    );
    return dir;
  };

  it('defaults to 24h, --since wins, an invalid --since errors', () => {
    const dir = setup();
    try {
      const now = new Date(Date.now() + 3 * 3_600_000);
      expect(runOperatorDigest({ workDir: dir, now }).answered).toHaveLength(1);
      const far = new Date(Date.now() + 72 * 3_600_000);
      expect(runOperatorDigest({ workDir: dir, now: far }).answered).toHaveLength(0);
      expect(
        runOperatorDigest({ workDir: dir, now: far, since: '2020-01-01T00:00:00Z' }).answered,
      ).toHaveLength(1);
      expect(() => runOperatorDigest({ workDir: dir, since: 'nope' })).toThrow(/ISO timestamp/);
    } finally {
      removeFixtureDir(dir);
    }
  });

  it('states the 10-hour default timebox, and a config of window length and count changes it', () => {
    const dir = setup();
    try {
      const d = runOperatorDigest({ workDir: dir });
      expect(d.defaultTimeboxHours).toBe(10);
      expect(renderOperatorDigestMarkdown(d)).toMatch(/Default timebox: 10 hours/);
      mkdirSync(join(dir, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(dir, '.ai-sdlc', 'decisions-config.yaml'),
        'timeboxWindowHours: 3\ntimeboxWindowCount: 4\n',
      );
      expect(runOperatorDigest({ workDir: dir }).defaultTimeboxHours).toBe(12);
    } finally {
      removeFixtureDir(dir);
    }
  });

  it('--mark records the cutoff, the next run uses it, and no --mark writes nothing', () => {
    const dir = setup();
    try {
      const marker = join(resolveDecisionsDir(dir), 'last-digest.json');
      const t1 = new Date(Date.now() + 1000);
      runOperatorDigest({ workDir: dir, now: t1 });
      expect(existsSync(marker)).toBe(false);
      runOperatorDigest({ workDir: dir, now: t1, mark: true });
      expect(JSON.parse(readFileSync(marker, 'utf8')).at).toBe(t1.toISOString());
      const next = runOperatorDigest({ workDir: dir, now: new Date(t1.getTime() + 1000) });
      expect(next.since).toBe(t1.toISOString());
      expect(next.answered).toHaveLength(0);
      writeFileSync(marker, 'not json');
      expect(runOperatorDigest({ workDir: dir, now: t1 }).answered).toHaveLength(1);
    } finally {
      removeFixtureDir(dir);
    }
  });

  it('creates the decisions directory when marking on an empty repo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'op-digest-empty-'));
    try {
      runOperatorDigest({ workDir: dir, mark: true });
      expect(existsSync(join(resolveDecisionsDir(dir), 'last-digest.json'))).toBe(true);
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('buildOperatorDigest edges', () => {
  it('skips answers without an opened event, ignores the exact cutoff, flags hard-to-reverse', () => {
    const d = buildOperatorDigest(
      [
        answered('DEC-9', '2026-10-04T12:00:00.000Z'),
        opened('DEC-1', { reversible: false }),
        answered('DEC-1', '2026-10-03T00:00:00.000Z'),
        opened('DEC-2', { reversible: false }),
        answered('DEC-2', '2026-10-04T00:00:00.000Z'),
        opened('DEC-3', { body: 'Class: a' }),
      ],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.answered.map((a) => a.decisionId)).toEqual(['DEC-2']);
    expect(d.answered[0]!.reverse).toContain('marked hard to reverse');
    expect(classifyDecision(opened('DEC-3', { body: 'Class: a' }) as never)).toBe('a');
  });

  it('says so when a pending decision has no fallback', () => {
    const md = renderOperatorDigestMarkdown(
      buildOperatorDigest(
        [opened('DEC-1', { timeboxExpiresAt: '2026-10-05T10:00:00.000Z' })],
        '2026-10-03T00:00:00.000Z',
        NOW,
      ),
    );
    expect(md).toContain('nothing (no fallback)');
  });
});

describe('digest flags and marker safety', () => {
  it('flags control-surface class (a) decisions and unrecognised authors, without blocking', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', { summary: 'Loosen the pre-push hook for executors' }),
        { ...answered('DEC-1', '2026-10-04T12:00:00.000Z'), by: 'some-executor' } as DecisionEvent,
      ],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.answered).toHaveLength(1);
    expect(d.answered[0]!.flags).toHaveLength(2);
    expect(renderOperatorDigestMarkdown(d)).toContain('FLAG: names a governance');
  });

  it('does not flag a planner-authored routine decision', () => {
    const d = buildOperatorDigest(
      [opened('DEC-1'), answered('DEC-1', '2026-10-04T12:00:00.000Z')],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.answered[0]!.flags).toEqual([]);
  });

  it('ignores a marker dated in the future', () => {
    const dir = mkdtempSync(join(tmpdir(), 'op-digest-future-'));
    try {
      mkdirSync(resolveDecisionsDir(dir), { recursive: true });
      writeFileSync(
        join(resolveDecisionsDir(dir), 'last-digest.json'),
        JSON.stringify({ at: '2999-01-01T00:00:00Z' }),
      );
      const now = new Date('2026-10-05T00:00:00Z');
      expect(runOperatorDigest({ workDir: dir, now }).since).toBe('2026-10-04T00:00:00.000Z');
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('provenance and DEC-0053 flags', () => {
  const events = [
    opened('DEC-1', { summary: 'Plain choice', by: 'planner' }),
    { ...answered('DEC-1', '2026-10-04T12:00:00.000Z'), by: 'planner' } as DecisionEvent,
  ];
  const since = '2026-10-03T00:00:00.000Z';

  it('shows PR and merge commit next to the claimed author, and says --by is not authentication', () => {
    const md = renderOperatorDigestMarkdown(
      buildOperatorDigest(events, since, NOW, () => ({ commit: 'abcdef1234567890', pr: 1234 })),
    );
    expect(md).toContain('PR #1234, commit abcdef12, claimed author planner');
    expect(md).toContain('--by is not authentication');
  });

  it('flags a record that is not on main', () => {
    const d = buildOperatorDigest(events, since, NOW, () => null);
    expect(d.answered[0]!.flags).toContain('record is not on main, so it is not authority yet');
    expect(renderOperatorDigestMarkdown(d)).toContain('NOT on main');
  });

  it('flags an untagged control-surface decision whatever its Class line says', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', {
          summary: 'Relax the required checks ruleset',
          body: 'Class: (b)',
          by: 'planner',
        }),
        { ...answered('DEC-1', '2026-10-04T12:00:00.000Z'), by: 'planner' } as DecisionEvent,
      ],
      since,
      NOW,
    );
    expect(d.answered[0]!.flags.join(' ')).toContain('carries no --governance-change tag');
  });

  it('does not flag a tagged decision, and checks the opener of an auto-expired one', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', {
          summary: 'Relax a hook',
          by: 'some-executor',
          governanceChange: { kind: 'weakening', weakeningOptionIds: ['opt-a'] },
          timeboxExpiresAt: '2026-10-04T06:00:00.000Z',
        }),
        answered('DEC-1', '2026-10-04T06:00:01.000Z', 'auto-expired'),
      ],
      since,
      NOW,
    );
    expect(d.answered[0]!.flags).toEqual([
      'author "some-executor" is not a recognised planner or operator identity',
    ]);
  });

  it('does not accept a prefix-only author name', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', { by: 'planner-impersonator' }),
        {
          ...answered('DEC-1', '2026-10-04T12:00:00.000Z'),
          by: 'planner-impersonator',
        } as DecisionEvent,
      ],
      since,
      NOW,
    );
    expect(d.answered[0]!.flags.join(' ')).toContain('not a recognised');
  });
});

describe('gitProvenanceResolver', () => {
  it('returns null outside a git repo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'op-digest-git-'));
    try {
      expect(gitProvenanceResolver(dir)('DEC-0001')).toBeNull();
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('gitProvenanceResolver in a real repo', () => {
  it('finds the oldest commit that added the id and parses the PR number', async () => {
    const { execFileSync } = await import('node:child_process');
    const dir = mkdtempSync(join(tmpdir(), 'op-digest-repo-'));
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    try {
      git('init', '-q', '-b', 'main');
      git('config', 'user.email', 't@example.com');
      git('config', 'user.name', 't');
      git('config', 'commit.gpgsign', 'false');
      const logDir = join(dir, '.ai-sdlc', '_decisions');
      mkdirSync(logDir, { recursive: true });
      writeFileSync(join(logDir, 'events.jsonl'), '{"decisionId":"DEC-0001"}\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'docs: file a decision (#77)');
      writeFileSync(
        join(logDir, 'events.jsonl'),
        '{"decisionId":"DEC-0001"}\n{"decisionId":"DEC-0002"}\n',
      );
      git('commit', '-qam', 'docs: later');
      const found = gitProvenanceResolver(dir, 'HEAD')('DEC-0001');
      expect(found?.pr).toBe(77);
      expect(found?.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(gitProvenanceResolver(dir, 'HEAD')('DEC-0002')?.pr).toBeNull();
      expect(gitProvenanceResolver(dir, 'HEAD')('DEC-0009')).toBeNull();
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('governance config changes in the digest (AISDLC-720.1)', () => {
  it('lists merged governance config changes with their PR, ignoring runtime artifacts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'op-digest-gov-'));
    try {
      const git = (...a: string[]) =>
        execFileSync('git', a, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
      git('init', '-q', '-b', 'main');
      git('config', 'user.email', 't@example.com');
      git('config', 'user.name', 't');
      git('config', 'commit.gpgsign', 'false');
      const commit = (file: string, msg: string) => {
        mkdirSync(join(dir, file, '..'), { recursive: true });
        writeFileSync(join(dir, file), msg);
        git('add', '-A');
        git('commit', '-q', '-m', msg);
      };
      commit('.ai-sdlc/agent-role.yaml', 'chore: loosen role (#41)');
      commit('.ai-sdlc/attestations/x.json', 'chore: attestation (#42)');
      commit('.github/workflows/ci.yml', 'ci: edit workflow (#43)');
      commit('src/a.ts', 'feat: unrelated (#44)');

      const changes = gitGovernanceChangeResolver(dir, 'main')('2000-01-01T00:00:00Z');
      expect(changes.map((c) => c.pr).sort()).toEqual([41, 43]);
      expect(changes.find((c) => c.pr === 41)?.files).toEqual(['.ai-sdlc/agent-role.yaml']);

      const digest = runOperatorDigest({
        workDir: dir,
        since: '2000-01-01T00:00:00Z',
        provenance: () => null,
        governanceChanges: gitGovernanceChangeResolver(dir, 'main'),
      });
      expect(digest.governanceChanges).toHaveLength(2);
      const md = renderOperatorDigestMarkdown(digest);
      expect(md).toContain('## Governance config changes merged (2)');
      expect(md).toContain('PR #41');
      expect(md).toContain('PR #43');
      expect(md).not.toContain('PR #42');
      expect(md).not.toContain('PR #44');
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('PRs needing a human section (AISDLC-888)', () => {
  const row = {
    number: 12,
    title: 'feat: x [needs-human-attention]',
    reason: 'title-marker' as const,
    ageMs: 30 * 3_600_000,
    draft: true,
    mergeState: 'CLEAN',
    openFindings: 2,
    stalled: true,
  };

  it('renders the section when rows exist and omits it otherwise', () => {
    const d = buildOperatorDigest([], '2026-10-03T00:00:00Z', NOW);
    expect(renderOperatorDigestMarkdown(d)).not.toContain('PRs needing a human');
    const md = renderOperatorDigestMarkdown({ ...d, humanPrs: [row] });
    expect(md).toContain('## PRs needing a human (1)');
    expect(md).toContain('PR #12');
    expect(md).toContain('2 open finding(s)');
    expect(md).toContain('older than 24h');
    expect(renderOperatorDigestMarkdown({ ...d, humanPrs: [] })).not.toContain(
      'PRs needing a human',
    );
  });

  it('runOperatorDigest attaches rows only when non-empty', () => {
    const dir = mkdtempSync(join(tmpdir(), 'op-digest-hp-'));
    const common = { workDir: dir, now: NOW, provenance: () => null, governanceChanges: () => [] };
    try {
      expect(runOperatorDigest({ ...common, humanPrs: () => [row] }).humanPrs).toEqual([row]);
      expect(runOperatorDigest({ ...common, humanPrs: () => [] }).humanPrs).toBeUndefined();
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('spend block (AISDLC-885)', () => {
  it('lists spend since the cutoff and mark resets the window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dg-spend-'));
    try {
      const { usageDir } = writeSpendFixture(dir);
      const t1 = new Date('2026-10-16T12:00:00Z');
      const opts = { workDir: dir, provenance: () => null, governanceChanges: () => [] };
      const first = await attachSpend(runOperatorDigest({ ...opts, now: t1, mark: true }), dir, {
        usageDir,
      });
      const md = renderOperatorDigestMarkdown(first);
      expect(md).toContain('Spend since last digest');
      expect(md).toContain('#7: 145 tokens (developer 120, rung 4 145)');
      const next = await attachSpend(
        runOperatorDigest({ ...opts, now: new Date(t1.getTime() + 1000) }),
        dir,
        { usageDir },
      );
      expect(next.spend).toEqual([]);
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('superseded group (AISDLC-1162)', () => {
  it('lists supersessions since the cutoff in their own group', () => {
    const sup = (ts: string): DecisionEvent =>
      ({
        eventVersion: 'v1',
        type: 'superseded',
        ts,
        decisionId: 'DEC-0001',
        supersededBy: 'DEC-0002',
        reason: 'overruled',
      }) as unknown as DecisionEvent;
    const events = [opened('DEC-0001'), sup('2026-10-05T00:00:00.000Z')];
    const d = buildOperatorDigest(events, '2026-10-04T12:00:00.000Z');
    expect(d.superseded).toHaveLength(1);
    expect(d.answered).toHaveLength(0);
    const md = renderOperatorDigestMarkdown(d);
    expect(md).toContain('## Superseded (1)');
    expect(md).toContain('superseded by DEC-0002: overruled');
    const old = buildOperatorDigest(events, '2026-10-06T00:00:00.000Z');
    expect(old.superseded).toHaveLength(0);
  });
});

describe('withdrawn group (AISDLC-1501)', () => {
  const withdrawn = (id: string, ts: string): DecisionEvent =>
    ({
      eventVersion: 'v1',
      type: 'decision-withdrawn',
      ts,
      decisionId: id,
      reason: 'executor is gone',
      by: 'planner',
    }) as unknown as DecisionEvent;
  const boxed = { timebox: 'P7D', timeboxExpiresAt: '2026-10-09T00:00:00.000Z' };

  it('lists actor and reason and drops the decision from pending', () => {
    const d = buildOperatorDigest(
      [opened('DEC-0001', boxed), withdrawn('DEC-0001', '2026-10-04T12:00:00.000Z')],
      '2026-10-04T06:00:00.000Z',
      NOW,
    );
    expect(d.pending).toEqual([]);
    expect(d.withdrawn).toMatchObject([
      { decisionId: 'DEC-0001', actor: 'planner', reason: 'executor is gone' },
    ]);
    const md = renderOperatorDigestMarkdown(d);
    expect(md).toContain('## Withdrawn (1)');
    expect(md).toContain('withdrawn by planner: executor is gone');
  });

  it('omits a withdrawal before the cutoff and still keeps it out of pending', () => {
    const d = buildOperatorDigest(
      [opened('DEC-0001', boxed), withdrawn('DEC-0001', '2026-10-04T01:00:00.000Z')],
      '2026-10-04T06:00:00.000Z',
      NOW,
    );
    expect(d.withdrawn).toEqual([]);
    expect(d.pending).toEqual([]);
    expect(renderOperatorDigestMarkdown(d)).not.toContain('## Withdrawn');
  });

  it('keeps whichever event closed the decision first', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-0001'),
        answered('DEC-0001', '2026-10-04T10:00:00.000Z'),
        withdrawn('DEC-0001', '2026-10-04T11:00:00.000Z'),
        opened('DEC-0002'),
        withdrawn('DEC-0002', '2026-10-04T10:00:00.000Z'),
        answered('DEC-0002', '2026-10-04T11:00:00.000Z'),
      ],
      '2026-10-04T06:00:00.000Z',
      NOW,
    );
    expect(d.answered.map((a) => a.decisionId)).toEqual(['DEC-0001']);
    expect(d.withdrawn?.map((w) => w.decisionId)).toEqual(['DEC-0002']);
  });
});

describe('per-PR alarm counts (AISDLC-1594)', () => {
  it('counts alarm records by cause in the digest', () => {
    const d = buildOperatorDigest(
      [
        opened('DEC-1', { scope: 'kpi-alarm:late-pr' }),
        opened('DEC-2', { scope: 'kpi-alarm:late-pr' }),
        opened('DEC-3', { scope: 'kpi-alarm:duplicate-gate-run' }),
      ],
      '2026-10-03T00:00:00.000Z',
      NOW,
    );
    expect(d.kpiAlarms).toEqual({
      'late-pr': 2,
      'push-before-verdict': 0,
      'duplicate-gate-run': 1,
    });
    const md = renderOperatorDigestMarkdown(d);
    expect(md).toContain('## KPI alarms by cause');
    expect(md).toContain('late-pr 2, push-before-verdict 0, duplicate-gate-run 1');
  });
});
