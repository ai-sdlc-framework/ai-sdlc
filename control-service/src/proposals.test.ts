/** AISDLC-1663: the free-text answer calls over the service. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ControlClient } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import {
  createFixture,
  removeTmpDirs,
  rosterEntry,
  type Fixture,
} from './__test-helpers/fixture.js';
import { queuedNotices } from './__test-helpers/notices.js';
import { startControlService, type ControlService } from './server.js';

const OPERATOR = 'operator:dom';
let fx: Fixture;
let service: ControlService;
let client: ControlClient;
let close: () => void;

const record = (id: string) => path.join(fx.board, 'proposals', `${id}.json`);
const status = (decisionId: string) => client.call('decisions.proposalStatus', { decisionId });

async function send(decisionId: string, text = 'do it slowly'): Promise<string> {
  const r = await client.call('decisions.requestProposal', { decisionId, text });
  if (!r.ok) throw new Error(r.reason);
  return r.requestedAt;
}

/** Writes the record as the planner's reply leaves it. */
function propose(id: string, proposal: object): void {
  const current = JSON.parse(readFileSync(record(id), 'utf8')) as object;
  writeFileSync(record(id), JSON.stringify({ ...current, status: 'proposed', proposal }));
}

function putLedger(id: string): void {
  const dir = path.join(fx.root, '.ai-sdlc', 'decisions', 'evidence');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${id}.json`),
    JSON.stringify({
      schemaVersion: 1,
      ref: id,
      draftSha256: 'a'.repeat(64),
      researchedBy: 'Explore',
      researchedAt: '2026-12-13T00:00:00.000Z',
      entries: [
        {
          id: 'f1',
          kind: 'fact',
          claim: 'c',
          status: 'checked',
          source: { command: 'true', output: 'ok', ranAt: '2026-12-13T00:00:00.000Z' },
        },
      ],
    }),
  );
}

beforeAll(async () => {
  vi.stubEnv('AI_SDLC_DECISION_CATALOG', 'experimental');
  vi.stubEnv('AI_SDLC_DECISIONS_NO_REMOTE_PERSIST', '1');
  fx = createFixture();
  const events = path.join(fx.root, '.ai-sdlc', '_decisions');
  mkdirSync(events, { recursive: true });
  writeFileSync(
    path.join(events, 'events.jsonl'),
    ['DEC-0001', 'DEC-0002', 'DEC-0003']
      .map((decisionId) =>
        JSON.stringify({
          eventVersion: 'v1',
          type: 'decision-opened',
          ts: '2026-12-01T00:00:00.000Z',
          decisionId,
          source: 'ad-hoc',
          actor: 'operator@example.com',
          scope: 'workspace',
          summary: `summary of ${decisionId}`,
          options: [{ id: 'a', description: 'A' }],
        }),
      )
      .join('\n') + '\n',
  );
  writeFileSync(
    path.join(fx.board, 'hierarchy.json'),
    JSON.stringify({
      schemaVersion: 'v1',
      sessions: ['planner', 'operator-dispatch'].map((role) =>
        rosterEntry(role, { role, project: 'p' }),
      ),
    }),
  );
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    operator: OPERATOR,
    researchNotify: { windowMs: 20, log: () => undefined },
  });
  const o = await open(service);
  close = () => o.ws.close();
  client = o.client;
  await client.connect();
});
afterAll(async () => {
  close();
  await service.close();
  removeTmpDirs();
  vi.unstubAllEnvs();
});

describe('a free-text answer over the service', () => {
  it('records the words, tells the planner and answers nothing', async () => {
    rmSync(path.join(fx.board, 'message-requests'), { recursive: true, force: true });
    const r = await client.call('decisions.requestProposal', {
      decisionId: 'DEC-0001',
      text: 'do it slowly',
    });
    expect(r).toMatchObject({ ok: true, plannerNotice: 'queued' });
    expect(queuedNotices(fx.board)).toEqual([
      expect.objectContaining({
        to: 'planner',
        text: expect.stringContaining('answer proposal requested: DEC-0001'),
      }),
    ]);
    expect(await status('DEC-0001')).toMatchObject({ state: 'requested', text: 'do it slowly' });
    const unknown = await client.call('decisions.requestProposal', {
      decisionId: 'DEC-0999',
      text: 'x',
    });
    expect(unknown).toMatchObject({ ok: false });
  });

  it('accepts nothing without a proposal for the request shown', async () => {
    const requestedAt = await send('DEC-0001');
    const early = await client.call('decisions.acceptProposal', {
      decisionId: 'DEC-0001',
      requestedAt,
    });
    expect(early).toMatchObject({ ok: false });
    propose('DEC-0001', { kind: 'option', optionId: 'a' });
    const stale = { decisionId: 'DEC-0001', requestedAt: '2000-01-01T00:00:00.000Z' };
    expect(await client.call('decisions.acceptProposal', stale)).toMatchObject({ ok: false });
    expect(await client.call('decisions.discardProposal', stale)).toMatchObject({ ok: false });
    // No ledger yet: the answer is refused and the proposal stays.
    const refused = await client.call('decisions.acceptProposal', {
      decisionId: 'DEC-0001',
      requestedAt,
    });
    expect(refused.ok === false && refused.reason).toMatch(/evidence/);
    expect(existsSync(record('DEC-0001'))).toBe(true);
  });

  it('answers with the proposed option, the words as the reason', async () => {
    putLedger('DEC-0001');
    const requestedAt = await send('DEC-0001');
    propose('DEC-0001', { kind: 'option', optionId: 'a', condition: 'after Friday' });
    const r = await client.call('decisions.acceptProposal', {
      decisionId: 'DEC-0001',
      requestedAt,
    });
    expect(r).toMatchObject({
      ok: true,
      chosenOptionId: 'a',
      event: { by: OPERATOR, rationale: 'do it slowly (condition: after Friday)' },
    });
    expect(existsSync(record('DEC-0001'))).toBe(false);
  });

  it('adds a new option and answers with it', async () => {
    putLedger('DEC-0002');
    const requestedAt = await send('DEC-0002');
    propose('DEC-0002', { kind: 'new', optionId: 'slow', description: 'Slowly' });
    const r = await client.call('decisions.acceptProposal', {
      decisionId: 'DEC-0002',
      requestedAt,
    });
    expect(r).toMatchObject({ ok: true, chosenOptionId: 'slow' });
    const shown = await client.call('decisions.show', { decisionId: 'DEC-0002' });
    expect(shown.found && shown.options.map((o) => (o as { id: string }).id)).toEqual([
      'a',
      'slow',
    ]);
  });

  it('drops a rejected proposal', async () => {
    const requestedAt = await send('DEC-0003');
    const r = await client.call('decisions.discardProposal', {
      decisionId: 'DEC-0003',
      requestedAt,
    });
    expect(r).toEqual({ ok: true, decisionId: 'DEC-0003' });
    expect(await status('DEC-0003')).toMatchObject({ state: 'none' });
  });
});
