import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadoutRestartState, LOADOUT_RESTART_WAIT_MS, restartLoadout } from './loadout-restart.js';
import type { HierarchyDeps, RosterEntry } from './types.js';

/** Sessions on the old set, and which of them are busy; a restart removes one. */
const world = {
  old: new Set<string>(),
  busy: new Set<string>(),
  restarted: [] as string[],
  outcome: 'restart' as 'restart' | 'refuse' | 'fail' | 'throw' | 'turns-busy',
};

vi.mock('./restart.js', () => ({
  staleLoadoutSessions: (_d: unknown, role: string) =>
    role === 'executor' ? [...world.old].map((name) => ({ name }) as RosterEntry) : [],
  isBusy: (_d: unknown, e: RosterEntry) => world.busy.has(e.name),
  holdsInflight: () => undefined,
  hierarchyApplyLoadout: async (_role: string, opts: { only: string; waitSec: number }) => {
    expect(opts.waitSec).toBe(0);
    const name = opts.only;
    const out = { restarted: [], deferred: [], skipped: [] as string[], failed: [] as unknown[] };
    const outcome = world.outcome;
    if (outcome === 'throw') throw new Error('secret command line');
    if (outcome === 'turns-busy') {
      world.outcome = 'restart';
      out.failed.push({ name, error: `'${name}' was still busy after 0 s` });
    } else if (outcome === 'refuse') out.skipped.push(`${name}: refusing to restart '${name}'`);
    else if (outcome === 'fail') out.failed.push({ name, error: 'secret command line' });
    else {
      world.restarted.push(name);
      world.old.delete(name);
    }
    return out;
  },
}));

let clock = 0;
let onSleep: () => void;
const deps = (board: string): HierarchyDeps =>
  ({
    boardDir: board,
    now: () => new Date(clock),
    sleep: async () => onSleep(),
  }) as unknown as HierarchyDeps;

const settled = (board: string) =>
  vi.waitFor(() => expect(loadoutRestartState(board).pending).toEqual([]));

beforeEach(() => {
  clock = 0;
  world.old = new Set();
  world.busy = new Set();
  world.restarted = [];
  world.outcome = 'restart';
  onSleep = () => undefined;
});

describe('restartLoadout (AISDLC-1742)', () => {
  it('restarts an idle session at once and a busy one only after it is idle', async () => {
    world.old = new Set(['busy', 'idle']);
    world.busy = new Set(['busy']);
    let sleeps = 0;
    onSleep = () => {
      expect(world.restarted).toEqual(['idle']);
      expect(loadoutRestartState('b1').pending).toEqual(['busy']);
      if (++sleeps === 3) world.busy.clear();
    };
    expect(restartLoadout(deps('b1'))).toEqual({ restarting: ['idle'], waiting: ['busy'] });
    // A second click joins the run that is waiting.
    expect(restartLoadout(deps('b1')).waiting).toEqual(['busy']);
    await settled('b1');
    expect(world.restarted).toEqual(['idle', 'busy']);
  });

  it('tries again when the session turns busy between the check and the restart', async () => {
    world.old = new Set(['a']);
    world.outcome = 'turns-busy';
    restartLoadout(deps('b2'));
    await settled('b2');
    expect(world.restarted).toEqual(['a']);
  });

  it.each([
    ['refuse', "a: refusing to restart 'a'"],
    ['fail', 'a: the restart failed; check it with cli-hierarchy status'],
    ['throw', 'a: the restart failed; check it with cli-hierarchy status'],
  ] as const)('says why on %s, without the text of a launch failure', async (outcome, note) => {
    world.old = new Set(['a']);
    world.outcome = outcome;
    restartLoadout(deps(`b-${outcome}`));
    await settled(`b-${outcome}`);
    expect(loadoutRestartState(`b-${outcome}`).notes).toEqual([note]);
  });

  it('gives up on a session that stays busy, and on a board it cannot read', async () => {
    world.old = new Set(['a']);
    world.busy = new Set(['a']);
    onSleep = () => {
      clock += LOADOUT_RESTART_WAIT_MS;
    };
    restartLoadout(deps('b3'));
    await settled('b3');
    expect(loadoutRestartState('b3').notes).toEqual(['a: it stayed busy, so it was not restarted']);
    expect(world.restarted).toEqual([]);

    onSleep = () => {
      throw new Error('gone');
    };
    restartLoadout(deps('b4'));
    await settled('b4');
    expect(loadoutRestartState('unknown')).toEqual({ pending: [], notes: [] });
  });
});
