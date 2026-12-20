/** AISDLC-1662: `decisions.requestResearch` and `decisions.researchStatus` over the service. */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
const logged: string[] = [];
let fx: Fixture;
let service: ControlService;
let client: ControlClient;
let close: () => void;

const opened = (id: string) => ({
  eventVersion: 'v1',
  type: 'decision-opened',
  ts: '2026-12-01T00:00:00.000Z',
  decisionId: id,
  source: 'ad-hoc',
  actor: 'operator@example.com',
  scope: 'workspace',
  summary: `summary of ${id}`,
  options: [{ id: 'a', description: 'A' }],
});

const record = (id: string) => path.join(fx.board, 'research', `${id}.json`);

function editRecord(id: string, change: object): void {
  const current = JSON.parse(readFileSync(record(id), 'utf8')) as object;
  writeFileSync(record(id), JSON.stringify({ ...current, ...change }));
}

/** A ledger on disk, written `secondsFromNow` relative to now. */
function putLedger(id: string, quote: string, secondsFromNow: number): void {
  const dir = path.join(fx.root, '.ai-sdlc', 'decisions', 'evidence');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  writeFileSync(
    file,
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
          claim: 'The README names a project',
          status: 'checked',
          source: { file: 'README.md', line: 1, quote },
        },
      ],
    }),
  );
  const at = new Date(Date.now() + secondsFromNow * 1000);
  utimesSync(file, at, at);
}

const status = (decisionId: string) => client.call('decisions.researchStatus', { decisionId });

beforeAll(async () => {
  fx = createFixture();
  const events = path.join(fx.root, '.ai-sdlc', '_decisions');
  mkdirSync(events, { recursive: true });
  writeFileSync(
    path.join(events, 'events.jsonl'),
    [
      opened('DEC-0001'),
      opened('DEC-0002'),
      opened('DEC-0004'),
      opened('DEC-0005'),
      {
        eventVersion: 'v1',
        type: 'operator-answered',
        ts: '2026-12-02T00:00:00.000Z',
        decisionId: 'DEC-0002',
        chosenOptionId: 'a',
        by: 'operator',
      },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n') + '\n',
  );
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    operator: OPERATOR,
    researchNotify: { windowMs: 200, log: (line) => void logged.push(line) },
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
});

describe('decisions.requestResearch (AC1)', () => {
  it('writes one record for the decision and replaces it on a repeat', async () => {
    const first = await client.call('decisions.requestResearch', {
      decisionId: 'DEC-0001',
      note: 'first',
    });
    expect(first).toMatchObject({ ok: true, decisionId: 'DEC-0001' });
    editRecord('DEC-0001', { status: 'failed', reason: 'x', failedAt: '2026-12-02T00:00:00.000Z' });
    await client.call('decisions.requestResearch', { decisionId: 'DEC-0001' });
    const saved = JSON.parse(readFileSync(record('DEC-0001'), 'utf8'));
    expect(saved).toMatchObject({ status: 'requested', requestedBy: OPERATOR });
    expect(saved).not.toHaveProperty('note');
    expect(saved).not.toHaveProperty('reason');
    expect(readdirSync(path.join(fx.board, 'research'))).toEqual(['DEC-0001.json']);
  });

  it.each([
    ['DEC-0002', /is answered, not open/],
    ['DEC-0999', /decision not found/],
    ['../../x', /invalid decision id/],
  ])('refuses %s and writes nothing', async (decisionId, why) => {
    const r = await client.call('decisions.requestResearch', { decisionId });
    expect(r.ok === false && r.reason).toMatch(why);
    expect(existsSync(record(decisionId))).toBe(false);
  });
});

describe('decisions.researchStatus (AC2)', () => {
  it('returns none, requested, running, failed and ledger', async () => {
    expect(await status('DEC-0999')).toEqual({ state: 'none', decisionId: 'DEC-0999' });
    expect(await status('../../x')).toEqual({ state: 'none', decisionId: '../../x' });

    await client.call('decisions.requestResearch', { decisionId: 'DEC-0001', note: 'why' });
    expect(await status('DEC-0001')).toMatchObject({ state: 'requested', note: 'why' });

    const startedAt = '2026-12-17T10:00:00.000Z';
    editRecord('DEC-0001', { status: 'running', startedAt, session: 'planner' });
    expect(await status('DEC-0001')).toMatchObject({
      state: 'running',
      startedAt,
      session: 'planner',
    });

    editRecord('DEC-0001', { status: 'failed', failedAt: startedAt, reason: 'usage limit' });
    expect(await status('DEC-0001')).toMatchObject({ state: 'failed', reason: 'usage limit' });

    // A ledger older than the request (the one a re-run was asked for) does not answer it.
    putLedger('DEC-0001', 'not there at all', -3600);
    expect(await status('DEC-0001')).toMatchObject({ state: 'failed' });

    putLedger('DEC-0001', 'not there at all', 60);
    expect(await status('DEC-0001')).toEqual({
      state: 'ledger',
      decisionId: 'DEC-0001',
      ok: false,
    });
    putLedger('DEC-0001', 'a project', 60);
    expect(await status('DEC-0001')).toMatchObject({ state: 'ledger', ok: true });
  });

  it('treats an unreadable record as no request', async () => {
    writeFileSync(path.join(fx.board, 'research', 'DEC-0003.json'), '{ nope');
    expect(await status('DEC-0003')).toMatchObject({ state: 'none' });
  });
});

describe('the planner notice of a research request (AISDLC-1665)', () => {
  const request = (decisionId: string) => client.call('decisions.requestResearch', { decisionId });
  const roster = (sessions: object[]) =>
    writeFileSync(
      path.join(fx.board, 'hierarchy.json'),
      JSON.stringify({ schemaVersion: 'v1', sessions }),
    );
  const session = (name: string, role: string) => rosterEntry(name, { role, project: 'p' });
  const planner = session('planner', 'planner');
  const dispatch = session('operator-dispatch', 'operator-dispatch');
  const suffix = '; run the decision-rubric research step and attach the ledger';

  beforeEach(() => {
    logged.length = 0;
    rmSync(path.join(fx.board, 'message-requests'), { recursive: true, force: true });
    roster([planner, dispatch]);
  });

  it('queues one line to the planner naming the decision', async () => {
    expect(await request('DEC-0004')).toMatchObject({ ok: true, plannerNotice: 'queued' });
    expect(queuedNotices(fx.board)).toEqual([
      expect.objectContaining({
        to: 'planner',
        text: `research requested: DEC-0004 summary of DEC-0004${suffix}`,
      }),
    ]);
  });

  it('queues one line with three ids for three requests inside the window', async () => {
    const ids = ['DEC-0001', 'DEC-0004', 'DEC-0005'];
    const all = await Promise.all(ids.map(request));
    expect(all).toEqual(ids.map(() => expect.objectContaining({ plannerNotice: 'queued' })));
    expect(queuedNotices(fx.board).map((n) => n.text)).toEqual([
      `research requested: ${ids.join(', ')}${suffix}`,
    ]);
  });

  it.each([
    ['no planner in the roster', [dispatch], 'no-planner', /no running planner/],
    ['no dispatch session to deliver', [planner], 'not-queued', /no running dispatch/],
  ])('writes the record and says so with %s', async (_n, sessions, outcome, why) => {
    roster(sessions);
    expect(await request('DEC-0004')).toMatchObject({ ok: true, plannerNotice: outcome });
    expect(existsSync(record('DEC-0004'))).toBe(true);
    expect(queuedNotices(fx.board)).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(why);
  });
});
