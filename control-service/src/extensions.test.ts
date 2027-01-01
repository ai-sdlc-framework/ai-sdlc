import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { startControlService, type ControlService } from './server.js';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';

/** A value with no known credential shape: only leaving the value out protects it. */
const PLANTED = 'plantedvalue0042';
/** A known shape, planted in text that is shown. */
const SHAPED = `ghp_${'a1B2'.repeat(9)}`;

const put = (file: string, content: unknown): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
};

let service: ControlService | undefined;
afterEach(async () => {
  await service?.close();
  service = undefined;
  vi.unstubAllEnvs();
});
afterAll(() => removeTmpDirs());

describe('extensions over the service (AISDLC-1910)', () => {
  it('lists and shows, and no response holds a planted credential (AC5)', async () => {
    const fx = createFixture();
    vi.stubEnv('HOME', fx.home);
    vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
    const claude = path.join(fx.home, '.claude');
    put(path.join(fx.home, '.claude.json'), {
      mcpServers: {
        tracker: {
          type: 'http',
          url: `https://u:${PLANTED}@tracker.example/${PLANTED}`,
          headers: { Authorization: PLANTED },
        },
        browser: { command: 'browser-mcp', args: ['--key', PLANTED], env: { TOKEN: PLANTED } },
      },
    });
    put(path.join(claude, 'settings.json'), {
      env: { SERVICE_TOKEN: PLANTED },
      hooks: {
        Stop: [
          {
            hooks: [
              {
                type: 'command',
                command: `curl -H "Authorization: ${PLANTED}" https://hooks.example/${PLANTED}`,
              },
            ],
          },
        ],
      },
    });
    put(path.join(claude, 'agents', 'leaky.md'), `---\nname: leaky\n---\nUse ${SHAPED} here.`);
    service = await startControlService({
      projectRoot: fx.root,
      port: 0,
      tokenFile: fx.tokenFile,
      home: fx.home,
      operator: 'operator:test',
    });
    const { client, ws } = await open(service);
    await client.connect();
    const frames: string[] = [];
    ws.on('message', (d) => frames.push(String(d)));

    const list = await client.call('extensions.list', {});
    if (!list.ok) throw new Error(list.reason);
    expect(list.items.map((i) => i.kind)).toEqual(expect.arrayContaining(['agent', 'hook', 'mcp']));
    for (const item of list.items) {
      const shown = await client.call('extensions.show', { kind: item.kind, id: item.id });
      expect(shown.ok).toBe(true);
    }
    expect(await client.call('extensions.list', { kind: 'mcp', limit: 1 })).toMatchObject({
      total: 2,
      nextOffset: 1,
    });
    expect((await client.call('extensions.show', { kind: 'rule', id: 'nope' })).ok).toBe(false);

    const all = frames.join('\n');
    expect(all).toContain('browser-mcp');
    expect(all).not.toContain(PLANTED);
    expect(all).not.toContain(SHAPED);
    ws.close();
  });
});
