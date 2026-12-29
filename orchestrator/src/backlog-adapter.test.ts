import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  parseBacklogTask,
  loadBacklogTaskFromRoot,
  mapBacklogTaskToAdmissionInput,
  loadSoulTracks,
  extractCodeAreaFromReferences,
  parseBodyReferences,
  type BacklogTaskSnapshot,
} from './backlog-adapter.js';
import { deriveHcDecision, deriveHcExplicit } from './admission-hc.js';

const FIXTURE = `---
id: AISDLC-42
title: Add Backlog tracker adapter
status: To Do
priority: high
labels:
  - priority:p1
  - size:M
  - track:reflect
  - source:rfc
created_date: '2026-04-25 09:00'
updated_date: '2026-04-25 09:00'
created_by: alice
references:
  - orchestrator/src/admission-score.ts
  - orchestrator/src/cli-admit.ts
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement the Backlog.md tracker adapter so admission scoring works on
non-GitHub trackers.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [x] #1 Frontmatter parser handles labels, references, dates
- [x] #2 Label-mapping table covers priority/size/track/source
- [ ] #3 Quality flags surface zombie closes
- [ ] #4 cli-admit dispatch picks the right tracker
- [ ] #5 --config-root resolves cross-repo enrichment
<!-- AC:END -->
`;

function snapWith(overrides: Partial<BacklogTaskSnapshot>): BacklogTaskSnapshot {
  return {
    id: 'TASK-1',
    numericId: 1,
    title: 't',
    description: '',
    status: 'To Do',
    priority: null,
    labels: [],
    createdDate: '2026-04-25 09:00',
    updatedDate: '2026-04-25 09:00',
    acceptanceCriteria: [],
    references: [],
    bodyReferences: [],
    dependencies: [],
    ...overrides,
  };
}

describe('parseBacklogTask', () => {
  it('parses frontmatter, description, and AC checklist', () => {
    const snap = parseBacklogTask(FIXTURE);
    expect(snap.id).toBe('AISDLC-42');
    expect(snap.numericId).toBe(42);
    expect(snap.title).toBe('Add Backlog tracker adapter');
    expect(snap.status).toBe('To Do');
    expect(snap.priority).toBe('high');
    expect(snap.labels).toEqual(['priority:p1', 'size:M', 'track:reflect', 'source:rfc']);
    expect(snap.references).toHaveLength(2);
    expect(snap.createdBy).toBe('alice');
    expect(snap.acceptanceCriteria).toHaveLength(5);
    expect(snap.acceptanceCriteria[0]).toEqual({
      index: 1,
      text: 'Frontmatter parser handles labels, references, dates',
      checked: true,
    });
    expect(snap.acceptanceCriteria[2].checked).toBe(false);
    expect(snap.description).toContain('Implement the Backlog.md tracker adapter');
  });

  it('throws on missing frontmatter', () => {
    expect(() => parseBacklogTask('no frontmatter here')).toThrow(/missing YAML frontmatter/);
  });

  it('throws on missing id', () => {
    const noId = '---\ntitle: No id\n---\n\nbody';
    expect(() => parseBacklogTask(noId)).toThrow(/missing `id`/);
  });

  it('handles empty acceptance criteria gracefully', () => {
    const minimal = `---\nid: AISDLC-1\ntitle: t\nstatus: To Do\n---\n\n## Description\n\nfoo`;
    const snap = parseBacklogTask(minimal);
    expect(snap.acceptanceCriteria).toEqual([]);
  });

  it('handles inline `[]` empty labels', () => {
    const fm = `---\nid: AISDLC-2\ntitle: t\nstatus: To Do\nlabels: []\n---\n\nbody`;
    const snap = parseBacklogTask(fm);
    expect(snap.labels).toEqual([]);
  });
});

