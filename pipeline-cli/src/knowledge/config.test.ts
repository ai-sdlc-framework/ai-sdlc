/**
 * `.ai-sdlc/context.local.yaml` merged over `.ai-sdlc/context.yaml` (AISDLC-1497).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONTEXT_CONFIG_PATH,
  CONTEXT_LOCAL_CONFIG_PATH,
  DEFAULT_KNOWLEDGE_BACKEND,
  KnowledgeConfigError,
  loadContextDocument,
  loadKnowledgeConfig,
  loadRetrievalConfig,
  mergeContextDocuments,
} from './config.js';
import { checkKnowledgeBackend } from './scope-check.js';
import { knowledgeSyncStatus } from './sync.js';
import { buildContextCli } from '../cli/context.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'context-local-'));
  mkdirSync(join(dir, '.ai-sdlc'), { recursive: true });
});
afterEach(() => removeFixtureDir(dir));

const committed = (body: string): void => writeFileSync(join(dir, CONTEXT_CONFIG_PATH), body);
const local = (body: string): void => writeFileSync(join(dir, CONTEXT_LOCAL_CONFIG_PATH), body);

describe('mergeContextDocuments', () => {
  it('deep-merges mappings, local winning per key, and replaces arrays and scalars whole', () => {
    expect(
      mergeContextDocuments(
        { a: { b: 1, c: [1, 2], d: { e: 'x' } }, keep: true },
        { a: { b: 2, c: [3], d: 'scalar' }, added: 1 },
      ),
    ).toEqual({ a: { b: 2, c: [3], d: 'scalar' }, keep: true, added: 1 });
  });

  it('lets a local mapping replace a committed scalar', () => {
    expect(mergeContextDocuments({ a: 1 }, { a: { b: 1 } })).toEqual({ a: { b: 1 } });
  });
});

describe('loadKnowledgeConfig with context.local.yaml (AISDLC-1497)', () => {
  it('overrides a nested key and keeps its committed siblings', () => {
    committed(
      'knowledge:\n  trackedRoot: kb\n  remote:\n    endpoint: https://a\n    credentialsRef: env:A\n',
    );
    local('knowledge:\n  backend: remote\n  remote:\n    endpoint: https://b\n');
    const config = loadKnowledgeConfig(dir);
    expect(config.backend).toBe('remote');
    expect(config.trackedRoot).toBe('kb');
    expect(config.backendOptions).toEqual({ endpoint: 'https://b', credentialsRef: 'env:A' });
    expect(config.override).toBe(CONTEXT_LOCAL_CONFIG_PATH);
  });

  it('replaces an array whole instead of concatenating', () => {
    committed('knowledge:\n  classification:\n    clientIdentifiers: [Acme, Globex]\n');
    local('knowledge:\n  classification:\n    clientIdentifiers: [Initech]\n');
    expect(loadKnowledgeConfig(dir).clientIdentifiers).toEqual(['Initech']);
  });

  it('reads a local file alone when no committed file exists', () => {
    local('knowledge:\n  backend: remote\n  protectedRoot: secret\n');
    const config = loadKnowledgeConfig(dir);
    expect(config.backend).toBe('remote');
    expect(config.protectedRoot).toBe('secret');
    expect(config.override).toBe(CONTEXT_LOCAL_CONFIG_PATH);
  });

  it('changes nothing without a local file', () => {
    committed('knowledge:\n  trackedRoot: kb\n');
    const config = loadKnowledgeConfig(dir);
    expect(config.backend).toBe(DEFAULT_KNOWLEDGE_BACKEND);
    expect(config.trackedRoot).toBe('kb');
    expect(config.override).toBeNull();
  });

  it('treats an empty local file as no change but reports it in effect', () => {
    committed('knowledge:\n  trackedRoot: kb\n');
    local('');
    const config = loadKnowledgeConfig(dir);
    expect(config.trackedRoot).toBe('kb');
    expect(config.override).toBe(CONTEXT_LOCAL_CONFIG_PATH);
  });

  it('merges the retrieval block too', () => {
    committed('retrieval:\n  adapter: sqlite\n  indexPath: a.db\n');
    local('retrieval:\n  indexPath: b.db\n');
    expect(loadRetrievalConfig(dir)).toEqual({
      adapter: 'sqlite',
      indexPath: 'b.db',
      embedder: 'local-hashed',
    });
  });
});

describe('an invalid merged config is refused (AISDLC-1497)', () => {
  it('refuses an invalid committed config with KnowledgeConfigError', () => {
    committed('knowledge:\n  backend: 5\n');
    expect(() => loadKnowledgeConfig(dir)).toThrow(KnowledgeConfigError);
    expect(() => loadKnowledgeConfig(dir)).toThrow(
      `invalid ${CONTEXT_CONFIG_PATH}: \`knowledge.backend\` must be a string`,
    );
  });

  it('refuses the same way when the override makes it invalid, naming the override', () => {
    committed('knowledge:\n  backend: files\n');
    local('knowledge:\n  backend: [remote]\n');
    expect(() => loadKnowledgeConfig(dir)).toThrow(KnowledgeConfigError);
    expect(() => loadKnowledgeConfig(dir)).toThrow(
      `invalid ${CONTEXT_CONFIG_PATH} merged with override ${CONTEXT_LOCAL_CONFIG_PATH}: \`knowledge.backend\` must be a string`,
    );
  });

  it('refuses a non-mapping knowledge block or document', () => {
    local('knowledge: remote\n');
    expect(() => loadContextDocument(dir)).toThrow('`knowledge` must be a mapping');
    local('- a\n');
    expect(() => loadContextDocument(dir)).toThrow('the document must be a mapping');
  });

  it('refuses a local file that does not parse, naming it', () => {
    local('knowledge: [unclosed\n');
    expect(() => loadKnowledgeConfig(dir)).toThrow(`invalid ${CONTEXT_LOCAL_CONFIG_PATH}:`);
  });

  it('fails closed on an override-selected backend that is not registered (DEC-0427)', async () => {
    committed('knowledge:\n  backend: files\n');
    local('knowledge:\n  backend: remote\n');
    await expect(async () =>
      buildContextCli(['list', '--project-dir', dir]).exitProcess(false).fail(false).parseAsync(),
    ).rejects.toThrow(
      `knowledge backend 'remote' is not registered (knowledge.backendModule: unset); refusing to fall back to files (configured via ${CONTEXT_LOCAL_CONFIG_PATH})`,
    );
  });
});

describe('reports name the override (AISDLC-1497)', () => {
  it('check-backend and status carry the override path when it is in effect', async () => {
    local('knowledge:\n  trackedRoot: kb\n');
    expect(checkKnowledgeBackend(dir).override).toBe(CONTEXT_LOCAL_CONFIG_PATH);
    expect(await knowledgeSyncStatus(dir)).toEqual({
      ok: true,
      supported: false,
      override: CONTEXT_LOCAL_CONFIG_PATH,
    });
  });

  it('omit it when no override exists', async () => {
    expect(checkKnowledgeBackend(dir).override).toBeNull();
    expect(await knowledgeSyncStatus(dir)).toEqual({ ok: true, supported: false });
  });
});
