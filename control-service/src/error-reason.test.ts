import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_REASONS, type ControlClient } from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';

let service: ControlService;
let client: ControlClient;
let close: () => void;

beforeAll(async () => {
  const fx = createFixture();
  mkdirSync(path.join(fx.root, '.ai-sdlc'), { recursive: true });
  writeFileSync(path.join(fx.root, '.ai-sdlc', 'context.yaml'), 'knowledge:\n  backend: remote\n');
  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
  });
  const o = await open(service);
  client = o.client;
  close = () => o.ws.close();
  await client.connect();
});
afterAll(async () => {
  close();
  await service.close();
  removeTmpDirs();
});

describe('the reason of a failed call (AISDLC-1641)', () => {
  it.each([
    ['knowledge.graph', { id: 'n1' }],
    ['knowledge.related', { id: 'n1' }],
  ] as const)('%s names a store that does not serve the read', async (name, params) => {
    await expect(client.call(name, params)).rejects.toMatchObject({
      code: 'failed',
      reason: ERROR_REASONS.storeReadUnsupported,
    });
  });

  it('names no reason for another failure', async () => {
    const err = await client.call('rfcs.show', { id: '../../etc' }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as { reason?: string } | null)?.reason).toBeUndefined();
  });
});
