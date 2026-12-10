/**
 * Reads the `knowledge.*` keys of `.ai-sdlc/context.yaml` (RFC-0053 Configuration), with the
 * git-ignored `.ai-sdlc/context.local.yaml` merged over it (AISDLC-1497).
 * Missing files or missing keys fall back to the stated defaults.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as yaml from '../util/yaml.js';

export const DEFAULT_TRACKED_ROOT = '.ai-sdlc/knowledge';
export const DEFAULT_PROTECTED_ROOT = '.ai-sdlc/knowledge-protected';
export const CONTEXT_CONFIG_PATH = '.ai-sdlc/context.yaml';
/**
 * One machine's git-ignored override of `context.yaml` (AISDLC-1497). Same schema; merged over
 * the committed file by `mergeContextDocuments`. Adopter tools (the enterprise knowledge
 * client) read the same file with the same rule.
 */
export const CONTEXT_LOCAL_CONFIG_PATH = '.ai-sdlc/context.local.yaml';
/** The only store backend open source ships (RFC-0053 OQ-1/OQ-2, amendment DEC-0427). */
export const DEFAULT_KNOWLEDGE_BACKEND = 'files';

export interface KnowledgeConfig {
  /** Store backend name (DEC-0427). `files` unless a package registers another through `backendModule`. */
  backend: string;
  /** Bare npm package specifier that registers non-files backends; resolved from the project root. */
  backendModule: string | null;
  /**
   * The raw `knowledge.<backend>` block (for `backend: remote`, `knowledge.remote`), carried
   * through unvalidated for the backend's factory to validate; `null` when absent or for
   * `files`, which takes no options (AISDLC-1432).
   */
  backendOptions: unknown;
  trackedRoot: string;
  protectedRoot: string;
  /** Optional raw data-room root (RFC-0053 OQ-7), indexed read-only at scope protected. Unset by default. */
  dataRoomRoot: string | null;
  /** Source-path prefixes that mark client / data-room material. */
  dataRoomRoots: string[];
  /** Client identifiers whose presence in an entry marks it as likely protected. */
  clientIdentifiers: string[];
  /** Promotion proof allowlist (RFC-0053 OQ-3): command id -> argv. Empty = no command proofs. */
  allowlistedCommands: Record<string, string[]>;
  /** `CONTEXT_LOCAL_CONFIG_PATH` when that override file exists and was merged, else null. */
  override?: string | null;
}

/** An unreadable or malformed context config; names every file that fed the merged result. */
export class KnowledgeConfigError extends Error {
  override name = 'KnowledgeConfigError';
}

const isMapping = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Deep merge of mappings, `local` winning per key. Arrays and scalars in `local` replace the
 * committed value whole (never concatenated). The contract adopter tools must match.
 */
export function mergeContextDocuments(base: unknown, local: unknown): unknown {
  if (!isMapping(base) || !isMapping(local)) return local;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(local)) {
    out[key] = Object.hasOwn(base, key) ? mergeContextDocuments(base[key], value) : value;
  }
  return out;
}

function readContextFile(projectRoot: string, rel: string): { found: boolean; doc: unknown } {
  const file = join(projectRoot, rel);
  if (!existsSync(file)) return { found: false, doc: null };
  try {
    return {
      found: true,
      doc: yaml.load(readFileSync(file, 'utf-8'), { schema: yaml.JSON_SCHEMA }),
    };
  } catch (err) {
    throw new KnowledgeConfigError(
      `invalid ${rel}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * `.ai-sdlc/context.yaml` with `.ai-sdlc/context.local.yaml` merged over it, plus the override
 * path when that file exists. A missing local file changes nothing. Throws
 * `KnowledgeConfigError` when either file fails to parse or the merged document is malformed;
 * the message names the override file when one is in effect.
 */
export function loadContextDocument(projectRoot: string): {
  doc: unknown;
  override: string | null;
} {
  const base = readContextFile(projectRoot, CONTEXT_CONFIG_PATH);
  const local = readContextFile(projectRoot, CONTEXT_LOCAL_CONFIG_PATH);
  const override = local.found ? CONTEXT_LOCAL_CONFIG_PATH : null;
  // An empty local file parses to null: an override that sets nothing changes nothing.
  const doc =
    local.found && local.doc != null ? mergeContextDocuments(base.doc, local.doc) : base.doc;
  const problem = validateContextDocument(doc);
  if (problem !== null) {
    const source = override
      ? `${CONTEXT_CONFIG_PATH} merged with override ${override}`
      : CONTEXT_CONFIG_PATH;
    throw new KnowledgeConfigError(`invalid ${source}: ${problem}`);
  }
  return { doc, override };
}

/** The first structural problem of a (merged) context document, or null. */
function validateContextDocument(doc: unknown): string | null {
  if (doc === null || doc === undefined) return null;
  if (!isMapping(doc)) return 'the document must be a mapping';
  const knowledge = doc.knowledge;
  if (knowledge === null || knowledge === undefined) return null;
  if (!isMapping(knowledge)) return '`knowledge` must be a mapping';
  for (const key of ['backend', 'backendModule'] as const) {
    if (
      knowledge[key] !== undefined &&
      knowledge[key] !== null &&
      typeof knowledge[key] !== 'string'
    ) {
      return `\`knowledge.${key}\` must be a string`;
    }
  }
  return null;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [];
}

