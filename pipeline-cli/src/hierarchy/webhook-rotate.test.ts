import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { ACCEPTED_FILE } from '../dispatch/webhook-receiver.js';
import type { HierarchyDeps } from './types.js';
import { forwarderArgs, forwarderPlistPath, renderPlist } from './webhook-forwarder.js';
import { ROTATE_VERIFY_ROUNDS, rotateWebhookSecret } from './webhook-rotate.js';
import {
  ensureWebhookSecretFile,
  resolveWebhookSecret,
  webhookSecretPath,
  writeWebhookSecretFile,
} from './webhook-secret.js';

let home: string;
let board: string;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'whrot-home-'));
  board = mkdtempSync(path.join(os.tmpdir(), 'whrot-board-'));
});
afterEach(() => {
  removeFixtureDir(home);
  removeFixtureDir(board);
});

interface Opts {
  /** The secret GitHub's ping is accepted for; absent accepts whatever is on disk. */
  accept?: (onDisk: string | undefined) => boolean;
  spawnFails?: boolean;
  feed?: unknown;
}

const setup = (opts: Opts = {}) => {
  const lines: string[] = [];
  const spawned: (string | undefined)[] = [];
  const killed: number[] = [];
  let pings = 0;
  const deps = {
    boardDir: board,
    cwd: board,
    env: { HOME: home, AI_SDLC_WEBHOOK_SECRET: 'old-variable' },
    log: (l: string) => lines.push(l),
    now: () => new Date(),
    sleep: async () => undefined,
    sleepMs: () => undefined,
    isAlive: () => true,
    isPortFree: () => true,
    probeWebhookIdentity: () => undefined,
    killProcess: (pid: number) => killed.push(pid),
    spawnWebhook: () => {
      if (opts.spawnFails && spawned.length === 0) {
        spawned.push(undefined);
        throw new Error(`spawn failed with ${resolveWebhookSecret(deps).secret}`);
      }
      spawned.push(resolveWebhookSecret(deps).secret);
    },
    run: (f: string, a: readonly string[]) => {
      const out = (stdout: string) => ({ status: 0, stdout, stderr: '' });
      if (f === 'gh' && a[0] === 'repo') return out('o/r\n');
      if (f === 'gh' && a[1] === 'repos/o/r/hooks')
        return out(
          JSON.stringify([
            { id: 7, name: 'cli', config: { url: 'https://webhook-forwarder.github.com/hook' } },
            { id: 8, name: 'web', config: { url: 'https://example.test' } },
          ]),
        );
      if (f === 'gh' && a.includes('repos/o/r/hooks/7/pings')) {
        pings += 1;
        if ((opts.accept ?? (() => true))(spawned[spawned.length - 1])) {
          writeFileSync(path.join(board, ACCEPTED_FILE), '{}');
        }
      }
      return out('');
    },
  } as unknown as HierarchyDeps;
  writeFileSync(
    path.join(board, 'webhook.json'),
    JSON.stringify({
      pid: 4242,
      port: 9,
      feed: 'feed' in opts ? opts.feed : { kind: 'gh-forward', agent: 'x.y' },
    }),
  );
  // A marker from the old receiver must not count.
  writeFileSync(path.join(board, ACCEPTED_FILE), '{}');
  return { deps, lines, spawned, killed, pings: () => pings };
};

const fileSecret = (deps: HierarchyDeps): string | undefined => {
  try {
    return readFileSync(webhookSecretPath(deps)!, 'utf-8').trim();
  } catch {
    return undefined;
  }
};

