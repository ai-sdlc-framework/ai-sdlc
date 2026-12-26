/**
 * Tests for the RFC-0035 Decision projection (events → materialized Decision).
 */

import { foldDecisionEvents } from './projection.js';
import { makeDecisionOpenedEvent as makeOpened } from './event-log.js';
import { validateDecisionEvent } from './decision-record.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  appendDecisionEvent,
  eventFileName,
  resolveEventsDir,
  makeAutoExpiredEvent,
  makeOperatorAnsweredEvent,
  makeSupersededEvent,
  makeTimeboxExtendedEvent,
} from './event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import {
  computeRankScore,
  filterExpiredDecisions,
  isDecisionTimeboxExpired,
  listDecisions,
  isUnattributedFallbackAnswer,
  projectAll,
  projectDecision,
  rankDecisions,
  sortDecisionsByTimeboxUrgency,
} from './projection.js';
import { computeTimeboxExpiresAt, parseTimebox } from './timebox.js';
import type { DecisionPriority } from './decision-record.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let workDir: string;

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'decisions-proj-'));
});

afterEach(() => {
  removeFixtureDir(workDir);
});

function openDecision(id: string, summary: string, ts: string, fallback?: string): void {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      by: 'test-author',
      decisionId: id,
      source: 'ad-hoc',
      scope: 'workspace',
      summary,
      options: [
        { id: 'opt-a', description: 'A' },
        { id: 'opt-b', description: 'B' },
      ],
      ...(fallback !== undefined ? { autonomousFallbackOptionId: fallback } : {}),
      now: new Date(ts),
    }),
    { workDir },
  );
}

describe('projectDecision', () => {
  it('returns null when the id has no decision-opened event', () => {
    expect(projectDecision('DEC-0001', { workDir })).toBeNull();
  });

  it('materializes a Decision from a single decision-opened event', () => {
    openDecision('DEC-0001', 'first decision', '2026-05-15T10:00:00Z');
    const d = projectDecision('DEC-0001', { workDir });
    expect(d).not.toBeNull();
    expect(d!.apiVersion).toBe('ai-sdlc.io/v1alpha1');
    expect(d!.kind).toBe('Decision');
    expect(d!.metadata.id).toBe('DEC-0001');
    expect(d!.metadata.created).toBe('2026-05-15T10:00:00.000Z');
    expect(d!.status.lifecycle).toBe('open');
    expect(d!.spec.options).toHaveLength(2);
    expect(d!.decisionLog).toHaveLength(1);
    expect(d!.decisionLog[0].type).toBe('decision-opened');
  });

  it('appends not-yet-handled forward-compat events into decisionLog without state mutation', () => {
    openDecision('DEC-0001', 'first', '2026-05-15T10:00:00Z');
    // `timebox-fired` is a known event type in the registry but not yet
    // handled by the Phase 2 projection — it should be appended to decisionLog
    // and update metadata.updated without mutating spec/status fields.
    // (Note: `operator-answered` is now handled by Phase 4 logic merged via
    // AISDLC-288/#511, so we use `timebox-fired` as the forward-compat example.)
    appendDecisionEvent(
      {
        eventVersion: 'v1',
        type: 'timebox-fired',
        ts: '2026-05-15T11:00:00.000Z',
        decisionId: 'DEC-0001',
        by: 'framework',
      },
      { workDir },
    );
    const d = projectDecision('DEC-0001', { workDir });
    expect(d!.decisionLog).toHaveLength(2);
    expect(d!.status.lifecycle).toBe('open'); // unchanged by forward-compat path
    expect(d!.metadata.updated).toBe('2026-05-15T11:00:00.000Z');
  });
});

describe('projectAll + listDecisions', () => {
  it('projects every decision in the log', () => {
    openDecision('DEC-0001', 'one', '2026-05-15T10:00:00Z');
    openDecision('DEC-0002', 'two', '2026-05-15T11:00:00Z');
    openDecision('DEC-0003', 'three', '2026-05-15T12:00:00Z');
    const { decisions } = projectAll({ workDir });
    expect(decisions.size).toBe(3);
    expect([...decisions.keys()].sort()).toEqual(['DEC-0001', 'DEC-0002', 'DEC-0003']);
  });

  it('listDecisions returns decisions sorted by created asc', () => {
    openDecision('DEC-0002', 'second-created', '2026-05-15T11:00:00Z');
    openDecision('DEC-0001', 'first-created', '2026-05-15T10:00:00Z');
    const { decisions } = listDecisions({ workDir });
    expect(decisions.map((d) => d.metadata.id)).toEqual(['DEC-0001', 'DEC-0002']);
  });
});

