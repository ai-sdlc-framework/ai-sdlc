import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { StateStore } from '../state/store.js';
import { evaluateSoulDrift } from './soul-drift.js';

const NOW = new Date('2026-06-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

describe('evaluateSoulDrift', () => {
  let db: InstanceType<typeof Database>;
  let store: StateStore;

  beforeEach(() => {
    db = new Database(':memory:');
    store = StateStore.open(db);
  });

  afterEach(() => {
    store.close();
  });

  function seed(
    soul: string,
    daysAgo: number[],
    score: number,
    opts: { phase?: string; dimension?: 'SA-1' | 'SA-2' } = {},
  ): void {
    for (const d of daysAgo) {
      db.prepare(
        `INSERT INTO did_scoring_events (did_name, issue_number, sa_dimension, phase, composite_score, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        soul,
        1,
        opts.dimension ?? 'SA-1',
        opts.phase ?? '2b',
        score,
        new Date(NOW.getTime() - d * DAY).toISOString().replace('T', ' ').slice(0, 19),
      );
    }
  }

  const BREACHING = [85, 75, 55, 45, 20, 5];

  it('reports calibrating below 30 days and for a named soul with no rows', () => {
    seed('young', [20, 1], 0.1);

    const { statuses, requests } = evaluateSoulDrift(store, { soulId: 'empty', now: NOW });

    expect(requests).toEqual([]);
    expect(statuses.map((s) => [s.soulId, s.status, s.drifted])).toEqual([
      ['empty', 'calibrating', false],
      ['young', 'calibrating', false],
    ]);
  });

  it('requests one decision per drifted soul, across both dimensions', () => {
    seed('drifting', BREACHING, 0.2);
    seed('drifting', BREACHING, 0.2, { dimension: 'SA-2' });
    seed('steady', BREACHING, 0.9);

    const { statuses, requests } = evaluateSoulDrift(store, { now: NOW });

    expect(requests.map((r) => r.soulId)).toEqual(['drifting']);
    expect(requests[0].request.summary).toContain(
      'soul-statistical-drift-detected: Soul "drifting" — SA-1:',
    );
    expect(requests[0].request.summary).toContain('SA-2:');
    expect(statuses.find((s) => s.soulId === 'steady')).toMatchObject({
      status: 'active',
      drifted: false,
    });
  });

  it('ignores phase 2a shadow rows', () => {
    seed('shadow', BREACHING, 0, { phase: '2a' });

    const { statuses, requests } = evaluateSoulDrift(store, { now: NOW });

    expect(requests).toEqual([]);
    expect(statuses[0].status).toBe('calibrating');
  });
});
