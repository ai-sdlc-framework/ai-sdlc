import { describe, expect, it } from 'vitest';
import {
  CONTRACT_MAJOR,
  CONTRACT_VERSION,
  MAX_STRUCTURE_TEXT,
  ControlCallError,
  ControlTransportError,
  UnsupportedContractError,
  assertSupportedContract,
  callNames,
  readCallNames,
  writeCallNames,
  calls,
  changeEvent,
  controlEvent,
  createControlClient,
  createSequenceTracker,
  isCallName,
  majorOf,
  requestFor,
  requestFrame,
  serverFrame,
  type ControlEvent,
  type Transport,
} from './index.js';

/** A transport whose peer is a function: it answers each request frame it is sent. */
function fakeService(answer: (req: { id: number; call: string; params: unknown }) => unknown) {
  let onMessage: (d: string) => void = () => undefined;
  let onClose: (r: string) => void = () => undefined;
  const sent: unknown[] = [];
  let closed = false;
  const transport: Transport = {
    send(data) {
      const req = JSON.parse(data) as { id: number; call: string; params: unknown };
      sent.push(req);
      const reply = answer(req);
      if (reply !== undefined) queueMicrotask(() => onMessage(JSON.stringify(reply)));
    },
    close() {
      closed = true;
    },
    onMessage: (cb) => (onMessage = cb),
    onClose: (cb) => (onClose = cb),
  };
  return {
    transport,
    sent,
    push: (frame: unknown) => onMessage(typeof frame === 'string' ? frame : JSON.stringify(frame)),
    drop: (reason: string) => onClose(reason),
    isClosed: () => closed,
  };
}

const ok = (id: number, result: unknown) => ({ kind: 'response', id, ok: true, result });
const meta = (contractVersion: string) => ({
  serviceVersion: '9.9.9',
  contractVersion,
  project: 'p',
});