// ── AISDLC-447 timebox folding + sorting + filtering ─────────────────────────

function openTimeboxedDecision(
  id: string,
  summary: string,
  openedAtIso: string,
  timeboxRaw: string,
): void {
  const openedAt = new Date(openedAtIso);
  const parsed = parseTimebox(timeboxRaw);
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      by: 'test-author',
      decisionId: id,
      source: 'ad-hoc',
      scope: 'workspace',
      summary,
      options: [{ id: 'opt-a', description: 'A' }],
      timebox: parsed.duration,
      timeboxExpiresAt: computeTimeboxExpiresAt(parsed.durationMs, openedAt),
      now: openedAt,
    }),
    { workDir },
  );
}

describe('AISDLC-447 — decision-opened folds timebox onto spec + status', () => {
  it('persists spec.timebox + status.timeboxExpiresAt from the opened event', () => {
    openTimeboxedDecision('DEC-0001', 'urgent', '2026-05-27T12:00:00Z', 'PT4H');
    const d = projectDecision('DEC-0001', { workDir });
    expect(d).not.toBeNull();
    expect(d!.spec.timebox).toBe('PT4H');
    expect(d!.status.timeboxExpiresAt).toBe('2026-05-27T16:00:00.000Z');
  });

  it('decisions without timebox have neither field set', () => {
    openDecision('DEC-0001', 'no timebox', '2026-05-27T12:00:00Z');
    const d = projectDecision('DEC-0001', { workDir });
    expect(d!.spec.timebox).toBeUndefined();
    expect(d!.status.timeboxExpiresAt).toBeUndefined();
  });
});

describe('AISDLC-447 — timebox-extended event folding', () => {
  it('updates status.timeboxExpiresAt + spec.timebox to the new values', () => {
    openTimeboxedDecision('DEC-0001', 'extend me', '2026-05-27T12:00:00Z', 'PT4H');
    const before = projectDecision('DEC-0001', { workDir })!;
    expect(before.status.timeboxExpiresAt).toBe('2026-05-27T16:00:00.000Z');

    const extendAt = new Date('2026-05-27T15:00:00Z');
    const newParsed = parseTimebox('P1D');
    const newExp = computeTimeboxExpiresAt(newParsed.durationMs, extendAt);
    appendDecisionEvent(
      makeTimeboxExtendedEvent({
        decisionId: 'DEC-0001',
        newTimebox: newParsed.duration,
        newTimeboxExpiresAt: newExp,
        previousTimeboxExpiresAt: before.status.timeboxExpiresAt ?? null,
        rationale: 'operator pulled it back',
        by: 'op@example.com',
        now: extendAt,
      }),
      { workDir },
    );

    const after = projectDecision('DEC-0001', { workDir })!;
    expect(after.spec.timebox).toBe('P1D');
    expect(after.status.timeboxExpiresAt).toBe(newExp);
    // The event landed in decisionLog for audit.
    const types = after.decisionLog.map((e) => e.type);
    expect(types).toContain('timebox-extended');
  });

  it('allows extending a decision that had no prior timebox (previous=null)', () => {
    openDecision('DEC-0001', 'no timebox initially', '2026-05-27T12:00:00Z');
    const extendAt = new Date('2026-05-27T15:00:00Z');
    const parsed = parseTimebox('PT4H');
    const newExp = computeTimeboxExpiresAt(parsed.durationMs, extendAt);
    appendDecisionEvent(
      makeTimeboxExtendedEvent({
        decisionId: 'DEC-0001',
        newTimebox: parsed.duration,
        newTimeboxExpiresAt: newExp,
        previousTimeboxExpiresAt: null,
        now: extendAt,
      }),
      { workDir },
    );
    const after = projectDecision('DEC-0001', { workDir })!;
    expect(after.spec.timebox).toBe('PT4H');
    expect(after.status.timeboxExpiresAt).toBe(newExp);
  });
});

