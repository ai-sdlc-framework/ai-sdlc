import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  loginShellLookup,
  NODE_SETTING,
  NodeResolver,
  parseProbe,
  type NodeResolverDeps,
} from './node-resolve.js';

const M = '__AISDLC_NODE__';
const probe = (node: string, p: string): string => `motd\n${M}${node}${M}${p}${M}\n`;

function setup(overrides: Partial<NodeResolverDeps> = {}) {
  const errors: string[] = [];
  let lookups = 0;
  let setting = '';
  let output = probe('/nvm/bin/node', '/nvm/bin:/opt/homebrew/bin');
  const resolver = new NodeResolver({
    setting: () => setting,
    isExecutable: (f) => f !== '/missing/node',
    lookup: async () => (lookups++, output),
    hostPath: '/usr/bin',
    onError: (m) => errors.push(m),
    ...overrides,
  });
  return {
    resolver,
    errors,
    lookups: () => lookups,
    setSetting: (s: string) => (setting = s),
    setOutput: (o: string) => (output = o),
  };
}

describe('parseProbe', () => {
  it('ignores rc noise and rejects missing or relative output', () => {
    expect(parseProbe(probe('/a/node', '/a'))).toEqual({ node: '/a/node', path: '/a' });
    expect(parseProbe('command not found: node')).toBeUndefined();
    expect(parseProbe(probe('node', '/a'))).toBeUndefined();
    expect(parseProbe(`${M}/a/node`)).toEqual({ node: '/a/node', path: '' });
  });
});

describe('NodeResolver', () => {
  it('prefers the setting over the login shell node', async () => {
    const t = setup();
    t.setSetting(' /custom/bin/node ');
    expect(await t.resolver.resolve()).toEqual({
      node: '/custom/bin/node',
      path: '/custom/bin:/nvm/bin:/opt/homebrew/bin',
    });
  });

  it('keeps the setting when the shell lookup finds nothing', async () => {
    const t = setup();
    t.setSetting('/custom/bin/node');
    t.setOutput('');
    expect((await t.resolver.resolve())?.path).toBe('/custom/bin:/usr/bin');
    expect(t.errors).toEqual([]);
  });

  it('falls back to the login shell for an empty setting, looking up once', async () => {
    const t = setup();
    expect(t.resolver.current()).toBeUndefined();
    await Promise.all([t.resolver.resolve(), t.resolver.resolve()]);
    expect(t.resolver.current()).toEqual({
      node: '/nvm/bin/node',
      path: '/nvm/bin:/opt/homebrew/bin',
    });
    expect(t.lookups()).toBe(1);
  });

  it('uses the host PATH when the probe reports none', async () => {
    const t = setup();
    t.setOutput(`${M}/a/node`);
    expect((await t.resolver.resolve())?.path).toBe('/usr/bin');
  });

  it('reports one error naming the setting when node cannot be found', async () => {
    const t = setup();
    t.setOutput('');
    await Promise.all([t.resolver.resolve(), t.resolver.resolve()]);
    await t.resolver.resolve();
    expect(t.errors).toHaveLength(1);
    expect(t.errors[0]).toContain(NODE_SETTING);
    expect(t.resolver.current()).toBeUndefined();
  });

  it.each(['node', '/missing/node'])('rejects the unusable setting %s', async (value) => {
    const t = setup();
    t.setSetting(value);
    expect(await t.resolver.resolve()).toBeUndefined();
    expect(t.errors[0]).toContain(NODE_SETTING);
  });

  it('retries only after a failure', async () => {
    const t = setup();
    t.setOutput('');
    await t.resolver.resolve();
    t.setOutput(probe('/a/node', '/a'));
    t.resolver.retryIfFailed();
    expect((await t.resolver.resolve())?.node).toBe('/a/node');
    t.resolver.retryIfFailed();
    expect(t.resolver.current()?.node).toBe('/a/node');
  });

  it('discards an outcome made stale by a reset', async () => {
    const t = setup();
    t.setOutput('');
    const stale = t.resolver.resolve();
    t.resolver.reset();
    expect(await stale).toBeUndefined();
    expect(t.errors).toEqual([]);
  });
});

describe('loginShellLookup', () => {
  const withShell = async (body: string, run: (shell: string, dir: string) => Promise<void>) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'node-resolve-'));
    const shell = path.join(dir, 'shell');
    writeFileSync(shell, `#!/bin/sh\n${body}\n`);
    chmodSync(shell, 0o755);
    try {
      await run(shell, dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('runs an interactive login shell and keeps output of a failing one', async () => {
    await withShell('echo "$1"; exit 1', async (shell, dir) => {
      expect(await loginShellLookup(shell, dir)).toBe('-ilc\n');
    });
  });

  it('probes a real node through the shell', async () => {
    await withShell(`PATH="${path.dirname(process.execPath)}:$PATH"; eval "$2"`, async (s, d) => {
      expect(parseProbe(await loginShellLookup(s, d))?.node).toBe(process.execPath);
    });
  });

  it('yields empty output for a shell that does not exist', async () => {
    expect(await loginShellLookup('/no/such/shell', os.tmpdir())).toBe('');
    expect(await loginShellLookup('\0', os.tmpdir())).toBe('');
  });
});
