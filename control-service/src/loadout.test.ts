import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { startControlService, type ControlService } from './server.js';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';

const SECRETS = ['sk-fixture-secret', 'browser-mcp-command', 'https://tracker.example', 'ENVVALUE'];

const json = (file: string, doc: unknown): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(doc));
};

let service: ControlService | undefined;
afterEach(async () => {
  await service?.close();
  service = undefined;
  vi.unstubAllEnvs();
});
afterAll(() => removeTmpDirs());

/** A project with two servers that hold credentials, the ai-sdlc plugin and one other. */
async function start() {
  const fx = createFixture();
  vi.stubEnv('HOME', fx.home);
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  const claude = path.join(fx.home, '.claude');
  const aiSdlc = path.join(claude, 'plugins', 'cache', 'ai-sdlc');
  const slack = path.join(claude, 'plugins', 'cache', 'slack');
  json(path.join(fx.home, '.claude.json'), {
    mcpServers: {
      browser: { command: 'browser-mcp-command', env: { TOKEN: 'ENVVALUE' } },
      tracker: {
        type: 'http',
        url: 'https://tracker.example',
        headers: { Authorization: 'sk-fixture-secret' },
      },
    },
  });
  json(path.join(claude, 'plugins', 'installed_plugins.json'), {
    plugins: {
      'ai-sdlc@local': [{ scope: 'user', installPath: aiSdlc }],
      'slack@slack': [{ scope: 'user', installPath: slack }],
    },
  });
  json(path.join(aiSdlc, '.mcp.json'), { mcpServers: { 'ai-sdlc': { command: 'bash' } } });
  json(path.join(slack, '.mcp.json'), { mcpServers: { slack: { url: 'https://s.example' } } });
  json(path.join(claude, 'settings.json'), {
    enabledPlugins: { 'ai-sdlc@local': true, 'slack@slack': true },
  });
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    operator: 'operator:test',
  });
  const o = await open(service);
  await o.client.connect();
  return { fx, client: o.client, ws: o.ws };
}

describe('loadout over the service (AISDLC-1742)', () => {
  it('reads and writes the configuration of the CLI, with no definition in any response', async () => {
    const { fx, client, ws } = await start();
    const frames: string[] = [];
    ws.on('message', (d) => frames.push(String(d)));
    const read = async () => {
      const r = await client.call('hierarchy.loadout', {});
      if (!r.ok) throw new Error(r.reason);
      return r;
    };
    const row = async (name: string) => (await read()).rows.find((r) => r.name === name)!;

    expect((await read()).rows.map((r) => [r.kind, r.name, r.origin])).toEqual([
      ['plugin', 'ai-sdlc@local', 'user'],
      ['plugin', 'slack@slack', 'user'],
      ['server', 'browser', 'user'],
      ['server', 'tracker', 'user'],
      ['server', 'plugin:ai-sdlc:ai-sdlc', 'plugin'],
      ['server', 'plugin:slack:slack', 'plugin'],
      ['connectors', 'Account connectors', 'user'],
    ]);
    expect((await row('ai-sdlc@local')).locked).toContain('safety checks');
    expect((await row('plugin:ai-sdlc:ai-sdlc')).locked).toContain('safety checks');

    const set = (role: 'executor' | 'planner', kind: 'plugin' | 'server', name: string) =>
      client.call('hierarchy.setLoadout', { role, kind, name, on: false });
    expect(await set('executor', 'plugin', 'slack@slack')).toEqual({ ok: true });
    expect((await row('slack@slack')).roles.executor.on).toBe(false);
    expect((await row('slack@slack')).roles.planner.on).toBe(true);
    expect((await row('plugin:slack:slack')).roles.executor).toEqual({
      on: false,
      blocked: 'Its plugin is off for this role.',
    });
    expect(await set('planner', 'server', 'browser')).toEqual({ ok: true });
    expect((await row('browser')).roles.planner.on).toBe(false);
    expect((await row('Account connectors')).roles.planner.on).toBe(false);
    const board = path.join(fx.root, '.ai-sdlc', 'dispatch');
    expect(JSON.parse(readFileSync(path.join(board, 'config.json'), 'utf8')).sessions).toEqual({
      executor: { plugins: { 'slack@slack': false } },
      planner: { mcpServers: ['plugin:slack:slack', 'tracker'] },
    });
    expect(readFileSync(path.join(board, 'loadout-changes.jsonl'), 'utf8')).toContain(
      '"by":"operator:test"',
    );

    // Refused: connectors with a server list, and the safety plugin, its server and unknown names.
    expect(
      await client.call('hierarchy.setLoadout', {
        role: 'planner',
        kind: 'connectors',
        on: true,
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('connectors cannot load') });
    for (const [kind, name] of [
      ['plugin', 'ai-sdlc@local'],
      ['server', 'plugin:ai-sdlc:ai-sdlc'],
    ] as const) {
      expect(await set('executor', kind, name)).toMatchObject({
        ok: false,
        reason: expect.stringContaining('cannot be switched off'),
      });
    }
    expect(await set('executor', 'server', 'nope')).toMatchObject({ ok: false });
    expect(
      await client.call('hierarchy.setLoadout', { role: 'executor', kind: 'server', on: true }),
    ).toMatchObject({ ok: false });

    // A file that does not parse is refused by name, without its text.
    writeFileSync(path.join(fx.home, '.claude.json'), '{"sk-fixture-secret');
    expect(await client.call('hierarchy.loadout', {})).toMatchObject({ ok: false });

    expect(frames.length).toBeGreaterThan(5);
    for (const secret of SECRETS) expect(frames.join('\n')).not.toContain(secret);
  });
});