describe('AISDLC-447 — sortDecisionsByTimeboxUrgency', () => {
  it('orders timeboxed decisions by earliest expiry, untimeboxed last', () => {
    openTimeboxedDecision('DEC-0001', 'long', '2026-05-27T12:00:00Z', 'P7D');
    openDecision('DEC-0002', 'no timebox', '2026-05-27T12:01:00Z');
    openTimeboxedDecision('DEC-0003', 'urgent', '2026-05-27T12:02:00Z', 'PT4H');
    openTimeboxedDecision('DEC-0004', 'medium', '2026-05-27T12:03:00Z', 'P1D');

    const { decisions } = listDecisions({ workDir });
    const sorted = sortDecisionsByTimeboxUrgency(decisions);
    expect(sorted.map((d) => d.metadata.id)).toEqual([
      'DEC-0003', // PT4H → soonest expiry
      'DEC-0004', // P1D
      'DEC-0001', // P7D
      'DEC-0002', // no timebox → last
    ]);
  });

  it('breaks ties on equal expiry by creation order', () => {
    openTimeboxedDecision('DEC-0002', 'b', '2026-05-27T13:00:00Z', 'PT4H');
    openTimeboxedDecision('DEC-0001', 'a', '2026-05-27T12:00:00Z', 'PT5H');
    // DEC-0002 opens 1h later but with PT4H, DEC-0001 opens earlier with PT5H — both expire at 17:00.
    const { decisions } = listDecisions({ workDir });
    const sorted = sortDecisionsByTimeboxUrgency(decisions);
    // Equal expiry → creation-asc tiebreak.
    expect(sorted.map((d) => d.metadata.id)).toEqual(['DEC-0001', 'DEC-0002']);
  });

  it('does not mutate the input array', () => {
    openTimeboxedDecision('DEC-0001', 'a', '2026-05-27T12:00:00Z', 'P1D');
    openTimeboxedDecision('DEC-0002', 'b', '2026-05-27T12:00:00Z', 'PT4H');
    const { decisions } = listDecisions({ workDir });
    const before = decisions.map((d) => d.metadata.id);
    sortDecisionsByTimeboxUrgency(decisions);
    expect(decisions.map((d) => d.metadata.id)).toEqual(before);
  });
});

describe('AISDLC-447 — isDecisionTimeboxExpired + filterExpiredDecisions', () => {
  it('returns true when timebox is in the past', () => {
    openTimeboxedDecision('DEC-0001', 'expired', '2026-05-27T08:00:00Z', 'PT2H');
    const d = projectDecision('DEC-0001', { workDir })!;
    expect(isDecisionTimeboxExpired(d, new Date('2026-05-27T15:00:00Z'))).toBe(true);
  });

  it('returns false when timebox is in the future', () => {
    openTimeboxedDecision('DEC-0001', 'fresh', '2026-05-27T12:00:00Z', 'P7D');
    const d = projectDecision('DEC-0001', { workDir })!;
    expect(isDecisionTimeboxExpired(d, new Date('2026-05-27T15:00:00Z'))).toBe(false);
  });

  it('returns false for untimeboxed decisions', () => {
    openDecision('DEC-0001', 'no timebox', '2026-05-27T12:00:00Z');
    const d = projectDecision('DEC-0001', { workDir })!;
    expect(isDecisionTimeboxExpired(d, new Date('2026-05-30T15:00:00Z'))).toBe(false);
  });

  it('filterExpiredDecisions returns only expired AND unresolved', () => {
    openTimeboxedDecision('DEC-0001', 'expired-open', '2026-05-27T08:00:00Z', 'PT2H');
    openTimeboxedDecision('DEC-0002', 'expired-but-answered', '2026-05-27T08:00:00Z', 'PT2H');
    openTimeboxedDecision('DEC-0003', 'fresh', '2026-05-27T12:00:00Z', 'P7D');
    openDecision('DEC-0004', 'no-timebox', '2026-05-27T08:00:00Z');

    // Answer DEC-0002 so it's resolved.
    appendDecisionEvent(
      {
        eventVersion: 'v1',
        type: 'operator-answered',
        by: 'test-author',
        ts: '2026-05-27T13:00:00.000Z',
        decisionId: 'DEC-0002',
        chosenOptionId: 'opt-a',
      },
      { workDir },
    );

    const { decisions } = listDecisions({ workDir });
    const expired = filterExpiredDecisions(decisions, new Date('2026-05-27T15:00:00Z'));
    expect(expired.map((d) => d.metadata.id)).toEqual(['DEC-0001']);
  });
});

