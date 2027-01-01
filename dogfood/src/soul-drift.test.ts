import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StateStore } from '@ai-sdlc/orchestrator';
import {
  appendDecisionEvent,
  listDecisions,
  makeOperatorAnsweredEvent,
} from '@ai-sdlc/pipeline-cli/decisions';
import { fileSoulDrift } from './soul-drift.js';

const NOW = new Date('2026-06-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

interface Row {
  daysAgo: number;
  score: number;
  phase?: string;
  dimension?: 'SA-1' | 'SA-2';
}

/** The one method the evaluation reads, over in-memory rows. */
function store(rows: Row[]): StateStore {
  const events = rows.map((r) => ({
    didName: 'soul-a',
    saDimension: r.dimension ?? 'SA-1',
    phase: r.phase ?? '2b',
    compositeScore: r.score,
    layer3ResultJson: JSON.stringify({ domainIntent: r.score }),
    // The stored form of SQLite datetime('now').
    createdAt: new Date(NOW.getTime() - r.daysAgo * DAY)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19),
  }));
  return {
    getDidScoringEvents: (q: { didName?: string; saDimension?: string; since?: string }) =>
      events.filter(
        (e) =>
          (!q.didName || e.didName === q.didName) &&
          (!q.saDimension || e.saDimension === q.saDimension),
      ),
  } as unknown as StateStore;
}

/** Three breaching 30-day windows. */
const BREACHING: Row[] = [85, 75, 55, 45, 20, 5].map((daysAgo) => ({ daysAgo, score: 0.2 }));

let root: string;
let stderr: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'soul-drift-'));
  vi.stubEnv('AI_SDLC_DECISION_CATALOG', 'on');
  stderr = [];
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => void stderr.push(String(line)));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const run = (rows: Row[], now: Date = NOW): string[] =>
  fileSoulDrift({ stateStore: store(rows), workDir: root, soulId: 'soul-a', now });

const decisions = () => listDecisions({ workDir: root }).decisions;

describe('fileSoulDrift', () => {
  it('files nothing and reports calibrating with less than 30 days of samples', () => {
    expect(run([20, 10, 1].map((daysAgo) => ({ daysAgo, score: 0.1 })))).toEqual([]);
    expect(decisions()).toEqual([]);
    expect(stderr.join('\n')).toContain('soul-a is calibrating');
  });

  it('reports calibrating for a soul with no samples', () => {
    expect(run([])).toEqual([]);
    expect(stderr.join('\n')).toContain('soul-a is calibrating');
  });

  it('files one decision for three sustained breaching windows, and none on a second run', () => {
    const rows = [...BREACHING, ...BREACHING.map((r) => ({ ...r, dimension: 'SA-2' as const }))];

    expect(run(rows)).toHaveLength(1);
    expect(run(rows)).toEqual([]);

    const [only, ...rest] = decisions();
    expect(rest).toEqual([]);
    expect(only.spec.summary).toContain('soul-statistical-drift-detected: Soul "soul-a"');
    expect(only.spec.summary).toContain('SA-1:');
    expect(only.spec.summary).toContain('SA-2:');
    expect(only.metadata.scope).toBe('substrate-drift');
  });

  it('pauses for 7 days from the answer, not from the creation', () => {
    const [decisionId] = run(BREACHING);
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        decisionId,
        chosenOptionId: 'defer',
        by: 'planner',
        now: new Date(NOW.getTime() + 9 * DAY),
      }),
      { workDir: root },
    );
    // The same rows seen from later, with the windows still breaching.
    const later = (days: number): string[] => run(BREACHING, new Date(NOW.getTime() + days * DAY));

    expect(later(10)).toEqual([]);
    expect(later(17)).toHaveLength(1);
  });

  it('files nothing when only two windows breach', () => {
    const rows = BREACHING.map((r) => (r.daysAgo > 60 ? { ...r, score: 0.9 } : r));

    expect(run(rows)).toEqual([]);
    expect(decisions()).toEqual([]);
  });

  it('does not read phase 2a shadow rows as drift', () => {
    expect(run(BREACHING.map((r) => ({ ...r, phase: '2a', score: 0 })))).toEqual([]);
    expect(decisions()).toEqual([]);
  });

  it('files nothing when the decision catalog is off', () => {
    vi.stubEnv('AI_SDLC_DECISION_CATALOG', 'off');

    expect(run(BREACHING)).toEqual([]);
    expect(decisions()).toEqual([]);
  });

  it('swallows a failing detector', () => {
    const broken = {
      getDidScoringEvents: () => {
        throw new Error('database is locked');
      },
    } as unknown as StateStore;

    expect(fileSoulDrift({ stateStore: broken, workDir: root })).toEqual([]);
    expect(stderr.join('\n')).toContain('soul drift evaluation failed — database is locked');
  });
});
