import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildContextCli } from '../cli/context.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import type { KnowledgeEvent } from './log.js';
import { DEFAULT_ONTOLOGY } from './ontology.js';
import { buildVocabReport, renderVocabReport } from './vocab-report.js';

const ev = (e: Partial<KnowledgeEvent> & Pick<KnowledgeEvent, 'event' | 'id'>): KnowledgeEvent => ({
  ts: '2026-12-01T00:00:00.000Z',
  by: 'agent',
  principal: 'agent:task:T-1',
  ...e,
});

describe('vocab report', () => {
  const proposed = (n: number, name: string) =>
    ev({
      event: 'proposed',
      id: `prop-${n}`,
      detail: JSON.stringify({
        proposal: `prop-${n}`,
        kind: 'entryTypes',
        name,
        waiting: [],
        outcome: 'created',
        score: 0.95,
        band: 'upper',
      }),
    });
  const added = (n: number, name: string) =>
    ev({
      event: 'vocab-added',
      id: name,
      detail: `entryTypes v${n} origin=proposal proposal=prop-${n} score=0.95`,
    });
  const events: KnowledgeEvent[] = [
    ev({
      event: 'vocab-added',
      id: 'old',
      ts: '2026-01-01T00:00:00.000Z',
      detail: 'entryTypes v1',
      by: 'human',
    }),
    proposed(1, 'runbook'),
    added(1, 'runbook'),
    proposed(2, 'playbook'),
    added(2, 'playbook'),
    proposed(3, 'ghost'),
    added(3, 'ghost'),
    ev({
      event: 'vocab-merged',
      id: 'runbook',
      from: 'runbook',
      to: 'procedure',
      detail: 'entryTypes v4 entries=0',
    }),
    ev({
      event: 'vocab-renamed',
      id: 'playbook',
      from: 'playbook',
      to: 'guide',
      detail: 'entryTypes v5 entries=0',
    }),
  ];
  const ontology = {
    ...DEFAULT_ONTOLOGY,
    entryTypes: ['fact', 'procedure', 'procedures', 'guide'],
  };

  it('lists new types, changes to automatic types and merge candidates', () => {
    const r = buildVocabReport(events, ontology, { since: '2026-12-01T00:00:00.000Z' });
    expect(r.newTypes.map((t) => t.name)).toEqual(['runbook', 'playbook', 'ghost']);
    expect(r.newTypes[0]).toMatchObject({
      origin: 'proposal',
      score: 0.95,
      band: 'upper',
      auto: true,
    });
    expect(r.autoTypeChanges.map((c) => [c.name, c.change])).toEqual([
      ['runbook', 'merged'],
      ['playbook', 'renamed'],
      ['ghost', 'removed'],
    ]);
    expect(r.mergeCandidates[0]).toMatchObject({ a: 'procedure', b: 'procedures' });
    const text = renderVocabReport(r).join('\n');
    expect(text).toContain('runbook merged -> procedure');
    expect(text).toContain('No band moves by itself');
  });

  it('honours --since and renders empty sections', () => {
    const r = buildVocabReport([], DEFAULT_ONTOLOGY, { since: '2027-01-01' });
    expect(r.newTypes).toEqual([]);
    expect(renderVocabReport(r).join('\n')).toContain('(none)');
    expect(buildVocabReport(events, ontology, { since: '2027-01-01' }).newTypes).toEqual([]);
  });
});

describe('cli-context vocab report', () => {
  it('prints text and json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vocab-report-'));
    const out: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((c) => (out.push(String(c)), true));
    try {
      await buildContextCli(['vocab', 'report', '--project-dir', dir]).parseAsync();
      await buildContextCli([
        'vocab',
        'report',
        '--json',
        '--since',
        '2026-01-01',
        '--project-dir',
        dir,
      ]).parseAsync();
    } finally {
      vi.restoreAllMocks();
      removeFixtureDir(dir);
    }
    expect(out[0]).toContain('Vocabulary report');
    expect(JSON.parse(out[1]).newTypes).toEqual([]);
  });
});