// ── AISDLC-463 — priority ranking ────────────────────────────────────────────

describe('AISDLC-463 — computeRankScore + rankDecisions', () => {
  function openRanked(
    id: string,
    opts: {
      created: string;
      priority?: DecisionPriority;
      impactScore?: number;
      timebox?: string;
    },
  ): void {
    const createdDate = new Date(opts.created);
    let timeboxExpiresAt: string | undefined;
    if (opts.timebox) {
      const parsed = parseTimebox(opts.timebox);
      timeboxExpiresAt = computeTimeboxExpiresAt(parsed.durationMs, createdDate);
    }
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: id,
        source: 'ad-hoc',
        scope: 'workspace',
        summary: id,
        options: [
          { id: 'opt-a', description: 'A' },
          { id: 'opt-b', description: 'B' },
        ],
        ...(opts.priority !== undefined ? { priority: opts.priority } : {}),
        ...(opts.impactScore !== undefined ? { impactScore: opts.impactScore } : {}),
        ...(opts.timebox ? { timebox: opts.timebox } : {}),
        ...(timeboxExpiresAt ? { timeboxExpiresAt } : {}),
        now: createdDate,
      }),
      { workDir },
    );
  }

  it('weights critical above low at equal impact + no timebox', () => {
    openRanked('DEC-0001', { created: '2026-05-15T10:00:00Z', priority: 'low', impactScore: 50 });
    openRanked('DEC-0002', {
      created: '2026-05-15T10:00:00Z',
      priority: 'critical',
      impactScore: 50,
    });
    const { decisions } = listDecisions({ workDir });
    const ranked = rankDecisions(decisions, new Date('2026-05-15T11:00:00Z'));
    expect(ranked.map((d) => d.metadata.id)).toEqual(['DEC-0002', 'DEC-0001']);
  });

  it('treats absent priority as low and absent impact as 50 (deterministic defaults)', () => {
    openRanked('DEC-0001', { created: '2026-05-15T10:00:00Z' }); // no priority, no impact
    const { decisions } = listDecisions({ workDir });
    // priorityWeight(low=1) × impactFactor(50/100+1=1.5) × urgencyDecay(untimeboxed=1) = 1.5
    expect(computeRankScore(decisions[0], new Date('2026-05-15T11:00:00Z'))).toBeCloseTo(1.5, 10);
  });

  it('urgency-decay escalates an expired decision above a not-yet-expired peer', () => {
    // Same priority + impact; DEC-0001 expired, DEC-0002 far from expiry.
    openRanked('DEC-0001', {
      created: '2026-05-15T10:00:00Z',
      priority: 'medium',
      impactScore: 50,
      timebox: 'PT4H', // expires 14:00
    });
    openRanked('DEC-0002', {
      created: '2026-05-15T10:00:00Z',
      priority: 'medium',
      impactScore: 50,
      timebox: 'P30D', // expires far out
    });
    const { decisions } = listDecisions({ workDir });
    const now = new Date('2026-05-15T15:00:00Z'); // past DEC-0001's expiry
    const ranked = rankDecisions(decisions, now);
    expect(ranked.map((d) => d.metadata.id)).toEqual(['DEC-0001', 'DEC-0002']);
    // expired urgencyDecay 3.0 vs beyond-24h 1.0.
    expect(computeRankScore(decisions[0], now)).toBeGreaterThan(
      computeRankScore(decisions[1], now),
    );
  });

  it('breaks ties on created ascending (determinism)', () => {
    openRanked('DEC-0001', {
      created: '2026-05-15T12:00:00Z',
      priority: 'high',
      impactScore: 80,
    });
    openRanked('DEC-0002', {
      created: '2026-05-15T10:00:00Z',
      priority: 'high',
      impactScore: 80,
    });
    const { decisions } = listDecisions({ workDir });
    const now = new Date('2026-05-15T13:00:00Z');
    // Identical scores → older (DEC-0002) first.
    expect(computeRankScore(decisions[0], now)).toBe(computeRankScore(decisions[1], now));
    const ranked = rankDecisions(decisions, now);
    expect(ranked.map((d) => d.metadata.id)).toEqual(['DEC-0002', 'DEC-0001']);
  });

  it('is a pure function — does not mutate its input array', () => {
    openRanked('DEC-0001', { created: '2026-05-15T10:00:00Z', priority: 'low' });
    openRanked('DEC-0002', { created: '2026-05-15T10:00:00Z', priority: 'critical' });
    const { decisions } = listDecisions({ workDir });
    const before = decisions.map((d) => d.metadata.id);
    rankDecisions(decisions);
    expect(decisions.map((d) => d.metadata.id)).toEqual(before);
  });
});

