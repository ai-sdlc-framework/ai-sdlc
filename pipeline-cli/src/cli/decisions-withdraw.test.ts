/**
 * AISDLC-1501 — `withdraw` on states the event store cannot be seeded with: an archived
 * decision (no event moves one there yet) and an empty option list (`decision-opened`
 * validation requires an option). The projection is stubbed for the CLI cases.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDecisionsCli } from './decisions.js';
import { validateDecisionEvent, type DecisionEvent } from '../decisions/decision-record.js';
import {
  makeDecisionWithdrawnEvent,
  makeOperatorAnsweredEvent,
  readDecisionEvents,
} from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { foldDecisionEvents } from '../decisions/projection.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const stub = vi.hoisted(() => ({ lifecycle: 'open' }));

vi.mock('../decisions/projection.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../decisions/projection.js')>()),
  projectDecision: () => ({ spec: { options: [] }, status: { lifecycle: stub.lifecycle } }),
}));

const savedArgv = process.argv;
const savedFlag = process.env.AI_SDLC_DECISION_CATALOG;
let tmp: string;
let errs: string[];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cli-dec-withdraw-'));
  errs = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation((c) => {
    errs.push(String(c));
    return true;
  });
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`process.exit(${code})`);
  });
  process.env.AI_SDLC_DECISION_CATALOG = 'experimental';
});

afterEach(() => {
  process.argv = savedArgv;
  if (savedFlag === undefined) delete process.env.AI_SDLC_DECISION_CATALOG;
  else process.env.AI_SDLC_DECISION_CATALOG = savedFlag;
  vi.restoreAllMocks();
  removeFixtureDir(tmp);
});

async function withdraw(): Promise<void> {
  process.argv = ['node', 'cli-decisions', '--work-dir', tmp];
  process.argv.push('withdraw', 'DEC-0001', '--reason', 'moot', '--actor', 'planner');
  await buildDecisionsCli().parseAsync();
}

describe('withdraw (AISDLC-1501)', () => {
  it('appends the event for a decision with an empty option list', async () => {
    stub.lifecycle = 'open';
    await withdraw();
    expect(readDecisionEvents({ workDir: tmp }).events).toMatchObject([
      { type: 'decision-withdrawn', decisionId: 'DEC-0001', reason: 'moot', by: 'planner' },
    ]);
  });

  it('refuses an archived decision and writes nothing', async () => {
    stub.lifecycle = 'archived';
    await expect(withdraw()).rejects.toThrow('process.exit(1)');
    expect(errs.join('')).toContain('DEC-0001 is already archived');
    expect(readDecisionEvents({ workDir: tmp }).events).toEqual([]);
  });

  it('projects withdrawn with an empty option list, and later answers do not reopen it', () => {
    const at = (day: number): Date => new Date(Date.UTC(2026, 9, day));
    const events: DecisionEvent[] = [
      makeDecisionOpenedEvent({
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 's',
        options: [],
        now: at(1),
      }),
      makeDecisionWithdrawnEvent({ decisionId: 'DEC-0001', reason: 'moot', by: 'a', now: at(2) }),
      makeOperatorAnsweredEvent({ decisionId: 'DEC-0001', chosenOptionId: 'x', now: at(3) }),
    ];
    const decision = foldDecisionEvents(events).get('DEC-0001')!;
    expect(decision.status.lifecycle).toBe('withdrawn');
    expect(decision.status.answeredOptionId ?? null).toBeNull();
    expect(decision.decisionLog).toHaveLength(3);
  });

  it('leaves a decision closed as it was when a withdrawal arrives later', () => {
    const at = (day: number): Date => new Date(Date.UTC(2026, 9, day));
    const decision = foldDecisionEvents([
      makeDecisionOpenedEvent({
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 's',
        options: [{ id: 'opt-a', description: 'a' }],
        now: at(1),
      }),
      makeOperatorAnsweredEvent({ decisionId: 'DEC-0001', chosenOptionId: 'opt-a', now: at(2) }),
      makeDecisionWithdrawnEvent({ decisionId: 'DEC-0001', reason: 'moot', by: 'a', now: at(3) }),
    ]).get('DEC-0001')!;
    expect(decision.status.lifecycle).toBe('answered');
  });

  it('validates the event: a reason and an actor are required', () => {
    const evt = makeDecisionWithdrawnEvent({ decisionId: 'DEC-0001', reason: 'moot', by: 'a' });
    expect(validateDecisionEvent(evt)).toBeNull();
    expect(validateDecisionEvent({ ...evt, reason: ' ' })).toMatch(/reason is required/);
    expect(validateDecisionEvent({ ...evt, by: undefined })).toMatch(/by is required/);
  });
});