describe('loadBacklogTaskFromRoot', () => {
  it('finds a task in backlog/tasks/', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'backlog-load-'));
    try {
      mkdirSync(join(tmp, 'backlog', 'tasks'), { recursive: true });
      writeFileSync(
        join(tmp, 'backlog', 'tasks', 'aisdlc-7 - Hello.md'),
        `---\nid: AISDLC-7\ntitle: Hello\nstatus: To Do\n---\n`,
      );
      const snap = loadBacklogTaskFromRoot(tmp, 'AISDLC-7');
      expect(snap?.id).toBe('AISDLC-7');
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('finds a completed task in backlog/completed/', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'backlog-load-'));
    try {
      mkdirSync(join(tmp, 'backlog', 'completed'), { recursive: true });
      writeFileSync(
        join(tmp, 'backlog', 'completed', 'aisdlc-9 - Done.md'),
        `---\nid: AISDLC-9\ntitle: Done\nstatus: Done\n---\n`,
      );
      expect(loadBacklogTaskFromRoot(tmp, 'AISDLC-9')?.id).toBe('AISDLC-9');
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('returns undefined when no matching file exists', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'backlog-load-'));
    try {
      expect(loadBacklogTaskFromRoot(tmp, 'NOPE-1')).toBeUndefined();
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('matches a file whose name uses a `.` separator (id.md form)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'backlog-load-'));
    try {
      mkdirSync(join(tmp, 'backlog', 'tasks'), { recursive: true });
      writeFileSync(
        join(tmp, 'backlog', 'tasks', 'aisdlc-11.md'),
        `---\nid: AISDLC-11\ntitle: dot form\nstatus: To Do\n---\n`,
      );
      expect(loadBacklogTaskFromRoot(tmp, 'AISDLC-11')?.id).toBe('AISDLC-11');
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('skips non-matching files in the same directory', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'backlog-load-'));
    try {
      mkdirSync(join(tmp, 'backlog', 'tasks'), { recursive: true });
      // Place a non-matching file FIRST in alphabetical order so
      // readdirSync iterates past it before reaching the target.
      // This exercises the entry-filter `continue` branch.
      writeFileSync(
        join(tmp, 'backlog', 'tasks', 'aisdlc-1 - First.md'),
        `---\nid: AISDLC-1\ntitle: First\nstatus: To Do\n---\n`,
      );
      writeFileSync(
        join(tmp, 'backlog', 'tasks', 'aisdlc-7 - Hello.md'),
        `---\nid: AISDLC-7\ntitle: Hello\nstatus: To Do\n---\n`,
      );
      expect(loadBacklogTaskFromRoot(tmp, 'AISDLC-7')?.id).toBe('AISDLC-7');
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });
});

describe('parseBacklogTask — frontmatter edge cases', () => {
  it('skips blank lines and comment lines in frontmatter', () => {
    const fixture = `---
# This is a comment

id: AISDLC-50
title: Has comment

status: To Do
---

body`;
    const snap = parseBacklogTask(fixture);
    expect(snap.id).toBe('AISDLC-50');
    expect(snap.title).toBe('Has comment');
  });

  it('skips lines that do not match `key: value` shape', () => {
    const fixture = `---
id: AISDLC-51
this line is not a key value pair
title: Survives malformed lines
status: To Do
---

body`;
    const snap = parseBacklogTask(fixture);
    expect(snap.id).toBe('AISDLC-51');
    expect(snap.title).toBe('Survives malformed lines');
  });
});

