/**
 * AISDLC-1491 — historical decision import: batch checks, event shape, supersedes,
 * idempotent re-run, projection and operator-digest summary.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { validateDecisionEvent, type DecisionEvent } from './decision-record.js';
import {
  ImportRefusal,
  importDate,
  importedRecords,
  parseImportItems,
  planHistoricalImport,
} from './historical-import.js';
import { appendDecisionEvent } from './event-log.js';
import { listDecisions } from './projection.js';
import { buildOperatorDigest, renderOperatorDigestMarkdown } from './operator-digest.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');

const item = (ref: string, extra: Record<string, unknown> = {}) => ({
  date: '2025-03-04',
  by: 'operator',
  summary: `summary ${ref}`,
  decision: `decision ${ref}`,
  rationale: `why ${ref}`,
  source: { file: 'advisory/docs/PLAN.md', ref },
  ...extra,
});

const plan = (raw: unknown[], existing = new Map<string, string>()) =>
  planHistoricalImport(parseImportItems(raw, NOW), existing, () => 'DEC-0042', NOW);

describe('parseImportItems', () => {
  it('accepts a valid batch', () => {
    expect(parseImportItems([item('D1'), item('D2')], NOW)).toHaveLength(2);
  });

  it.each([
    ['not an array', {}, /JSON array/],
    ['empty', [], /no items/],
    ['non-object item', [5], /not an object/],
    ['missing date', [item('D1', { date: undefined })], /date is missing/],
    ['missing by', [item('D1', { by: '' })], /by is missing/],
    ['missing summary', [item('D1', { summary: undefined })], /summary is missing/],
    ['missing decision', [item('D1', { decision: ' ' })], /decision is missing/],
    ['bad date', [item('D1', { date: '2025-13-45' })], /not a YYYY-MM-DD/],
    ['garbage date', [item('D1', { date: 'yesterday' })], /not a YYYY-MM-DD/],
    ['future date', [item('D1', { date: '2030-01-01' })], /in the future/],
    ['bad rationale', [item('D1', { rationale: 3 })], /rationale must be a string/],
    ['bad source', [item('D1', { source: { file: 'x' } })], /source must be/],
    ['empty supersedes', [item('D1', { supersedes: '' })], /supersedes must be a ref/],
    ['duplicate ref', [item('D1'), item('D1')], /appears more than once/],
    ['unknown supersedes', [item('D1', { supersedes: 'D9' })], /unknown ref D9/],
    ['self supersedes', [item('D1', { supersedes: 'D1' })], /supersedes itself/],
    [
      'supersedes a later item',
      [item('D1', { date: '2026-01-01' }), item('D2', { supersedes: 'D1' })],
      /dated later/,
    ],
    [
      'superseded twice',
      [item('D1'), item('D2', { supersedes: 'D1' }), item('D3', { supersedes: 'D1' })],
      /more than one item/,
    ],
  ])('refuses %s', (_name, raw, msg) => {
    expect(() => parseImportItems(raw, NOW)).toThrow(ImportRefusal);
    expect(() => parseImportItems(raw, NOW)).toThrow(msg);
  });

  it('parses full ISO dates and rejects impossible ones', () => {
    expect(importDate('2025-03-04T10:20:30Z')?.toISOString()).toBe('2025-03-04T10:20:30.000Z');
    expect(importDate('2025-03-04')?.toISOString()).toBe('2025-03-04T00:00:00.000Z');
    expect(importDate('2025-02-30T99:00Z')).toBeNull();
  });
});

describe('planHistoricalImport', () => {
  it('AC-1: writes an opened + answered pair per item at the original date', () => {
    const p = plan([item('D1'), item('ADR-3', { date: '2024-01-02', rationale: undefined })]);
    expect(p.alreadyImported).toBe(false);
    expect(p.map).toEqual({ D1: 'DEC-0042', 'ADR-3': 'DEC-0043' });
    expect(p.events.map((e) => [e.decisionId, e.type, e.ts])).toEqual([
      ['DEC-0042', 'decision-opened', '2025-03-04T00:00:00.000Z'],
      ['DEC-0042', 'operator-answered', '2025-03-04T00:00:00.000Z'],
      ['DEC-0043', 'decision-opened', '2024-01-02T00:00:00.000Z'],
      ['DEC-0043', 'operator-answered', '2024-01-02T00:00:00.000Z'],
    ]);
    const opened = p.events[0] as Extract<DecisionEvent, { type: 'decision-opened' }>;
    expect(opened.source).toBe('historical-import');
    expect(opened.by).toBe('operator');
    expect(opened.options).toEqual([{ id: 'decided', description: 'decision D1' }]);
    expect(opened.importedFrom).toEqual({
      file: 'advisory/docs/PLAN.md',
      ref: 'D1',
      importedAt: NOW.toISOString(),
    });
    expect(p.events[1]).toMatchObject({ chosenOptionId: 'decided', rationale: 'why D1' });
    expect(p.events[3]).not.toHaveProperty('rationale');
    for (const e of p.events) expect(validateDecisionEvent(e)).toBeNull();
  });

  it('AC-2: a supersedes ref writes a superseded event on the named record', () => {
    const p = plan([item('D1'), item('D2', { date: '2025-06-01', supersedes: 'D1' })]);
    const sup = p.events.find((e) => e.type === 'superseded');
    expect(sup).toMatchObject({
      decisionId: 'DEC-0042',
      supersededBy: 'DEC-0043',
      ts: '2025-06-01T00:00:00.000Z',
    });
    const dir = mkdtempSync(join(tmpdir(), 'hist-import-'));
    for (const e of p.events) appendDecisionEvent(e, { workDir: dir });
    const { decisions } = listDecisions({ workDir: dir });
    rmSync(dir, { recursive: true, force: true });
    const d1 = decisions.find((d) => d.metadata.id === 'DEC-0042')!;
    expect(d1.status.lifecycle).toBe('superseded');
    expect(d1.status.supersededBy).toBe('DEC-0043');
    expect(d1.spec.importedFrom?.ref).toBe('D1');
    expect(decisions.find((d) => d.metadata.id === 'DEC-0043')!.status.lifecycle).toBe('answered');
  });

  it('AC-4: a re-run of an imported batch writes nothing and returns the same map', () => {
    const first = plan([item('D1'), item('D2')]);
    let called = false;
    const again = planHistoricalImport(
      parseImportItems([item('D1'), item('D2')], NOW),
      importedRecords(first.events),
      () => {
        called = true;
        return 'DEC-0100';
      },
      NOW,
    );
    expect(again).toEqual({ alreadyImported: true, map: first.map, events: [] });
    expect(called).toBe(false);
  });

  it('AC-3: refuses a batch holding an already-imported ref', () => {
    const first = plan([item('D1')]);
    expect(() => plan([item('D1'), item('D2')], importedRecords(first.events))).toThrow(
      /already imported: advisory\/docs\/PLAN.md D1 \(DEC-0042\)/,
    );
  });

  it('matches on file and ref together', () => {
    const first = plan([item('D1')]);
    const other = plan(
      [item('D1', { source: { file: 'decisions.md', ref: 'D1' } })],
      importedRecords(first.events),
    );
    expect(other.alreadyImported).toBe(false);
  });
});

describe('validator and digest', () => {
  it('requires importedFrom on a historical-import record', () => {
    const [opened] = plan([item('D1')]).events;
    const { importedFrom: _drop, ...bare } = opened as unknown as Record<string, unknown>;
    expect(validateDecisionEvent(bare)).toMatch(/importedFrom/);
  });

  it('AC-6: operator-digest summarises imported records in one line', () => {
    const events = plan([item('D1'), item('D2', { date: '2025-06-01', supersedes: 'D1' })]).events;
    const digest = buildOperatorDigest(events, '2026-11-30T00:00:00Z', NOW);
    expect(digest.imported).toBe(2);
    expect(digest.answered).toEqual([]);
    expect(digest.superseded).toEqual([]);
    const md = renderOperatorDigestMarkdown(digest);
    expect(md).toContain('## Imported historical decisions: 2');
    expect(md).not.toContain('DEC-0042');
    const later = buildOperatorDigest(events, '2026-12-01T13:00:00Z', NOW);
    expect(later.imported).toBeUndefined();
    expect(renderOperatorDigestMarkdown(later)).not.toContain('Imported historical');
  });
});
