import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendDecisionEvent, makeDecisionOpenedEvent } from '../decisions/event-log.js';
import { decisionLedgerRel } from './decisions-ledger.js';
import { showDecisionGraph } from './decisions-graph.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'decision-graph-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function open(id: string, ledger?: string) {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: id,
      summary: `summary of ${id}`,
      scope: 'workspace',
      source: 'ad-hoc',
      by: 'test',
      options: [{ id: 'opt-a', description: 'a' }],
      recommendedOptionId: 'opt-a',
      recommendationReason: 'the only one',
    }),
    { workDir: root },
  );
  if (ledger === undefined) return;
  const file = join(root, decisionLedgerRel(id));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, ledger);
}

describe('showDecisionGraph', () => {
  it('reads the block and class of each ledger; an unreadable or bare one records nothing', () => {
    open('DEC-0001', 'not json');
    open('DEC-0002', 'null');
    open('DEC-0003');
    open(
      'DEC-0004',
      JSON.stringify({
        draft: 'Class: c.',
        structure: {
          links: [{ to: 'DEC-0001', type: 'shapes', basis: 'quoted' }],
          options: [],
        },
      }),
    );
    const g = showDecisionGraph({ projectRoot: root });
    expect(g.order[0]).toBe('DEC-0004');
    expect(g.order).toHaveLength(4);
    expect(g.withoutBlock).toBe(3);
    expect(g.links).toEqual([
      { from: 'DEC-0004', to: 'DEC-0001', type: 'shapes', basis: 'quoted' },
    ]);
    expect(g.nodes.find((n) => n.id === 'DEC-0004')!.needsPerson).toBe(true);
  });
});