describe('mapBacklogTaskToAdmissionInput — label mapping', () => {
  it('priority:p0 → explicitPriority 1.0', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['priority:p0'] }));
    expect(m.priorityInputOverrides.explicitPriority).toBe(1.0);
  });

  it('priority:p1 → 0.75, priority:p2 → 0.5, priority:p3 → 0.25', () => {
    expect(
      mapBacklogTaskToAdmissionInput(snapWith({ labels: ['priority:p1'] })).priorityInputOverrides
        .explicitPriority,
    ).toBe(0.75);
    expect(
      mapBacklogTaskToAdmissionInput(snapWith({ labels: ['priority:p2'] })).priorityInputOverrides
        .explicitPriority,
    ).toBe(0.5);
    expect(
      mapBacklogTaskToAdmissionInput(snapWith({ labels: ['priority:p3'] })).priorityInputOverrides
        .explicitPriority,
    ).toBe(0.25);
  });

  it('falls back to frontmatter priority field when no priority:p* label', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ priority: 'high' }));
    expect(m.priorityInputOverrides.explicitPriority).toBe(0.75);
  });

  it('size:S/M/L/XL → complexity 2/5/7/9', () => {
    const get = (label: string) =>
      mapBacklogTaskToAdmissionInput(snapWith({ labels: [label] })).priorityInputOverrides
        .complexity;
    expect(get('size:S')).toBe(2);
    expect(get('size:M')).toBe(5);
    expect(get('size:L')).toBe(7);
    expect(get('size:XL')).toBe(9);
  });

  it('source:rfc → soulAlignment 0.9', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['source:rfc'] }));
    expect(m.priorityInputOverrides.soulAlignment).toBe(0.9);
  });

  it('governance/compliance → soulAlignment 0.85', () => {
    expect(
      mapBacklogTaskToAdmissionInput(snapWith({ labels: ['governance'] })).priorityInputOverrides
        .soulAlignment,
    ).toBe(0.85);
  });

  it('track:* uses soul-tracks.json overrides', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['track:enchantment'] }), {
      soulTracks: { 'track:enchantment': 0.85 },
    });
    expect(m.priorityInputOverrides.soulAlignment).toBe(0.85);
  });

  it('default soul-track for track:ops is 0.55', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['track:ops'] }));
    expect(m.priorityInputOverrides.soulAlignment).toBe(0.55);
  });

  it('bug → bugSeverity 3', () => {
    expect(
      mapBacklogTaskToAdmissionInput(snapWith({ labels: ['bug'] })).priorityInputOverrides
        .bugSeverity,
    ).toBe(3);
  });

  it('security → bugSeverity 5 + soulAlignment floor 0.7', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['security'] }));
    expect(m.priorityInputOverrides.bugSeverity).toBe(5);
    expect(m.priorityInputOverrides.soulAlignment).toBe(0.7);
  });

  it('critical / p0 label promotes bugSeverity to ≥ 5', () => {
    const fromCritical = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['critical'] }));
    expect(fromCritical.priorityInputOverrides.bugSeverity).toBe(5);
    const fromP0 = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['p0'] }));
    expect(fromP0.priorityInputOverrides.bugSeverity).toBe(5);
    // Layered with `bug` (severity 3) → critical wins.
    const layered = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['bug', 'critical'] }));
    expect(layered.priorityInputOverrides.bugSeverity).toBe(5);
  });

  it('source:*-tonight → demandSignal 0.7 + competitiveDrift bump', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ labels: ['source:s186-tonight'] }));
    expect(m.priorityInputOverrides.demandSignal).toBe(0.7);
    expect(m.priorityInputOverrides.competitiveDrift).toBeCloseTo(0.2, 6);
  });

  it('scope:v1-ship + tonight → competitiveDrift saturates near 0.8', () => {
    const m = mapBacklogTaskToAdmissionInput(
      snapWith({ labels: ['scope:v1-ship', 'source:s1-tonight'] }),
    );
    expect(m.priorityInputOverrides.competitiveDrift).toBeCloseTo(0.8, 6);
  });

  it('competitiveDrift caps at 1.0', () => {
    const m = mapBacklogTaskToAdmissionInput(
      snapWith({
        labels: ['scope:v1-ship', 'source:a-tonight', 'source:b-tonight', 'source:c-tonight'],
      }),
    );
    expect(m.priorityInputOverrides.competitiveDrift).toBe(1);
  });

  it('multiple references → builderConviction 0.7', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ references: ['a.ts', 'b.ts'] }));
    expect(m.priorityInputOverrides.builderConviction).toBe(0.7);
  });

  it('single reference → builderConviction 0.6', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ references: ['a.ts'] }));
    expect(m.priorityInputOverrides.builderConviction).toBe(0.6);
  });

  it('OWNER author-association when createdBy is in maintainers list', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ createdBy: 'alice' }), {
      maintainers: ['alice'],
    });
    expect(m.input.authorAssociation).toBe('OWNER');
  });

  it('MEMBER author-association by default', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ createdBy: 'bob' }));
    expect(m.input.authorAssociation).toBe('MEMBER');
  });
});

