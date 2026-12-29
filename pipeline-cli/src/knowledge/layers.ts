/**
 * Read adapters for the layers of the homes table (RFC-0070 section 3). A record is read from its
 * home at call time and is never written to the store.
 *
 * @module knowledge/layers
 */
import { resolveCatalogRoot } from '../decisions/catalog-root.js';
import type { Decision } from '../decisions/decision-record.js';
import { projectAll } from '../decisions/projection.js';
import { hashValue, type KnowledgeEntry } from './entry.js';
import { HOMES, layerOf, STORE_LAYER, type Home } from './homes.js';

export interface LayerRecord {
  layer: string;
  /** The record in entry shape; `body` is empty, so lists and the index hold only the value. */
  entry: KnowledgeEntry;
  /** False for a record `get` returns but search, tree and graph do not list. */
  listed: boolean;
  /** Short text for a search hit. */
  excerpt: string;
  citation: string;
  /** The full text `get` returns. */
  text: string;
  /** The record that replaced this one, when there is one. */
  supersededBy: string | null;
}

type LayerAdapter = (projectRoot: string, home: Home) => LayerRecord[];

const EXCERPT_MAX = 240;
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

function decisionValue(d: Decision): string {
  const summary = oneLine(d.spec.summary);
  const { lifecycle, answeredOptionId, supersededBy } = d.status;
  if (lifecycle === 'superseded') return `${summary} (superseded by ${String(supersededBy)})`;
  if (lifecycle !== 'answered') return `${summary} [${lifecycle}]`;
  const chosen = d.spec.options.find((o) => o.id === answeredOptionId);
  return `${summary} Chosen: ${oneLine(chosen?.description ?? String(answeredOptionId))}`;
}

const decisionRecords: LayerAdapter = (projectRoot, home) => {
  const { decisions } = projectAll({ workDir: resolveCatalogRoot(projectRoot) });
  const replaces = new Map<string, string[]>();
  for (const d of decisions.values()) {
    const by = d.status.supersededBy;
    if (d.status.lifecycle === 'superseded' && by) {
      replaces.set(by, [...(replaces.get(by) ?? []), d.metadata.id]);
    }
  }
  return [...decisions.values()]
    .sort((a, b) => a.metadata.id.localeCompare(b.metadata.id))
    .map((d) => {
      const id = d.metadata.id;
      const { lifecycle } = d.status;
      const superseded = lifecycle === 'superseded';
      const supersededBy = superseded ? (d.status.supersededBy ?? null) : null;
      const by = supersededBy ? decisions.get(supersededBy)?.status.lifecycle : undefined;
      const value = decisionValue(d);
      const citation = `${home.home}#${id}`;
      return {
        layer: home.kind,
        // Search and graph list what was decided; open and withdrawn records answer `get` only.
        listed: lifecycle === 'answered' || by === 'answered' || by === 'superseded',
        excerpt: value.length > EXCERPT_MAX ? `${value.slice(0, EXCERPT_MAX - 1)}…` : value,
        citation,
        text: d.spec.body ? `${value}\n\n${d.spec.body}` : value,
        supersededBy,
        entry: {
          id,
          trunk: 'decisions',
          type: 'decision',
          value,
          confidence: 0.8,
          authority: 'inferred',
          scope: 'internal',
          source: citation,
          observed: d.metadata.updated.slice(0, 10),
          decay: 'durable',
          relations: (replaces.get(id) ?? [])
            .sort()
            .map((target) => ({ type: 'supersedes', target })),
          contentHash: hashValue(value),
          proof: id,
          superseded: superseded ? true : undefined,
          body: '',
        },
      };
    });
};

const ADAPTERS: Record<string, LayerAdapter> = { decisions: decisionRecords };

/** Every record of every layer that has an adapter, by id. */
export function layerRecords(projectRoot: string): Map<string, LayerRecord> {
  const out = new Map<string, LayerRecord>();
  for (const home of HOMES) {
    const adapter = home.adapter ? ADAPTERS[home.adapter] : undefined;
    for (const r of adapter?.(projectRoot, home) ?? []) out.set(r.entry.id, r);
  }
  return out;
}

/** The record with this id, or null; an id of the store's own namespace reads no layer. */
export function layerRecord(projectRoot: string, id: string): LayerRecord | null {
  if (layerOf(id) === STORE_LAYER) return null;
  return layerRecords(projectRoot).get(id) ?? null;
}

export function listedEntries(records: ReadonlyMap<string, LayerRecord>): KnowledgeEntry[] {
  return [...records.values()].filter((r) => r.listed).map((r) => r.entry);
}

/** The edges the layers hold now, replacing whatever an index built earlier holds for them. */
export function liveLayerEdges(records: ReadonlyMap<string, LayerRecord>) {
  return {
    owns: (src: string): boolean => layerOf(src) !== STORE_LAYER,
    edges: listedEntries(records).flatMap((e) =>
      e.relations.map((r) => ({ src: e.id, type: r.type, dst: r.target })),
    ),
  };
}