// ── AISDLC-463 — auto-expired event fold ─────────────────────────────────────

describe('AISDLC-463 — auto-expired projection fold', () => {
  it('folds an auto-expired event into lifecycle answered with answeredBy=auto-expired', () => {
    openDecision('DEC-0001', 'fallback decision', '2026-05-15T10:00:00Z');
    appendDecisionEvent(
      makeAutoExpiredEvent({
        decisionId: 'DEC-0001',
        chosenOptionId: 'opt-a',
        rationale: 'fallback after PT4H timebox',
        expiredAt: '2026-05-15T14:00:00.000Z',
        contextRef: 'pr:1234',
        now: new Date('2026-05-15T14:01:00Z'),
      }),
      { workDir },
    );
    const d = projectDecision('DEC-0001', { workDir });
    expect(d?.status.lifecycle).toBe('answered');
    expect(d?.status.answeredOptionId).toBe('opt-a');
    expect(d?.status.answeredBy).toBe('auto-expired');
    expect(d?.status.answeredAt).toBe('2026-05-15T14:01:00.000Z');
    // The event is preserved in the audit log with full surfacing context.
    const last = d?.decisionLog.at(-1) as Record<string, unknown>;
    expect(last.type).toBe('auto-expired');
    expect(last.rationale).toBe('fallback after PT4H timebox');
    expect(last.contextRef).toBe('pr:1234');
  });
});