describe('mapBacklogTaskToAdmissionInput — AC progress + quality flags', () => {
  function snapACs(total: number, checked: number, status = 'Done'): BacklogTaskSnapshot {
    return snapWith({
      status,
      acceptanceCriteria: Array.from({ length: total }, (_, i) => ({
        index: i + 1,
        text: `ac ${i + 1}`,
        checked: i < checked,
      })),
    });
  }

  it('derives complexity from AC count when no size label is present', () => {
    const m = mapBacklogTaskToAdmissionInput(snapACs(7, 7, 'To Do'));
    // 1 + 7 × 0.6 = 5.2
    expect(m.priorityInputOverrides.complexity).toBeCloseTo(5.2, 6);
  });

  it('AC complexity caps at 9', () => {
    const m = mapBacklogTaskToAdmissionInput(snapACs(20, 0, 'To Do'));
    expect(m.priorityInputOverrides.complexity).toBe(9);
  });

  it('size label wins over AC-derived complexity', () => {
    const snap = { ...snapACs(20, 0, 'To Do'), labels: ['size:S'] };
    const m = mapBacklogTaskToAdmissionInput(snap);
    expect(m.priorityInputOverrides.complexity).toBe(2);
  });

  it('Done with all ACs checked → no quality flag', () => {
    const m = mapBacklogTaskToAdmissionInput(snapACs(5, 5, 'Done'));
    expect(m.qualityFlags).toEqual([]);
    expect(m.priorityInputOverrides.defectRiskFactor).toBeUndefined();
    expect(m.priorityInputOverrides.qualityFlags).toBeUndefined();
  });

  it('Done with 5/7 checked → medium-severity zombie close + defectRiskFactor 0.15', () => {
    const m = mapBacklogTaskToAdmissionInput(snapACs(7, 5, 'Done'));
    expect(m.qualityFlags).toHaveLength(1);
    expect(m.qualityFlags[0].kind).toBe('unchecked-acs-on-done');
    expect(m.qualityFlags[0].severity).toBe('medium');
    expect(m.qualityFlags[0].detail).toBe('2/7 ACs unchecked');
    expect(m.priorityInputOverrides.defectRiskFactor).toBe(0.15);
    expect(m.priorityInputOverrides.qualityFlags).toEqual(m.qualityFlags);
  });

  it('Done with 0/5 checked → high-severity zombie close + defectRiskFactor 0.3', () => {
    const m = mapBacklogTaskToAdmissionInput(snapACs(5, 0, 'Done'));
    expect(m.qualityFlags[0].severity).toBe('high');
    expect(m.priorityInputOverrides.defectRiskFactor).toBe(0.3);
  });

  it('To Do with 0/5 checked → no flag (only Done qualifies as zombie)', () => {
    const m = mapBacklogTaskToAdmissionInput(snapACs(5, 0, 'To Do'));
    expect(m.qualityFlags).toEqual([]);
  });
});

describe('mapBacklogTaskToAdmissionInput — body construction', () => {
  it('renders Description + ### Complexity + ### Acceptance Criteria into body', () => {
    const m = mapBacklogTaskToAdmissionInput(
      snapWith({
        description: 'A short description.',
        labels: ['size:M'],
        acceptanceCriteria: [
          { index: 1, text: 'first', checked: true },
          { index: 2, text: 'second', checked: false },
        ],
      }),
    );
    expect(m.input.body).toContain('A short description.');
    expect(m.input.body).toContain('### Complexity\n\n5');
    expect(m.input.body).toContain('### Acceptance Criteria');
    expect(m.input.body).toContain('- [x] first');
    expect(m.input.body).toContain('- [ ] second');
  });
});

describe('mapBacklogTaskToAdmissionInput — date normalisation', () => {
  it('coerces "2026-04-25 09:00" to ISO', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({}));
    expect(m.input.createdAt).toBe('2026-04-25T09:00:00Z');
  });
});

