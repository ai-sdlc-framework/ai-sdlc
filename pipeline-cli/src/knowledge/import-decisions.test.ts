import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Decision } from '../decisions/decision-record.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { validateEntryFields } from './entry.js';
import { decisionEntryId, decisionImportFields, importDecisions } from './import-decisions.js';
import { openKnowledgeStore, type KnowledgeStore } from './knowledge-store.js';

function dec(
  id: string,
  lifecycle: string,
  extra: { chosen?: string; by?: string } = {},
): Decision {
  return {
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'Decision',
    metadata: { id, source: 'ad-hoc', scope: 's', created: 'x', updated: 'x' },
    spec: {
      summary: `Question  for ${id}?`,
      options: [
        { id: 'a', description: 'Option A' },
        { id: 'b', description: 'Option B' },
      ],
    },
    status: {
      lifecycle,
      answeredOptionId: extra.chosen ?? null,
      supersededBy: extra.by ?? null,
    },
    decisionLog: [],
  } as unknown as Decision;
}

const catalog = (): Map<string, Decision> =>
  new Map(
    [
      dec('DEC-0001', 'superseded', { by: 'DEC-0002' }),
      dec('DEC-0002', 'answered', { chosen: 'a' }),
      dec('DEC-0003', 'answered', { chosen: 'zzz' }),
      dec('DEC-0004', 'open'),
      dec('DEC-0005', 'superseded', { by: 'DEC-0004' }),
    ].map((d) => [d.metadata.id, d]),
  );

let root: string;
let store: KnowledgeStore;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'import-decisions-'));
  store = openKnowledgeStore(
    {
      backend: 'files',
      trackedRoot: '.ai-sdlc/knowledge',
      protectedRoot: '.ai-sdlc/knowledge-protected',
    },
    root,
  );
});
afterEach(() => removeFixtureDir(root));

const opts = { observed: '2026-12-15', principal: 'human:a@example.com', report: () => {} };
const ontology = {
  trunks: ['decisions'],
  entryTypes: ['decision'],
  relations: ['supersedes'],
  proofKinds: ['decision-id'],
};

describe('import decisions', () => {
  it('derives ids from decision ids', () => {
    expect(decisionEntryId('DEC-0001')).toBe('dec-0001');
  });

  it('projects valid inferred entries for answered and superseded-by-answered decisions only', () => {
    const rows = decisionImportFields(catalog(), '2026-12-15');
    expect(rows.map((r) => r.id)).toEqual(['dec-0001', 'dec-0002', 'dec-0003']);
    for (const r of rows) {
      expect(validateEntryFields(r, ontology as never)).toEqual([]);
      expect(r.authority).toBe('inferred');
      expect(r.confidence).toBeLessThanOrEqual(0.85);
      expect(String(r.reverify)).not.toBe('');
      expect(r.proof).toMatch(/^decision-id:DEC-\d+$/);
    }
    expect(rows[0].status).toBe('superseded');
    expect(rows[1].relations).toEqual([{ type: 'supersedes', target: 'dec-0001' }]);
    expect(rows[1].value).toBe('Question for DEC-0002? Chosen: Option A');
    expect(rows[2].value).toBe('Question for DEC-0003? Chosen: zzz');
  });

  it('writes the entries once and nothing on a second run', async () => {
    const first = await importDecisions(store, catalog(), opts);
    expect(first).toMatchObject({ created: 3, unchanged: 0, rejected: 0 });
    const stored = store.get('dec-0001', {
      scope: 'tracked',
      path: join('decisions', 'dec-0001.md'),
    });
    expect(stored?.fields.status).toBe('superseded');
    const again = await importDecisions(store, catalog(), { ...opts, observed: '2027-01-01' });
    expect(again).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
  });

  it('rewrites an entry whose decision changed', async () => {
    await importDecisions(store, catalog(), opts);
    const changed = catalog();
    changed.get('DEC-0003')!.status.answeredOptionId = 'b';
    const r = await importDecisions(store, changed, opts);
    expect(r).toMatchObject({ updated: 1, unchanged: 2 });
  });
});