export function loadKnowledgeConfig(projectRoot: string): KnowledgeConfig {
  const config: KnowledgeConfig = {
    backend: DEFAULT_KNOWLEDGE_BACKEND,
    backendModule: null,
    backendOptions: null,
    trackedRoot: DEFAULT_TRACKED_ROOT,
    protectedRoot: DEFAULT_PROTECTED_ROOT,
    dataRoomRoot: null,
    dataRoomRoots: [],
    clientIdentifiers: [],
    allowlistedCommands: {},
    override: null,
  };
  const { doc, override } = loadContextDocument(projectRoot);
  config.override = override;
  const knowledge = (doc as { knowledge?: Record<string, unknown> } | null)?.knowledge;
  if (!knowledge || typeof knowledge !== 'object') return config;
  if (typeof knowledge.backend === 'string' && knowledge.backend !== '') {
    config.backend = knowledge.backend;
  }
  if (typeof knowledge.backendModule === 'string' && knowledge.backendModule !== '') {
    config.backendModule = knowledge.backendModule;
  }
  if (config.backend !== DEFAULT_KNOWLEDGE_BACKEND && Object.hasOwn(knowledge, config.backend)) {
    config.backendOptions = knowledge[config.backend] ?? null;
  }
  if (typeof knowledge.trackedRoot === 'string' && knowledge.trackedRoot !== '') {
    config.trackedRoot = knowledge.trackedRoot;
  }
  if (typeof knowledge.protectedRoot === 'string' && knowledge.protectedRoot !== '') {
    config.protectedRoot = knowledge.protectedRoot;
  }
  if (typeof knowledge.dataRoomRoot === 'string' && knowledge.dataRoomRoot !== '') {
    config.dataRoomRoot = knowledge.dataRoomRoot;
  }
  const classification = knowledge.classification as Record<string, unknown> | undefined;
  config.dataRoomRoots = stringList(classification?.dataRoomRoots);
  config.clientIdentifiers = stringList(classification?.clientIdentifiers);
  const cmds = (knowledge.promotion as Record<string, unknown> | undefined)?.commands;
  if (cmds && typeof cmds === 'object' && !Array.isArray(cmds)) {
    for (const [id, argv] of Object.entries(cmds)) {
      const list = stringList(argv);
      if (list.length > 0) config.allowlistedCommands[id] = list;
    }
  }
  return config;
}

export const DEFAULT_RETRIEVAL_ADAPTER = 'sqlite';
export const DEFAULT_RETRIEVAL_INDEX_PATH = '.ai-sdlc/context-index.db';
export const DEFAULT_RETRIEVAL_EMBEDDER = 'local-hashed';

export interface RetrievalConfig {
  adapter: string;
  indexPath: string;
  /** Embedder name (AISDLC-1539.8); `local-hashed` unless set. */
  embedder: string;
}

/** Reads `retrieval.adapter` and `retrieval.indexPath` (RFC-0053 Configuration), override merged. */
export function loadRetrievalConfig(projectRoot: string): RetrievalConfig {
  const config: RetrievalConfig = {
    adapter: DEFAULT_RETRIEVAL_ADAPTER,
    indexPath: DEFAULT_RETRIEVAL_INDEX_PATH,
    embedder: DEFAULT_RETRIEVAL_EMBEDDER,
  };
  const { doc } = loadContextDocument(projectRoot);
  const retrieval = (doc as { retrieval?: Record<string, unknown> } | null)?.retrieval;
  if (!retrieval || typeof retrieval !== 'object') return config;
  if (typeof retrieval.adapter === 'string' && retrieval.adapter !== '') {
    config.adapter = retrieval.adapter;
  }
  if (typeof retrieval.indexPath === 'string' && retrieval.indexPath !== '') {
    config.indexPath = retrieval.indexPath;
  }
  if (typeof retrieval.embedder === 'string' && retrieval.embedder !== '') {
    config.embedder = retrieval.embedder;
  }
  return config;
}