describe('loadMaintainers', () => {
  it('returns empty array when file is absent', async () => {
    const { loadMaintainers } = await import('./backlog-adapter.js');
    const tmp = mkdtempSync(join(tmpdir(), 'maintainers-'));
    try {
      expect(loadMaintainers(tmp)).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('reads `maintainers:` keyed list of strings', async () => {
    const { loadMaintainers } = await import('./backlog-adapter.js');
    const tmp = mkdtempSync(join(tmpdir(), 'maintainers-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tmp, '.ai-sdlc', 'maintainers.yaml'),
        'maintainers:\n  - alice\n  - bob\n',
      );
      expect(loadMaintainers(tmp)).toEqual(['alice', 'bob']);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('reads a bare top-level YAML list', async () => {
    const { loadMaintainers } = await import('./backlog-adapter.js');
    const tmp = mkdtempSync(join(tmpdir(), 'maintainers-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(join(tmp, '.ai-sdlc', 'maintainers.yaml'), '- alice\n- bob\n');
      expect(loadMaintainers(tmp)).toEqual(['alice', 'bob']);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('reads list of objects with `login` (forward-compat metadata shape)', async () => {
    const { loadMaintainers } = await import('./backlog-adapter.js');
    const tmp = mkdtempSync(join(tmpdir(), 'maintainers-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tmp, '.ai-sdlc', 'maintainers.yaml'),
        'maintainers:\n  - login: alice\n    role: owner\n  - login: bob\n',
      );
      expect(loadMaintainers(tmp)).toEqual(['alice', 'bob']);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('skips entries with empty / whitespace-only logins', async () => {
    const { loadMaintainers } = await import('./backlog-adapter.js');
    const tmp = mkdtempSync(join(tmpdir(), 'maintainers-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tmp, '.ai-sdlc', 'maintainers.yaml'),
        'maintainers:\n  - alice\n  - "   "\n  - bob\n',
      );
      expect(loadMaintainers(tmp)).toEqual(['alice', 'bob']);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('returns [] when YAML is valid but neither a top-level list nor `maintainers:` keyed', async () => {
    const { loadMaintainers } = await import('./backlog-adapter.js');
    const tmp = mkdtempSync(join(tmpdir(), 'maintainers-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      // Valid YAML scalar / object that doesn't match any expected shape.
      writeFileSync(join(tmp, '.ai-sdlc', 'maintainers.yaml'), 'unrelated: value\n');
      expect(loadMaintainers(tmp)).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('returns [] on malformed YAML without throwing', async () => {
    const { loadMaintainers } = await import('./backlog-adapter.js');
    const tmp = mkdtempSync(join(tmpdir(), 'maintainers-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(join(tmp, '.ai-sdlc', 'maintainers.yaml'), '{not: [valid yaml');
      expect(loadMaintainers(tmp)).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });
});

describe('loadSoulTracks', () => {
  it('returns empty object when file absent', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'soul-tracks-'));
    try {
      expect(loadSoulTracks(tmp)).toEqual({});
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('reads valid JSON and filters to numeric values in [0,1]', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'soul-tracks-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(tmp, '.ai-sdlc', 'soul-tracks.json'),
        JSON.stringify({
          'track:enchantment': 0.85,
          'track:reflect': 0.9,
          'track:bogus': 1.5, // out of range
          'track:wrong-type': 'high',
        }),
      );
      const tracks = loadSoulTracks(tmp);
      expect(tracks).toEqual({
        'track:enchantment': 0.85,
        'track:reflect': 0.9,
      });
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });

  it('returns empty on malformed JSON without throwing', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'soul-tracks-'));
    try {
      mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
      writeFileSync(join(tmp, '.ai-sdlc', 'soul-tracks.json'), '{not json');
      expect(loadSoulTracks(tmp)).toEqual({});
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });
});

// ── extractCodeAreaFromReferences fixture tests ─────────────────────

describe('extractCodeAreaFromReferences', () => {
  it('returns undefined for an empty references list', () => {
    expect(extractCodeAreaFromReferences([])).toBeUndefined();
  });

  it('returns undefined when references contain no file paths (only URLs / IDs)', () => {
    expect(
      extractCodeAreaFromReferences(['https://example.com/design', 'AISDLC-42', 'RFC-0008']),
    ).toBeUndefined();
  });

  it('single-prefix: all refs under same directory → returns that directory', () => {
    const refs = [
      'pipeline-cli/src/orchestrator/filters/chain.ts',
      'pipeline-cli/src/orchestrator/filters/blocked.ts',
      'pipeline-cli/src/orchestrator/loop.ts',
    ];
    expect(extractCodeAreaFromReferences(refs)).toBe('pipeline-cli/src/orchestrator');
  });

  it('single ref → returns its parent directory', () => {
    expect(extractCodeAreaFromReferences(['orchestrator/src/admission-score.ts'])).toBe(
      'orchestrator/src',
    );
  });

  it('single ref that is a directory path → returns it as-is', () => {
    expect(extractCodeAreaFromReferences(['pipeline-cli/src/orchestrator/'])).toBe(
      'pipeline-cli/src/orchestrator',
    );
  });

  it('multi-prefix: refs spanning different top-level dirs → undefined (no common ancestor)', () => {
    const refs = ['pipeline-cli/src/dor/evaluate.ts', 'orchestrator/src/admission-score.ts'];
    // No common segment → undefined
    expect(extractCodeAreaFromReferences(refs)).toBeUndefined();
  });

  it('mixed depth: refs in same top-level package but different subdirs → package common prefix', () => {
    const refs = [
      'pipeline-cli/src/dor/evaluate.ts',
      'pipeline-cli/src/orchestrator/loop.ts',
      'pipeline-cli/src/types.ts',
    ];
    expect(extractCodeAreaFromReferences(refs)).toBe('pipeline-cli/src');
  });

  it('strips backtick wrapping before processing', () => {
    expect(extractCodeAreaFromReferences(['`pipeline-cli/src/dor/evaluate.ts`'])).toBe(
      'pipeline-cli/src/dor',
    );
  });

  it('ignores URL refs mixed with path refs', () => {
    const refs = [
      'https://github.com/org/repo',
      'pipeline-cli/src/dor/types.ts',
      'pipeline-cli/src/dor/evaluate.ts',
    ];
    expect(extractCodeAreaFromReferences(refs)).toBe('pipeline-cli/src/dor');
  });

  it('ignores AISDLC IDs mixed with path refs', () => {
    const refs = ['AISDLC-115', 'pipeline-cli/src/orchestrator/filters/chain.ts'];
    expect(extractCodeAreaFromReferences(refs)).toBe('pipeline-cli/src/orchestrator/filters');
  });
});

// ── parseBodyReferences fixture tests ──────────────────────────────

describe('parseBodyReferences', () => {
  it('returns empty array when no ## References section exists', () => {
    expect(parseBodyReferences('## Description\n\nfoo')).toEqual([]);
  });

  it('extracts backtick-quoted paths from bullet items', () => {
    const body = `## References\n\n- \`pipeline-cli/src/orchestrator/filters/\` (existing filters)\n- \`pipeline-cli/src/orchestrator/loop.ts\` (where filter chain is wired)\n`;
    expect(parseBodyReferences(body)).toEqual([
      'pipeline-cli/src/orchestrator/filters/',
      'pipeline-cli/src/orchestrator/loop.ts',
    ]);
  });

  it('falls back to first slash-containing token when no backticks', () => {
    const body = `## References\n\n- orchestrator/src/admission-score.ts — description here\n`;
    expect(parseBodyReferences(body)).toEqual(['orchestrator/src/admission-score.ts']);
  });

  it('ignores non-bullet lines in the References section', () => {
    const body = `## References\n\nThis is prose, not a bullet.\n- \`pipeline-cli/src/dor/types.ts\`\n`;
    expect(parseBodyReferences(body)).toEqual(['pipeline-cli/src/dor/types.ts']);
  });

  it('stops at the next ## header', () => {
    const body = `## References\n\n- \`pipeline-cli/src/dor/types.ts\`\n\n## Source\n\n- \`should/not/appear.ts\`\n`;
    expect(parseBodyReferences(body)).toEqual(['pipeline-cli/src/dor/types.ts']);
  });
});

// ── mapBacklogTaskToAdmissionInput — codeArea extraction ────────────

describe('mapBacklogTaskToAdmissionInput — codeArea extraction', () => {
  it('no references → codeArea is undefined', () => {
    const m = mapBacklogTaskToAdmissionInput(snapWith({ references: [], bodyReferences: [] }));
    expect(m.codeArea).toBeUndefined();
  });

  it('single frontmatter reference → codeArea is parent directory', () => {
    const m = mapBacklogTaskToAdmissionInput(
      snapWith({ references: ['pipeline-cli/src/dor/evaluate.ts'], bodyReferences: [] }),
    );
    expect(m.codeArea).toBe('pipeline-cli/src/dor');
  });

  it('multi-prefix frontmatter references → deepest common ancestor', () => {
    const m = mapBacklogTaskToAdmissionInput(
      snapWith({
        references: [
          'pipeline-cli/src/orchestrator/filters/chain.ts',
          'pipeline-cli/src/orchestrator/loop.ts',
        ],
        bodyReferences: [],
      }),
    );
    expect(m.codeArea).toBe('pipeline-cli/src/orchestrator');
  });

  it('body references merged with frontmatter references for codeArea', () => {
    const m = mapBacklogTaskToAdmissionInput(
      snapWith({
        references: ['pipeline-cli/src/dor/types.ts'],
        bodyReferences: ['pipeline-cli/src/dor/evaluate.ts'],
      }),
    );
    expect(m.codeArea).toBe('pipeline-cli/src/dor');
  });

  it('spec/rfcs path reference → codeArea is spec/rfcs', () => {
    const m = mapBacklogTaskToAdmissionInput(
      snapWith({
        references: ['spec/rfcs/RFC-0008-ppa-triad-integration-final-combined.md'],
        bodyReferences: [],
      }),
    );
    expect(m.codeArea).toBe('spec/rfcs');
  });

  it('parseBacklogTask populates bodyReferences from ## References section', () => {
    const content = `---
id: AISDLC-99
title: Test
status: To Do
references:
  - pipeline-cli/src/dor/types.ts
---

## Description

Test description.

## References

- \`pipeline-cli/src/dor/evaluate.ts\` (the evaluator)
- \`pipeline-cli/src/dor/composite.ts\` (composite)
`;
    const snap = parseBacklogTask(content);
    expect(snap.bodyReferences).toEqual([
      'pipeline-cli/src/dor/evaluate.ts',
      'pipeline-cli/src/dor/composite.ts',
    ]);
    // Both frontmatter + body refs land in codeArea
    const m = mapBacklogTaskToAdmissionInput(snap);
    expect(m.codeArea).toBe('pipeline-cli/src/dor');
  });
});

describe('priority field reaches the HC rule (DEC-0682)', () => {
  it('keeps a pN spelling that the normalised priority drops', () => {
    const { input } = mapBacklogTaskToAdmissionInput(snapWith({ labels: [], priority: 'P1' }));
    expect(input.backlogContext?.priority).toBeUndefined();
    expect(deriveHcExplicit(input)).toBe(0.5);
  });
});

describe('linked decision record (RFC-0040 §4.3)', () => {
  const existing = 'backlog/decisions/decision-001 - Use one queue.md';
  const missing = 'backlog/decisions/decision-999.md';
  const task = (references: string[], body = '') =>
    [
      '---',
      'id: AISDLC-7',
      'title: t',
      ...(references.length > 0 ? ['references:', ...references.map((r) => `  - '${r}'`)] : []),
      '---',
      '',
      body,
    ].join('\n');

  it.each([
    ['frontmatter reference to an existing file', task([existing]), 1],
    ['body reference to an existing file', task([], `## References\n\n- \`${existing}\`\n`), 1],
    ['reference to a missing file', task([missing]), 0],
    ['no reference', task([]), 0],
    ['ADR wording in the description', task([], '## Description\n\nImplements ADR-012\n'), 0],
  ])('%s', (_name, content, expected) => {
    const tmp = mkdtempSync(join(tmpdir(), 'backlog-decision-'));
    try {
      mkdirSync(join(tmp, 'backlog', 'tasks'), { recursive: true });
      mkdirSync(join(tmp, 'backlog', 'decisions'));
      writeFileSync(join(tmp, existing), '# decision');
      writeFileSync(join(tmp, 'backlog', 'tasks', 'aisdlc-7 - t.md'), content);
      const snap = loadBacklogTaskFromRoot(tmp, 'AISDLC-7')!;
      expect(deriveHcDecision(mapBacklogTaskToAdmissionInput(snap).input)).toBe(expected);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('links nothing for a snapshot without a source path', () => {
    const snap = parseBacklogTask(task([existing]));
    expect(mapBacklogTaskToAdmissionInput(snap).input.linkedDecision).toBe(false);
  });
});