describe('webhook rotate-secret (AISDLC-1705)', () => {
  it('writes a new secret, restarts and succeeds once a delivery is accepted', async () => {
    const s = setup();
    ensureWebhookSecretFile(s.deps);
    const before = fileSecret(s.deps)!;
    await rotateWebhookSecret(s.deps, 'darwin');
    const after = fileSecret(s.deps)!;
    expect(after).toMatch(/^[0-9a-f]{64}$/);
    expect(after).not.toBe(before);
    expect(s.spawned).toEqual([after]);
    expect(s.killed).toEqual([4242]);
    // One ping of the hook cleanup at the stop, one of the check.
    expect(s.pings()).toBe(2);
    expect(s.lines.join('\n')).not.toMatch(new RegExp(`${before}|${after}|old-variable`));
  });

  it('restores the previous secret and fails when no delivery is accepted', async () => {
    const previous: { value?: string } = {};
    const s = setup({ accept: (onDisk) => onDisk === previous.value });
    ensureWebhookSecretFile(s.deps);
    const before = fileSecret(s.deps);
    previous.value = before;
    const error = await rotateWebhookSecret(s.deps, 'darwin').then(
      () => undefined,
      (e: Error) => e.message,
    );
    expect(error).toMatch(/not rotated: no signed delivery was accepted; the previous secret was/);
    expect(fileSecret(s.deps)).toBe(before);
    // Plus one cleanup ping at each of the two stops.
    expect(s.pings()).toBe(ROTATE_VERIFY_ROUNDS + 2);
    expect(s.spawned).toHaveLength(2);
    expect(s.spawned[1]).toBe(before);
    expect(error).not.toContain(before);
    expect(error).not.toContain(s.spawned[0]);
  });

  it('restores and redacts when the restart throws', async () => {
    const s = setup({ spawnFails: true });
    ensureWebhookSecretFile(s.deps);
    const before = fileSecret(s.deps);
    const error = await rotateWebhookSecret(s.deps, 'darwin').catch((e: Error) => e.message);
    expect(error).toContain('spawn failed with [redacted]');
    expect(fileSecret(s.deps)).toBe(before);
  });

  it('restores the installed forwarder secret when there was no file', async () => {
    const s = setup({ accept: () => false });
    const plist = forwarderPlistPath(s.deps);
    mkdirSync(path.dirname(plist), { recursive: true });
    writeFileSync(plist, renderPlist(forwarderArgs('o/r', 9, 'a&b'), '/l', '/p', 'x.y'));
    await expect(rotateWebhookSecret(s.deps, 'darwin')).rejects.toThrow(/previous secret was/);
    expect(fileSecret(s.deps)).toBe('a&b');
  });

  it('removes the new file when there was no previous secret at all', async () => {
    const s = setup({ accept: () => false });
    delete s.deps.env.AI_SDLC_WEBHOOK_SECRET;
    await expect(rotateWebhookSecret(s.deps, 'darwin')).rejects.toThrow(/no previous secret/);
  });

  it('reports a failed restore', async () => {
    const s = setup({ accept: () => false });
    ensureWebhookSecretFile(s.deps);
    let starts = 0;
    s.deps.spawnWebhook = () => {
      starts += 1;
      if (starts > 1) throw new Error('still broken');
    };
    await expect(rotateWebhookSecret(s.deps, 'darwin')).rejects.toThrow(/restoring also failed/);
  });

  it.each([
    ['a tunnel', { kind: 'tunnel' }, 'darwin' as const, /supervised gh-forward/],
    ['a hand-started forwarder', { kind: 'gh-forward', pid: 3 }, 'darwin' as const, /supervised/],
    ['another platform', { kind: 'gh-forward' }, 'linux' as const, /macOS only/],
  ])('refuses %s without changing anything', async (_n, feed, platform, message) => {
    const s = setup({ feed });
    await expect(rotateWebhookSecret(s.deps, platform)).rejects.toThrow(message);
    expect(fileSecret(s.deps)).toBeUndefined();
    expect(s.killed).toEqual([]);
  });

  it('refuses a refused file, and a host with no home directory', async () => {
    const s = setup();
    mkdirSync(path.dirname(webhookSecretPath(s.deps)!), { recursive: true });
    writeWebhookSecretFile(webhookSecretPath(s.deps)!, '');
    await expect(rotateWebhookSecret(s.deps, 'darwin')).rejects.toThrow(/it is empty/);
    rmSync(webhookSecretPath(s.deps)!);
    delete s.deps.env.HOME;
    await expect(rotateWebhookSecret(s.deps, 'darwin')).rejects.toThrow(/no home directory/);
  });
});
