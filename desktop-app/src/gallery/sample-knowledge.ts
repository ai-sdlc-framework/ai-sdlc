import { ENTRIES, RELATIONS, type Entry } from './sample-knowledge-data.js';

/** The project id that has an empty knowledge store in the gallery. */
export const EMPTY_STORE_PROJECT = 'empty-knowledge';

const TRUNKS = ['systems', 'products', 'customers', 'decisions', 'people', 'process'];
const TYPES = ['fact', 'decision', 'constraint', 'procedure', 'person', 'system'];

const kind = (p: string) =>
  /^DEC-\d+$/.test(p)
    ? 'decision'
    : /^RFC-\d+$/.test(p)
      ? 'rfc'
      : /^[A-Z]+-\d+$/.test(p)
        ? 'task'
        : 'other';

const supersededBy = (id: string) =>
  RELATIONS.find((r) => r[1] === 'supersedes' && r[2] === id)?.[0] ?? null;

const summary = (e: Entry, distance = 0) => ({
  id: e.id,
  title: e.value,
  trunk: e.trunk,
  type: e.type,
  authority: e.authority,
  confidence: e.confidence,
  superseded: e.superseded,
  supersededBy: supersededBy(e.id),
  distance,
});

const byId = (id: string) => ENTRIES.find((e) => e.id === id);
const neighbours = (id: string) =>
  RELATIONS.filter((r) => r[0] === id || r[2] === id).map((r) => (r[0] === id ? r[2] : r[0]));

const page = <T>(all: T[], p: Record<string, unknown>) => {
  const offset = Number(p.offset ?? 0);
  const limit = Number(p.limit ?? 50);
  const items = all.slice(offset, offset + limit);
  const end = offset + items.length;
  return { items, total: all.length, offset, limit, nextOffset: end < all.length ? end : null };
};

/** The three knowledge reads, answering from the mockup-shaped store. */
export function knowledgeSample(
  call: 'knowledge.tree' | 'knowledge.get' | 'knowledge.graph',
  p: Record<string, unknown>,
  project: string,
): unknown {
  const store = project === EMPTY_STORE_PROJECT ? [] : ENTRIES;
  if (call === 'knowledge.tree') {
    const needle = String(p.text ?? '').toLowerCase();
    const hits = store.filter(
      (e) => !needle || e.id.includes(needle) || e.value.toLowerCase().includes(needle),
    );
    const shown = hits.filter(
      (e) =>
        (!p.trunk || e.trunk === p.trunk) &&
        (!p.type || e.type === p.type) &&
        (p.trunk || p.type || needle),
    );
    return {
      ...page(
        shown.map((e) => summary(e)),
        p,
      ),
      all: hits.length,
      trunks: TRUNKS.map((trunk) => ({
        trunk,
        count: hits.filter((e) => e.trunk === trunk).length,
        types: TYPES.map((type) => ({
          type,
          count: hits.filter((e) => e.trunk === trunk && e.type === type).length,
        })).filter((t) => t.count > 0),
      })),
    };
  }
  const id = String(p.id);
  const e = store.find((x) => x.id === id);
  if (call === 'knowledge.get') {
    if (!e) return { entry: null };
    const rows = [
      ...RELATIONS.filter((r) => r[0] === id).map((r) => ({
        relation: r[1],
        direction: 'out',
        other: r[2],
      })),
      ...RELATIONS.filter((r) => r[2] === id).map((r) => ({
        relation: r[1],
        direction: 'in',
        other: r[0],
      })),
    ].flatMap((r) => {
      const o = byId(r.other);
      return o ? [{ ...summary(o), relation: r.relation, direction: r.direction }] : [];
    });
    return {
      entry: {
        ...summary(e),
        value: e.value,
        scope: 'internal',
        source: e.source,
        observed: e.observed,
        decay: e.decay,
        reverify: e.reverify,
        proof: e.proof ? { id: e.proof, kind: kind(e.proof) } : null,
        relations: rows,
        relationsTotal: rows.length,
      },
    };
  }
  // knowledge.graph: breadth first from the entry, nearest first, ties by id.
  const asked = Number(p.depth ?? 1);
  const depth = Math.min(3, Math.max(1, asked));
  const cap = Math.min(200, Number(p.maxNodes ?? 200));
  const dist = new Map([[id, 0]]);
  let frontier = [id];
  for (let d = 1; d <= depth + 1; d++) {
    const next: string[] = [];
    for (const n of frontier) {
      for (const m of neighbours(n).sort()) {
        if (!dist.has(m)) {
          dist.set(m, d);
          next.push(m);
        }
      }
    }
    frontier = next;
  }
  const within = [...dist].filter(([, d]) => d <= depth).map(([n]) => n);
  const order = [
    id,
    ...within
      .filter((n) => n !== id)
      .sort((a, b) => dist.get(a)! - dist.get(b)! || (a < b ? -1 : 1)),
  ];
  const nodes = order.slice(0, cap).sort();
  const kept = new Set(nodes);
  return {
    nodes,
    summaries: nodes.map((n) => summary(byId(n)!, dist.get(n))),
    edges: RELATIONS.filter((r) => kept.has(r[0]) && kept.has(r[2])).map((r) => ({
      src: r[0],
      type: r[1],
      dst: r[2],
    })),
    depth,
    depthLimited: asked > depth,
    nodesLimited: within.length > cap,
    hidden: within.length - nodes.length,
    beyond: depth >= 3 ? 0 : [...dist.values()].filter((d) => d === depth + 1).length,
  };
}