describe('superseded event (AISDLC-1162)', () => {
  it('folds into lifecycle superseded and ignores a later answer', () => {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z');
    openDecision('DEC-0002', 'new', '2026-10-02T00:00:00.000Z');
    appendDecisionEvent(
      makeSupersededEvent({
        decisionId: 'DEC-0001',
        supersededBy: 'DEC-0002',
        reason: 'r',
        now: new Date('2026-10-03T00:00:00.000Z'),
      }),
      { workDir },
    );
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        chosenOptionId: 'opt-a',
        now: new Date('2026-10-04T00:00:00.000Z'),
      }),
      { workDir },
    );
    const d = projectDecision('DEC-0001', { workDir });
    expect(d?.status.lifecycle).toBe('superseded');
    expect(d?.status.supersededBy).toBe('DEC-0002');
    expect(d?.status.answeredOptionId ?? null).toBeNull();
  });

  it('does not supersede an attributed answered decision', () => {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z');
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        decisionId: 'DEC-0001',
        chosenOptionId: 'opt-a',
        by: 'operator',
        now: new Date('2026-10-03T00:00:00.000Z'),
      }),
      { workDir },
    );
    appendDecisionEvent(
      makeSupersededEvent({
        decisionId: 'DEC-0001',
        supersededBy: 'DEC-0002',
        reason: 'r',
        now: new Date('2026-10-04T00:00:00.000Z'),
      }),
      { workDir },
    );
    expect(projectDecision('DEC-0001', { workDir })?.status.lifecycle).toBe('answered');
  });

  // AISDLC-1405 — only the DEC-0091 shape (no `by`, no rationale, the
  // fallback option) may be superseded; every other answer stays final.
  function answerThenSupersede(
    fallback: string | undefined,
    answer: { chosenOptionId: string; by?: string; rationale?: string },
  ): string | undefined {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z', fallback);
    // Legacy events carry no `by`; the writer now refuses that, so seed the file directly.
    const legacy = makeOperatorAnsweredEvent({
      decisionId: 'DEC-0001',
      ...answer,
      now: new Date('2026-10-03T00:00:00.000Z'),
    });
    const legacyLine = JSON.stringify(legacy);
    mkdirSync(resolveEventsDir(workDir), { recursive: true });
    writeFileSync(
      join(resolveEventsDir(workDir), eventFileName(legacy, legacyLine)),
      legacyLine + '\n',
    );
    appendDecisionEvent(
      makeSupersededEvent({
        decisionId: 'DEC-0001',
        supersededBy: 'DEC-0002',
        reason: 'r',
        now: new Date('2026-10-04T00:00:00.000Z'),
      }),
      { workDir },
    );
    return projectDecision('DEC-0001', { workDir })?.status.lifecycle;
  }

  it('AISDLC-1405: supersedes an unattributed, unreasoned fallback answer', () => {
    expect(answerThenSupersede('opt-a', { chosenOptionId: 'opt-a' })).toBe('superseded');
    expect(projectDecision('DEC-0001', { workDir })?.status.supersededBy).toBe('DEC-0002');
  });

  it.each([
    ['names no fallback', undefined, { chosenOptionId: 'opt-a' }],
    ['picks a non-fallback option', 'opt-b', { chosenOptionId: 'opt-a' }],
    ['gives a rationale', 'opt-a', { chosenOptionId: 'opt-a', rationale: 'why' }],
    ['names an author', 'opt-a', { chosenOptionId: 'opt-a', by: 'operator' }],
  ])('AISDLC-1405: keeps an unattributed answer final when the decision %s', (_n, fb, ans) => {
    expect(answerThenSupersede(fb, ans)).toBe('answered');
  });

  // AISDLC-1576 — an answer is not final: authority decides what may replace or close it.
  function answerBy(id: string, by: string, at: string, option = 'opt-a'): void {
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        decisionId: id,
        chosenOptionId: option,
        by,
        rationale: 'r',
        now: new Date(at),
      }),
      { workDir },
    );
  }
  function supersedeBy(id: string, by: string, at: string): void {
    appendDecisionEvent(
      makeSupersededEvent({
        decisionId: id,
        supersededBy: by,
        reason: 'r',
        now: new Date(at),
      }),
      { workDir },
    );
  }

  it('AISDLC-1576: a later answer replaces the earlier one and keeps what it replaced', () => {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z');
    answerBy('DEC-0001', 'planner', '2026-10-02T00:00:00.000Z', 'opt-a');
    answerBy('DEC-0001', 'operator', '2026-10-03T00:00:00.000Z', 'opt-b');
    const s = projectDecision('DEC-0001', { workDir })!.status;
    expect(s.answeredOptionId).toBe('opt-b');
    expect(s.answeredBy).toBe('operator');
    expect(s.replacedAnswer).toEqual({
      optionId: 'opt-a',
      by: 'planner',
      at: '2026-10-02T00:00:00.000Z',
    });
  });

  it('AISDLC-1612: the scribe projects when recorded and is cleared by a later answer without one', () => {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z');
    appendDecisionEvent(
      makeOperatorAnsweredEvent({
        decisionId: 'DEC-0001',
        chosenOptionId: 'opt-a',
        by: 'operator',
        recordedBy: 'planner-1',
        rationale: 'r',
        now: new Date('2026-10-02T00:00:00.000Z'),
      }),
      { workDir },
    );
    expect(projectDecision('DEC-0001', { workDir })!.status.answeredRecordedBy).toBe('planner-1');
    answerBy('DEC-0001', 'operator', '2026-10-03T00:00:00.000Z', 'opt-b');
    const s = projectDecision('DEC-0001', { workDir })!.status;
    expect(s.answeredRecordedBy).toBeUndefined();
    expect('answeredRecordedBy' in s).toBe(false);
  });

  it('AISDLC-1576: an operator-answered decision supersedes a planner-answered one', () => {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z');
    openDecision('DEC-0002', 'new', '2026-10-01T00:00:00.000Z');
    answerBy('DEC-0001', 'planner', '2026-10-02T00:00:00.000Z');
    answerBy('DEC-0002', 'operator', '2026-10-03T00:00:00.000Z');
    supersedeBy('DEC-0001', 'DEC-0002', '2026-10-04T00:00:00.000Z');
    expect(projectDecision('DEC-0001', { workDir })?.status.lifecycle).toBe('superseded');
  });

  it.each([
    ['is open', undefined],
    ['was answered by the planner over an operator answer', 'planner'],
  ])(
    'AISDLC-1576: an operator-answered target is not superseded when the new record %s',
    (_n, by) => {
      openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z');
      openDecision('DEC-0002', 'new', '2026-10-01T00:00:00.000Z');
      answerBy('DEC-0001', 'operator', '2026-10-02T00:00:00.000Z');
      if (by) answerBy('DEC-0002', by, '2026-10-03T00:00:00.000Z');
      supersedeBy('DEC-0001', 'DEC-0002', '2026-10-04T00:00:00.000Z');
      expect(projectDecision('DEC-0001', { workDir })?.status.lifecycle).toBe('answered');
    },
  );

  it('AISDLC-1576: a superseded target stays superseded', () => {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z');
    openDecision('DEC-0002', 'new', '2026-10-01T00:00:00.000Z');
    openDecision('DEC-0003', 'newer', '2026-10-01T00:00:00.000Z');
    supersedeBy('DEC-0001', 'DEC-0002', '2026-10-02T00:00:00.000Z');
    supersedeBy('DEC-0001', 'DEC-0003', '2026-10-03T00:00:00.000Z');
    expect(projectDecision('DEC-0001', { workDir })?.status.supersededBy).toBe('DEC-0002');
  });

  it('AISDLC-1405: isUnattributedFallbackAnswer ignores non-answered and auto-expired decisions', () => {
    openDecision('DEC-0001', 'old', '2026-10-01T00:00:00.000Z', 'opt-a');
    expect(isUnattributedFallbackAnswer(projectDecision('DEC-0001', { workDir })!)).toBe(false);
    appendDecisionEvent(
      makeAutoExpiredEvent({
        decisionId: 'DEC-0001',
        chosenOptionId: 'opt-a',
        rationale: 'fallback',
        expiredAt: '2026-10-03T00:00:00.000Z',
        now: new Date('2026-10-03T00:00:00.000Z'),
      }),
      { workDir },
    );
    const d = projectDecision('DEC-0001', { workDir })!;
    expect(isUnattributedFallbackAnswer({ ...d, status: { ...d.status, answeredBy: null } })).toBe(
      false,
    );
  });
});

