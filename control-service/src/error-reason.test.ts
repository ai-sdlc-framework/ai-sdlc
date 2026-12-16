import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_REASONS, type ControlClient } from '@ai-sdlc/control-contract';
import { registerKnowledgeBackend, type KnowledgeStore } from '@ai-sdlc/pipeline-cli/knowledge';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs } from './__test-helpers/fixture.js';
import { startControlService, type ControlService } from './server.js';

// A registered store with no `graph` or `related` of its own.
const BACKEND = 'no-graph-reads';
registerKnowledgeBackend(
  BACKEND,
  () => ({ kind: BACKEND, list: () => [] }) as unknown as KnowledgeStore,
);

const services: ControlService[] = [];
const closers: (() => void)[] = [];

async function connect(contextYaml: string): Promise<ControlClient> {
  const fx = createFixture();
  mkdirSync(path.join(fx.root, '.ai-sdlc'), { recursive: true });
  writeFileSync(path.join(fx.root, '.ai-sdlc', 'context.yaml'), contextYaml);
  const service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
  });
  services.push(service);
  const o = await open(service);
  closers.push(() => o.ws.close());
  await o.client.connect();
  return o.client;
}

let noGraph: ControlClient;
let files: ControlClient;
let unregistered: ControlClient;

beforeAll(async () => {
  noGraph = await connect(`knowledge:\n  backend: ${BACKEND}\n`);
  files = await connect('retrieval:\n  indexPath: missing.sqlite\n');
  unregistered = await connect('knowledge:\n  backend: never-registered\n');
});
afterAll(async () => {
  closers.forEach((close) => close());
  await Promise.all(services.map((s) => s.close()));
  removeTmpDirs();
});

const failureOf = (client: ControlClient, name: 'knowledge.graph' | 'knowledge.related') =>
  client.call(name, { id: 'n1' }).then(
    () => null,
    (e: unknown) => e as { code?: string; reason?: string },
  );

describe('the reason of a failed call (AISDLC-1641)', () => {
  it.each(['knowledge.graph', 'knowledge.related'] as const)(
    '%s names a store that does not serve the read',
    async (name) => {
      expect(await failureOf(noGraph, name)).toMatchObject({
        code: 'failed',
        reason: ERROR_REASONS.storeReadUnsupported,
      });
    },
  );

  // A files store whose index is missing, and a backend that never loaded (the tree fails there too).
  it.each(['knowledge.graph', 'knowledge.related'] as const)(
    '%s names no reason for another failure',
    async (name) => {
      for (const client of [files, unregistered]) {
        const err = await failureOf(client, name);
        expect(err?.code).toBe('failed');
        expect(err?.reason).toBeUndefined();
      }
    },
  );
});