describe('the contract', () => {
  it('lists exactly these calls: a call is added, never removed or renamed, within a major version', () => {
    expect([...callNames].sort()).toEqual(
      [
        'backlog.list',
        'backlog.show',
        'config.files',
        'decisions.answer',
        'decisions.evidence',
        'decisions.graph',
        'decisions.requestResearch',
        'decisions.researchStatus',
        'decisions.proposalStatus',
        'decisions.requestProposal',
        'decisions.acceptProposal',
        'decisions.discardProposal',
        'decisions.list',
        'decisions.show',
        'extensions.list',
        'extensions.show',
        'hierarchy.boardCounts',
        'hierarchy.boardItems',
        'hierarchy.down',
        'hierarchy.escalation',
        'hierarchy.escalations',
        'hierarchy.heldPrs',
        'hierarchy.loadout',
        'hierarchy.setLoadout',
        'hierarchy.hold',
        'hierarchy.logTail',
        'hierarchy.openTerminal',
        'hierarchy.paneTail',
        'hierarchy.restart',
        'hierarchy.resume',
        'hierarchy.roster',
        'hierarchy.status',
        'hierarchy.up',
        'hierarchy.verdict',
        'hierarchy.watchdog',
        'knowledge.get',
        'knowledge.graph',
        'knowledge.query',
        'knowledge.related',
        'knowledge.tree',
        'memory.list',
        'memory.show',
        'meta',
        'projects.add',
        'projects.list',
        'resources.limits',
        'resources.read',
        'resources.warnings',
        'rfcs.detail',
        'rfcs.list',
        'rfcs.show',
        'runs.list',
        'runs.show',
        'runs.transcript',
        'terminal.close',
        'terminal.input',
        'terminal.open',
        'terminal.resize',
        'update.status',
        'worktrees.diffSummary',
        'worktrees.fileDiff',
        'worktrees.list',
        'transcripts.read',
        'transcripts.set',
        'worktrees.openInEditor',
      ].sort(),
    );
    expect(isCallName('meta')).toBe(true);
    expect(isCallName('toString')).toBe(false);
    expect(isCallName('decisions.answer')).toBe(true);
    expect(isCallName('pr.merge')).toBe(false);
  });

  it('marks exactly the closed set of write calls as writes (AISDLC-1565 AC6)', () => {
    expect([...writeCallNames].sort()).toEqual(
      [
        'decisions.answer',
        'decisions.requestResearch',
        'decisions.requestProposal',
        'decisions.acceptProposal',
        'decisions.discardProposal',
        'hierarchy.down',
        'hierarchy.hold',
        'hierarchy.openTerminal',
        'hierarchy.restart',
        'hierarchy.resume',
        'hierarchy.setLoadout',
        'hierarchy.up',
        'projects.add',
        'terminal.close',
        'terminal.input',
        'terminal.open',
        'terminal.resize',
        'transcripts.set',
        'worktrees.openInEditor',
      ].sort(),
    );
    expect([...readCallNames, ...writeCallNames].sort()).toEqual([...callNames].sort());
    for (const name of readCallNames) expect('write' in calls[name], name).toBe(false);
    // Nothing for sending a PR back, editing settings, creating a task, closing or merging (the
    // terminal close call ends an attachment, not a PR or an issue).
    for (const name of callNames) {
      expect(name, name).not.toMatch(
        /merge|(?<!terminal\.)close|settings\.|backlog\.(create|edit)|pr\./,
      );
    }
  });

  it('raised the minor version for the added calls and left the major alone (AC4)', () => {
    expect(CONTRACT_VERSION).toBe('1.22.0');
    expect(majorOf(CONTRACT_VERSION)).toBe(1);
  });

  it('only adds calls in 1.22.0, so a client of an earlier minor still works (AISDLC-1910)', async () => {
    expect(callNames).toEqual(expect.arrayContaining(['extensions.list', 'extensions.show']));
    expect(readCallNames).toEqual(expect.arrayContaining(['extensions.list', 'extensions.show']));
    const svc = fakeService((r) => ok(r.id, meta('1.22.0')));
    await expect(createControlClient(svc.transport).connect()).resolves.toBeDefined();
  });

  it('carries a major version and reads it from a version string', () => {
    expect(majorOf(CONTRACT_VERSION)).toBe(CONTRACT_MAJOR);
    expect(majorOf('2.14.1')).toBe(2);
    expect(majorOf('v2')).toBeNull();
    expect(majorOf('')).toBeNull();
  });

  it('answers meta with the service version and the contract version', () => {
    expect(
      calls.meta.response.parse({
        serviceVersion: '0.1.0',
        contractVersion: '1.0.0',
        project: 'x',
      }),
    ).toEqual({ serviceVersion: '0.1.0', contractVersion: '1.0.0', project: 'x' });
    expect(calls.meta.response.safeParse({ serviceVersion: '0.1.0' }).success).toBe(false);
  });

  it('keeps a field a later minor version adds: loose records pass unknown fields through', () => {
    const task = {
      id: 'T',
      title: 't',
      status: 's',
      priority: 'p',
      labels: [],
      dependencies: [],
      fileLocation: 'open',
      filePath: '/x',
      lastModified: '',
      added: 'later',
    };
    expect(calls['backlog.show'].response.parse({ task })).toEqual({ task });
  });

  it('types the task detail and keeps an absent field absent (AISDLC-1610)', () => {
    const base = {
      id: 'T',
      title: 't',
      status: 's',
      priority: 'p',
      labels: [],
      dependencies: [],
      fileLocation: 'open',
      filePath: '/x',
      lastModified: '',
    };
    const full = {
      ...base,
      assignee: ['a'],
      dispatchable: false,
      blocked: { reason: 'r' },
      sections: [
        {
          heading: 'Acceptance Criteria',
          markdown: '',
          criteria: [{ number: 1, checked: true, text: 'x' }],
        },
      ],
    };
    expect(calls['backlog.show'].response.parse({ task: full })).toEqual({ task: full });
    expect(calls['backlog.show'].response.parse({ task: base })).toEqual({ task: base });
    expect(() =>
      calls['backlog.show'].response.parse({ task: { ...base, dispatchable: 'no' } }),
    ).toThrow();
  });

  it('carries an optional since on a board item and keeps it absent when unrecorded (AISDLC-1615)', () => {
    const page = (item: object) => ({ items: [item], cursor: null, total: 1 });
    const bare = { taskId: 'T', state: 'queued' };
    const timed = { ...bare, since: '2026-12-14T10:00:00.000Z' };
    expect(calls['hierarchy.boardItems'].response.parse(page(timed))).toEqual(page(timed));
    expect(calls['hierarchy.boardItems'].response.parse(page(bare))).toEqual(page(bare));
    expect(() =>
      calls['hierarchy.boardItems'].response.parse(page({ ...bare, since: 5 })),
    ).toThrow();
  });

  it('frames requests and rejects what is not a frame', () => {
    expect(requestFor(3, 'rfcs.list', {})).toEqual({
      kind: 'request',
      id: 3,
      call: 'rfcs.list',
      params: {},
    });
    expect(requestFor(4, 'rfcs.list', {}, 'proj')).toMatchObject({ project: 'proj' });
    expect(
      requestFrame.safeParse({ kind: 'request', id: 1, call: 'meta', project: 'p' }),
    ).toMatchObject({ success: true });
    expect(requestFrame.safeParse({ kind: 'request', id: 1, call: 'meta' }).success).toBe(true);
    expect(requestFrame.safeParse({ kind: 'request', call: 'meta' }).success).toBe(false);
    expect(serverFrame.safeParse({ kind: 'event', event: { type: 'changed' } }).success).toBe(
      false,
    );
  });

  it('has an event schema that is strict and has no free-text field', () => {
    expect(Object.keys(changeEvent.shape).sort()).toEqual(['project', 'seq', 'source', 'type']);
    const e = { type: 'changed', project: 'p', seq: 1, source: 'decisions' };
    expect(controlEvent.parse(e)).toEqual(e);
    expect(controlEvent.safeParse({ ...e, text: 'pane text' }).success).toBe(false);
    expect(controlEvent.safeParse({ ...e, seq: 0 }).success).toBe(false);
  });
});