describe('AISDLC-1765 — recommendation on new records', () => {
  const base = {
    decisionId: 'DEC-0001',
    scope: 'workspace',
    summary: 's',
    options: [{ id: 'a', description: 'A' }],
  };

  it('projects an old record without a recommendation as before', () => {
    const old = JSON.parse(
      JSON.stringify({
        eventVersion: 'v1',
        type: 'decision-opened',
        ts: '2026-12-01T00:00:00.000Z',
        source: 'ad-hoc',
        ...base,
      }),
    );
    expect(validateDecisionEvent(old)).toBeNull();
    const d = foldDecisionEvents([old]).get('DEC-0001')!;
    expect(d.spec).toEqual({ summary: 's', options: base.options });
    expect(d.status).toEqual({ lifecycle: 'open' });
  });

  it('refuses to build a record without a declared recommendation and a reason', () => {
    const make = (extra: object) => () =>
      makeOpened({ ...base, source: 'ad-hoc', ...extra } as Parameters<typeof makeOpened>[0]);
    expect(make({})).toThrow(/recommendedOptionId/);
    expect(make({ recommendedOptionId: 'z', recommendationReason: 'r' })).toThrow(/one of/);
    expect(make({ recommendedOptionId: 'a', recommendationReason: ' ' })).toThrow(/Reason/);
    expect(make({ awaitingResearch: true })).toThrow(/await research/);
  });

  it('keeps the opening reason on the spec and validates researched options', () => {
    const event = makeOpened({
      ...base,
      source: 'ad-hoc',
      recommendedOptionId: 'a',
      recommendationReason: 'why',
    });
    expect(foldDecisionEvents([event]).get('DEC-0001')!.spec.recommendationReason).toBe('why');
    const research = {
      eventVersion: 'v1',
      type: 'research-recommendation',
      ts: '2026-12-02T00:00:00.000Z',
      decisionId: 'DEC-0001',
      recommendedOptionId: 'x',
      reason: 'r',
    };
    expect(validateDecisionEvent({ ...research, options: [] })).toMatch(/non-empty/);
    expect(
      validateDecisionEvent({ ...research, options: [{ id: 'y', description: 'Y' }] }),
    ).toMatch(/one of the options/);
    expect(
      validateDecisionEvent({ ...research, options: [{ id: 'x', description: 'X' }] }),
    ).toBeNull();
  });
});
