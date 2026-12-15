import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeService } from './__test-helpers/fake-service.js';
import { createServiceStore, unsupportedMessage, INSTALL_HINT } from './service.js';
import { UnsupportedContractError } from '@ai-sdlc/control-contract';

function setup(fake = new FakeService(), readToken?: () => Promise<string>) {
  const sleeps: (() => void)[] = [];
  const store = createServiceStore({
    readToken: readToken ?? (() => Promise.resolve(fake.token)),
    socketFactory: fake.factory,
    sleep: () => new Promise<void>((r) => sleeps.push(r)),
  });
  return { fake, store, sleeps, done: store.start() };
}

const oneProject = (fake: FakeService) =>
  (fake.projects = [
    {
      id: 'alpha',
      decisions: ['open', 'answered', 'open'],
      sessions: ['running', 'idle'],
      failed: 2,
    },
  ]);

const stoppers: (() => void)[] = [];
afterEach(() => stoppers.splice(0).forEach((s) => s()));

describe('connection', () => {
  it('connects with the token and shows the project counts', async () => {
    const fake = new FakeService();
    oneProject(fake);
    const { store } = setup(fake);
    stoppers.push(store.stop);
    await vi.waitFor(() => expect(store.getSnapshot().projects[0]?.counts?.waiting).toBe(2));
    expect(store.getSnapshot().status).toMatchObject({
      kind: 'connected',
      serviceVersion: '0.1.0',
    });
    expect(store.getSnapshot().projects[0]).toMatchObject({
      id: 'alpha',
      counts: { waiting: 2, running: 1, failed: 2 },
    });
  });

  it('refuses a service of an unknown major version and says which side is older', async () => {
    const fake = new FakeService();
    fake.contractVersion = '2.0.0';
    const { store, done } = setup(fake);
    await done;
    const status = store.getSnapshot().status;
    expect(status.kind).toBe('unsupported');
    expect((status as { message: string }).message).toContain('This app is older than the service');

    const older = unsupportedMessage(new UnsupportedContractError('0.9.0'));
    expect(older).toContain('The service is older than this app');
    expect(unsupportedMessage(new UnsupportedContractError('garbage'))).toContain('older');
  });

  it('says the service is not installed when no token file exists', async () => {
    const { store } = setup(new FakeService(), () => Promise.reject(new Error('no token file')));
    stoppers.push(store.stop);
    await vi.waitFor(() => expect(store.getSnapshot().status.kind).toBe('not-installed'));
    expect((store.getSnapshot().status as { message: string }).message).toContain(INSTALL_HINT);
  });

  it('says the service is not installed when nothing answers, then connects once it does', async () => {
    const fake = new FakeService();
    fake.up = false;
    oneProject(fake);
    const { store, sleeps } = setup(fake);
    stoppers.push(store.stop);
    await vi.waitFor(() => expect(store.getSnapshot().status.kind).toBe('not-installed'));
    expect((store.getSnapshot().status as { message: string }).message).toContain(INSTALL_HINT);
    fake.up = true;
    await vi.waitFor(() => expect(sleeps.length).toBe(1));
    sleeps[0]!();
    await vi.waitFor(() => expect(store.getSnapshot().status.kind).toBe('connected'));
  });

  it('reconnects with the new token after the service restarts', async () => {
    const fake = new FakeService();
    oneProject(fake);
    const { store, sleeps } = setup(fake);
    stoppers.push(store.stop);
    await vi.waitFor(() => expect(store.getSnapshot().status.kind).toBe('connected'));
    fake.restart('token-2');
    await vi.waitFor(() => expect(store.getSnapshot().status.kind).toBe('reconnecting'));
    await vi.waitFor(() => expect(sleeps.length).toBe(1));
    sleeps[0]!();
    await vi.waitFor(() => expect(store.getSnapshot().status.kind).toBe('connected'));
    expect(store.getSnapshot().projects[0]?.counts?.failed).toBe(2);
  });

  it('re-reads every count after a gap in a project sequence', async () => {
    const fake = new FakeService();
    oneProject(fake);
    const { store } = setup(fake);
    stoppers.push(store.stop);
    await vi.waitFor(() => expect(store.getSnapshot().projects[0]?.counts?.failed).toBe(2));
    fake.emit('alpha', 'board', 1);
    await vi.waitFor(() =>
      expect(fake.requests.filter((r) => r.call === 'hierarchy.boardCounts').length).toBe(2),
    );
    const before = fake.requests.length;
    fake.projects[0]!.decisions.push('open');
    fake.projects[0]!.sessions.push('running');
    fake.emit('alpha', 'board', 5);
    await vi.waitFor(() =>
      expect(store.getSnapshot().projects[0]?.counts).toEqual({
        waiting: 3,
        running: 2,
        failed: 2,
        notices: 3,
      }),
    );
    const calls = fake.requests.slice(before).map((r) => r.call);
    expect(calls).toEqual(
      expect.arrayContaining(['decisions.list', 'hierarchy.roster', 'hierarchy.boardCounts']),
    );
  });
});

describe('project list kept current from events', () => {
  it('re-reads only the part an event names', async () => {
    const fake = new FakeService();
    oneProject(fake);
    const { store } = setup(fake);
    stoppers.push(store.stop);
    await vi.waitFor(() => expect(store.getSnapshot().projects[0]?.counts?.waiting).toBe(2));
    fake.projects[0]!.decisions.push('open');
    fake.emit('alpha', 'decisions');
    await vi.waitFor(() => expect(store.getSnapshot().projects[0]?.counts?.waiting).toBe(3));
    fake.projects[0]!.sessions.push('running');
    fake.projects[0]!.failed = 0;
    fake.emit('alpha', 'orchestrator');
    await vi.waitFor(() =>
      expect(store.getSnapshot().projects[0]?.counts).toEqual({
        waiting: 3,
        running: 2,
        failed: 0,
        notices: 3,
      }),
    );
  });

  it('loads a project it did not know when an event names it, and skips an unavailable one', async () => {
    const fake = new FakeService();
    oneProject(fake);
    fake.projects.push({ id: 'gone', available: false, decisions: [], sessions: [], failed: 0 });
    const { store } = setup(fake);
    stoppers.push(store.stop);
    await vi.waitFor(() => expect(store.getSnapshot().projects.length).toBe(2));
    await vi.waitFor(() => expect(store.getSnapshot().projects[0]?.counts?.waiting).toBe(2));
    expect(store.getSnapshot().projects[1]?.counts).toBeNull();
    fake.projects.push({ id: 'beta', decisions: ['open'], sessions: [], failed: 1 });
    fake.emit('beta', 'board');
    await vi.waitFor(() =>
      expect(store.getSnapshot().projects.find((p) => p.id === 'beta')?.counts).toEqual({
        waiting: 1,
        running: 0,
        failed: 1,
        notices: 1,
      }),
    );
  });

  it('notifies subscribers and stops cleanly', async () => {
    const fake = new FakeService();
    oneProject(fake);
    const { store, done } = setup(fake);
    const seen = vi.fn();
    const off = store.subscribe(seen);
    await vi.waitFor(() => expect(store.getSnapshot().status.kind).toBe('connected'));
    expect(seen).toHaveBeenCalled();
    off();
    store.stop();
    await done;
    expect(store.getSnapshot().status.kind).toBe('connected');
  });
});
