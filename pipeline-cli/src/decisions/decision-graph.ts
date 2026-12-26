/**
 * The decision map (AISDLC-1746): from the catalog and the `structure` blocks of the evidence
 * ledgers (AISDLC-1744), the open decisions, the closed ones they rest on, the links between them
 * and the best order to answer the open ones. Nothing here writes anything.
 *
 * @module decisions/decision-graph
 */

import type { Decision } from './decision-record.js';
import { isClassCScope } from './escalation-precheck.js';
import { isClosedLifecycle } from './projection.js';
import type { StructureView } from './structure-view.js';

/** The longest summary a node carries. */
export const MAX_GRAPH_SUMMARY = 1000;

type LinkType = StructureView['links'][number]['type'];
type Basis = 'quoted' | 'inferred';

export interface GraphEffect {
  kind: 'moot' | 'changes' | 'opens';
  target?: string;
  basis: Basis;
}

export interface GraphNode {
  id: string;
  summary: string;
  open: boolean;
  /** A class (c) decision: only the operator can answer it. */
  needsPerson: boolean;
  /** Whether the ledger records a `structure` block. */
  hasBlock: boolean;
  /** The most other open decisions one single option makes fall away. */
  settles: number;
  /** The open decisions reached over `settles` and `shapes` links. */
  affects: number;
  /** The option effects of an open decision; empty for a closed one. */
  options: { id: string; effects: GraphEffect[] }[];
}

/**
 * A link reads from the decision that bears on the other to the one it bears on: for `rests-on`,
 * from the settled decision to the one that applies it (the ledger records it the other way).
 */
export interface GraphLink {
  from: string;
  to: string;
  type: LinkType;
  basis: Basis;
}

export interface DecisionGraph {
  nodes: GraphNode[];
  links: GraphLink[];
  /** The ids of the open decisions in the best order to answer them. */
  order: string[];
  /** Open decisions whose ledger has no `structure` block. */
  withoutBlock: number;
  /** Links left out because their decision is not in the catalog. */
  missingLinks: number;
}

export interface GraphLedger {
  structure?: StructureView;
  /** The draft the research covered; it names the class of the decision. */
  draft?: string;
}

const needsPerson = (d: Decision, draft: string | undefined): boolean =>
  d.status.escalationTier === 'operator' ||
  isClassCScope(d.metadata.scope) ||
  /\bClass:\s*c\b/.test(draft ?? '');

/** The most distinct other open decisions one option of `id` makes fall away. */
function settledByOneOption(id: string, node: GraphNode, open: Set<string>): number {
  return node.options.reduce((most, o) => {
    const gone = new Set(
      o.effects.flatMap((e) =>
        e.kind === 'moot' && e.target && e.target !== id && open.has(e.target) ? [e.target] : [],
      ),
    );
    return Math.max(most, gone.size);
  }, 0);
}

function reached(start: string, next: Map<string, string[]>): number {
  const seen = new Set<string>([start]);
  const queue = [start];
  for (let id = queue.pop(); id !== undefined; id = queue.pop())
    for (const to of next.get(id) ?? [])
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
  return seen.size - 1;
}

/**
 * The graph of `decisions`, which are given in the order they are listed today: a decision with no
 * block keeps that order, after those with one.
 */
export function buildDecisionGraph(
  decisions: Decision[],
  ledgerOf: (id: string) => GraphLedger,
): DecisionGraph {
  const byId = new Map(decisions.map((d) => [d.metadata.id, d]));
  const openDecisions = decisions.filter((d) => !isClosedLifecycle(d.status.lifecycle));
  const open = new Set(openDecisions.map((d) => d.metadata.id));
  const ledgers = new Map([...open].map((id) => [id, ledgerOf(id)]));

  let missingLinks = 0;
  const found = new Map<string, GraphLink>();
  const restedOn = new Set<string>();
  for (const [id, { structure }] of ledgers)
    for (const l of structure?.links ?? []) {
      if (l.to === id) continue;
      if (!byId.has(l.to)) {
        missingLinks += 1;
        continue;
      }
      const rests = l.type === 'rests-on';
      if (rests && !open.has(l.to)) restedOn.add(l.to);
      const link = { from: rests ? l.to : id, to: rests ? id : l.to, type: l.type, basis: l.basis };
      const key = `${link.from} ${link.to} ${link.type}`;
      // The same link twice is one; a quoted statement of it wins.
      if (found.get(key)?.basis !== 'quoted') found.set(key, link);
    }

  const shown = decisions.filter((d) => open.has(d.metadata.id) || restedOn.has(d.metadata.id));
  const nodes = shown.map((d): GraphNode => {
    const id = d.metadata.id;
    const ledger = ledgers.get(id) ?? {};
    return {
      id,
      summary: d.spec.summary.slice(0, MAX_GRAPH_SUMMARY),
      open: open.has(id),
      needsPerson: needsPerson(d, ledger.draft),
      hasBlock: ledger.structure !== undefined,
      settles: 0,
      affects: 0,
      options: (ledger.structure?.options ?? []).map((o) => ({
        id: o.id,
        effects: (o.effects ?? []).map((e) => ({
          kind: e.kind,
          ...(e.target ? { target: e.target } : {}),
          basis: e.basis,
        })),
      })),
    };
  });

  const drawn = new Set(nodes.map((n) => n.id));
  const links = [...found.values()].filter((l) => drawn.has(l.from) && drawn.has(l.to));
  const next = new Map<string, string[]>();
  for (const l of links)
    if ((l.type === 'settles' || l.type === 'shapes') && open.has(l.from) && open.has(l.to))
      next.set(l.from, [...(next.get(l.from) ?? []), l.to]);
  for (const n of nodes) {
    if (!n.open) continue;
    n.settles = settledByOneOption(n.id, n, open);
    n.affects = reached(n.id, next);
  }

  const openNodes = nodes.filter((n) => n.open);
  const ranked = openNodes
    .filter((n) => n.hasBlock)
    .sort(
      (a, b) =>
        b.settles - a.settles ||
        b.affects - a.affects ||
        Number(b.needsPerson) - Number(a.needsPerson) ||
        a.id.localeCompare(b.id, 'en', { numeric: true }),
    );
  const unranked = openNodes.filter((n) => !n.hasBlock);
  return {
    nodes,
    links,
    order: [...ranked, ...unranked].map((n) => n.id),
    withoutBlock: unranked.length,
    missingLinks,
  };
}
