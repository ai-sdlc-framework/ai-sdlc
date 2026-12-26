/**
 * Tests for the append-only Decision event log (RFC-0035 OQ-1 substrate).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  acquireEventLogLock,
  appendDecisionEvent,
  makeOperatorAnsweredEvent,
  makeRoutingChangedEvent,
  nextDecisionId,
  readDecisionEvents,
  resolveDecisionsDir,
  readEventLogText,
  resolveEventLogPath,
  resolveEventsDir,
  withEventLogLock,
} from './event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let workDir: string;

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'decisions-log-'));
});

afterEach(() => {
  removeFixtureDir(workDir);
});

describe('path resolution', () => {
  it('resolves the decisions dir relative to workDir', () => {
    expect(resolveDecisionsDir(workDir)).toBe(join(workDir, '.ai-sdlc', '_decisions'));
  });

  it('resolves the event log path', () => {
    expect(resolveEventLogPath(workDir)).toBe(
      join(workDir, '.ai-sdlc', '_decisions', 'events.jsonl'),
    );
  });
});

describe('appendDecisionEvent', () => {
  it.each([
    ['decision-opened', undefined],
    ['decision-opened', '  '],
    ['operator-answered', undefined],
  ] as const)('AISDLC-1406: refuses a %s event whose by is %j', (type, by) => {
    const evt =
      type === 'decision-opened'
        ? makeDecisionOpenedEvent({
            decisionId: 'DEC-0001',
            source: 'ad-hoc',
            scope: 'workspace',
            summary: 's',
            options: [{ id: 'opt-a', description: 'A' }],
            ...(by !== undefined ? { by } : {}),
          })
        : makeOperatorAnsweredEvent({
            decisionId: 'DEC-0001',
            chosenOptionId: 'opt-a',
            ...(by !== undefined ? { by } : {}),
          });
    expect(() => appendDecisionEvent(evt, { workDir })).toThrow(/'by' author is required/);
  });

  it('creates parent directories on first write', () => {
    const evt = makeDecisionOpenedEvent({
      by: 'test-author',
      decisionId: 'DEC-0001',
      source: 'ad-hoc',
      scope: 'workspace',
      summary: 'first',
      options: [{ id: 'opt-a', description: 'A' }],
    });
    const path = appendDecisionEvent(evt, { workDir });
    expect(existsSync(path)).toBe(true);
    expect(path.startsWith(resolveEventsDir(workDir))).toBe(true);
  });

  it('appends without rewriting earlier lines (append-only)', () => {
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'first',
        options: [{ id: 'opt-a', description: 'A' }],
      }),
      { workDir },
    );
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0002',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'second',
        options: [{ id: 'opt-a', description: 'A' }],
      }),
      { workDir },
    );
    const lines = readEventLogText(workDir).trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).decisionId).toBe('DEC-0001');
    expect(JSON.parse(lines[1]).decisionId).toBe('DEC-0002');
  });

  it('refuses to append a structurally-invalid event', () => {
    const bad = {
      eventVersion: 'v1',
      type: 'decision-opened',
      by: 'test-author',
      ts: '2026-05-15T12:00:00Z',
      decisionId: 'DEC-0001',
      source: 'ad-hoc',
      scope: 'workspace',
      summary: 'no options',
      options: [],
    } as unknown as Parameters<typeof appendDecisionEvent>[0];
    expect(() => appendDecisionEvent(bad, { workDir })).toThrow(/invalid event/);
    expect(existsSync(resolveEventLogPath(workDir))).toBe(false);
  });
});

describe('readDecisionEvents', () => {
  it('returns empty when the log file is missing', () => {
    const r = readDecisionEvents({ workDir });
    expect(r.events).toEqual([]);
    expect(r.skipped).toBe(0);
  });

  it('returns events in append order', () => {
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'first',
        options: [{ id: 'opt-a', description: 'A' }],
        now: new Date('2026-05-15T10:00:00Z'),
      }),
      { workDir },
    );
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0002',
        source: 'rfc-open-question',
        scope: 'rfc:RFC-0035',
        summary: 'second',
        options: [{ id: 'opt-a', description: 'A' }],
        now: new Date('2026-05-15T11:00:00Z'),
      }),
      { workDir },
    );
    const r = readDecisionEvents({ workDir });
    expect(r.events.map((e) => e.decisionId)).toEqual(['DEC-0001', 'DEC-0002']);
    expect(r.skipped).toBe(0);
  });

  it('skips malformed JSON and invalid events without aborting', () => {
    // Seed the log with one valid + two bad lines.
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'first',
        options: [{ id: 'opt-a', description: 'A' }],
      }),
      { workDir },
    );
    const path = resolveEventLogPath(workDir);
    const raw = existsSync(path) ? readFileSync(path, 'utf8') : '';
    writeFileSync(
      path,
      raw + '{not json\n' + JSON.stringify({ eventVersion: 'v2', type: 'unknown-type' }) + '\n',
      'utf8',
    );
    const r = readDecisionEvents({ workDir });
    expect(r.events).toHaveLength(1);
    expect(r.skipped).toBe(2);
  });
});

describe('nextDecisionId', () => {
  it('returns DEC-0001 on an empty log', () => {
    expect(nextDecisionId({ workDir })).toBe('DEC-0001');
  });

  it('returns the next sequential id after the highest seen', () => {
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0007',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'seven',
        options: [{ id: 'opt-a', description: 'A' }],
      }),
      { workDir },
    );
    expect(nextDecisionId({ workDir })).toBe('DEC-0008');
  });

  // AISDLC-395 code-review round 1 MAJOR #2 — file lock prevents TOCTOU
  // collisions when two callers race allocate+append on an empty log.
  it('serialises concurrent allocate-and-append via withEventLogLock', () => {
    const ids: string[] = [];
    const append = () => {
      withEventLogLock({ workDir }, () => {
        const id = nextDecisionId({ workDir });
        appendDecisionEvent(
          makeDecisionOpenedEvent({
            by: 'test-author',
            decisionId: id,
            source: 'ad-hoc',
            scope: 'workspace',
            summary: `summary-${id}`,
            options: [{ id: 'opt-a', description: 'A' }],
          }),
          { workDir },
        );
        ids.push(id);
      });
    };
    append();
    append();
    append();
    expect(ids).toEqual(['DEC-0001', 'DEC-0002', 'DEC-0003']);
    // All three were durably appended in order — no collisions, no overwrites.
    const { events } = readDecisionEvents({ workDir });
    expect(events.map((e) => e.decisionId)).toEqual(['DEC-0001', 'DEC-0002', 'DEC-0003']);
  });

  it('releases the lock so a subsequent acquire succeeds', () => {
    const release1 = acquireEventLogLock({ workDir });
    release1();
    const release2 = acquireEventLogLock({ workDir });
    release2();
  });

  it('ignores malformed decisionIds when scanning for the max', () => {
    // Direct write to bypass validation — simulate operator-edited log
    // containing a malformed line; reader should ignore it for id allocation.
    const path = resolveEventLogPath(workDir);
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0003',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'three',
        options: [{ id: 'opt-a', description: 'A' }],
      }),
      { workDir },
    );
    writeFileSync(path, 'garbage line\n', 'utf8');
    expect(nextDecisionId({ workDir })).toBe('DEC-0004');
  });
});

describe('decision-opened id uniqueness (AISDLC-1167)', () => {
  it('refuses a second decision-opened for an id, so interleaved allocations cannot collide', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { nextDecisionIdDurable } = await import('./remote-persist.js');
    const wd = mkdtempSync(join(tmpdir(), 'dupid-'));
    const prev = process.env.AI_SDLC_DECISIONS_NO_REMOTE;
    process.env.AI_SDLC_DECISIONS_NO_REMOTE = '1';
    try {
      const mk = (id: string, summary: string) =>
        makeDecisionOpenedEvent({
          decisionId: id,
          source: 'ad-hoc',
          scope: 's',
          summary,
          body: 'b',
          reversible: true,
          options: [{ id: 'a', description: 'x' }],
          by: 'operator-dispatch',
        });
      const idA = nextDecisionIdDurable({ workDir: wd });
      const idB = nextDecisionIdDurable({ workDir: wd }); // allocated before A appends
      expect(idB).toBe(idA);
      appendDecisionEvent(mk(idA, 'first'), { workDir: wd });
      expect(() => appendDecisionEvent(mk(idB, 'second'), { workDir: wd })).toThrow(
        /already has a decision-opened/,
      );
      const idB2 = nextDecisionIdDurable({ workDir: wd });
      expect(idB2).not.toBe(idA);
      appendDecisionEvent(mk(idB2, 'second'), { workDir: wd });
    } finally {
      if (prev === undefined) delete process.env.AI_SDLC_DECISIONS_NO_REMOTE;
      else process.env.AI_SDLC_DECISIONS_NO_REMOTE = prev;
      rmSync(wd, { recursive: true, force: true });
    }
  });
});

describe('routing-changed repeat refusal (AISDLC-1344)', () => {
  it('refuses the same from and to tier as the latest event, accepts a different tier', () => {
    const mk = (
      fromTier: 'operational' | 'design' | 'operator',
      toTier: 'operational' | 'design' | 'operator',
      ms: number,
    ) =>
      makeRoutingChangedEvent({
        decisionId: 'DEC-0001',
        fromTier,
        toTier,
        now: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms)),
      });
    appendDecisionEvent(mk('operational', 'design', 1), { workDir });
    expect(() => appendDecisionEvent(mk('operational', 'design', 2), { workDir })).toThrow(
      /refusing the repeat/,
    );
    expect(() => appendDecisionEvent(mk('design', 'operator', 3), { workDir })).not.toThrow();
    expect(
      readDecisionEvents({ workDir }).events.filter((e) => e.type === 'routing-changed'),
    ).toHaveLength(2);
  });
});