describe('the client helper refuses a service whose major version it does not know (AC7)', () => {
  it('connects to the same major version, whatever the minor and patch', async () => {
    for (const v of [CONTRACT_VERSION, `${CONTRACT_MAJOR}.0.0`, `${CONTRACT_MAJOR}.7.3`]) {
      const svc = fakeService((r) => ok(r.id, meta(v)));
      await expect(createControlClient(svc.transport).connect()).resolves.toMatchObject({
        contractVersion: v,
        serviceVersion: '9.9.9',
      });
    }
  });

  it('throws UnsupportedContractError for another major version', async () => {
    for (const v of [`${CONTRACT_MAJOR + 1}.0.0`, '0.9.0', 'garbage']) {
      const svc = fakeService((r) => ok(r.id, meta(v)));
      const err = await createControlClient(svc.transport)
        .connect()
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnsupportedContractError);
      expect((err as UnsupportedContractError).serviceContractVersion).toBe(v);
    }
    expect(() => assertSupportedContract('2.0.0')).toThrow(/major version 1/);
    expect(() => assertSupportedContract('1.4.0')).not.toThrow();
  });
});

describe('the client', () => {
  it('parses each result against the call schema and rejects a result that does not match', async () => {
    const svc = fakeService((r) => ok(r.id, { queued: 'many' }));
    await expect(
      createControlClient(svc.transport).call('hierarchy.boardCounts', {}),
    ).rejects.toBeInstanceOf(ControlTransportError);
  });

  it('turns an error response into a ControlCallError', async () => {
    const svc = fakeService((r) => ({
      kind: 'response',
      id: r.id,
      ok: false,
      error: { code: 'invalid-params', message: 'bad' },
    }));
    await expect(createControlClient(svc.transport).call('rfcs.list', {})).rejects.toMatchObject({
      name: 'ControlCallError',
      code: 'invalid-params',
      message: 'bad',
    });
    expect(new ControlCallError('failed', 'x')).toBeInstanceOf(Error);
  });

  it('matches responses to requests by id when they arrive out of order', async () => {
    const held: { id: number }[] = [];
    const svc = fakeService((r) => {
      held.push(r);
      return undefined;
    });
    const c = createControlClient(svc.transport);
    const a = c.call('hierarchy.boardCounts', {});
    const b = c.call('meta', {});
    svc.push(ok(held[1]!.id, meta('1.0.0')));
    svc.push(ok(held[0]!.id, { queued: 1, inflight: 2, done: 3, failed: 4 }));
    expect(await a).toEqual({ queued: 1, inflight: 2, done: 3, failed: 4 });
    expect((await b).project).toBe('p');
    // An answer nobody asked for, and an error without an id, are ignored.
    svc.push(ok(999, {}));
    svc.push({
      kind: 'response',
      id: null,
      ok: false,
      error: { code: 'bad-request', message: 'm' },
    });
  });

  it('fails every waiting call, and later ones, when the connection closes', async () => {
    const svc = fakeService(() => undefined);
    const c = createControlClient(svc.transport);
    const waiting = c.call('meta', {});
    svc.drop('');
    await expect(waiting).rejects.toThrow('connection closed');
    await expect(c.call('meta', {})).rejects.toBeInstanceOf(ControlTransportError);
    c.close();
    expect(svc.isClosed()).toBe(true);
  });

  it('closes on a frame it cannot read', async () => {
    const svc = fakeService(() => undefined);
    const c = createControlClient(svc.transport);
    const waiting = c.call('meta', {});
    svc.push('not json');
    await expect(waiting).rejects.toThrow(/cannot read/);
    expect(svc.isClosed()).toBe(true);
  });

  it('passes events on in order and reports a gap in the sequence', async () => {
    const got: [number, string][] = [];
    const svc = fakeService(() => undefined);
    createControlClient(svc.transport, { onEvent: (e, s) => got.push([e.seq, s]) });
    const ev = (seq: number) => ({
      kind: 'event',
      event: { type: 'changed', project: 'p', seq, source: 'board' },
    });
    for (const n of [5, 6, 6, 4, 9]) svc.push(ev(n));
    expect(got).toEqual([
      [5, 'ok'],
      [6, 'ok'],
      [9, 'gap'],
    ]);
  });

  it('tracks each project on its own and starts again after a reset', () => {
    const t = createSequenceTracker();
    const e = (project: string, seq: number): ControlEvent => ({
      type: 'changed',
      project,
      seq,
      source: 'board',
    });
    expect(t.observe(e('a', 1))).toBe('ok');
    expect(t.observe(e('b', 40))).toBe('ok');
    expect(t.observe(e('a', 2))).toBe('ok');
    expect(t.observe(e('a', 4))).toBe('gap');
    t.reset('a');
    expect(t.observe(e('a', 1))).toBe('ok');
  });
});

describe('the structure block of an evidence read (contract 1.15.0)', () => {
  const ledger = {
    status: 'ledger',
    decisionId: 'DEC-0001',
    ok: true,
    claims: [],
    failures: [],
    draft: null,
  };
  const schema = calls['decisions.evidence'].response;

  it('is optional, so a service without it still parses', () => {
    expect(schema.parse(ledger)).toEqual(ledger);
  });

  it('carries situation, links and options and refuses a text over the limit', () => {
    const structure = {
      situation: 's',
      links: [{ to: 'DEC-0002', type: 'shapes', basis: 'inferred', quote: 'q', note: 'n' }],
      options: [{ id: 'a', undo: { level: 'person' }, effects: [] }],
    };
    expect(schema.parse({ ...ledger, structure })).toEqual({ ...ledger, structure });
    const long = { ...structure, situation: 'x'.repeat(MAX_STRUCTURE_TEXT + 1) };
    expect(schema.safeParse({ ...ledger, structure: long }).success).toBe(false);
  });
});
