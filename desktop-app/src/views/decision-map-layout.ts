/**
 * Which boxes and lines the decision map draws and where (AISDLC-1746). Closed decisions stand
 * first, in columns by how many links between them lead to them in a row; open ones follow, in
 * columns by the `settles` and `shapes` links that do.
 */
import type { CallResponse } from '@ai-sdlc/control-contract';

export type DecisionGraph = CallResponse<'decisions.graph'>;
export type GraphNode = DecisionGraph['nodes'][number];
export type GraphLink = DecisionGraph['links'][number];

export interface MapBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * What the map draws: the open decisions and what they rest on, with the other linked settled ones
 * when `everything` is asked for. A decision an automatic alarm opened is never drawn. A service
 * older than contract 1.18.0 sends neither `settled` nor `alarm`.
 */
export function shownGraph(graph: DecisionGraph, everything: boolean): DecisionGraph {
  const extra = everything ? graph.settled : undefined;
  const nodes = [...graph.nodes, ...(extra?.nodes ?? [])].filter((n) => !n.alarm);
  const drawn = new Set(nodes.map((n) => n.id));
  // A link sent again replaces the first: it is the quoted statement of it.
  const links = new Map(
    [...graph.links, ...(extra?.links ?? [])].map((l) => [`${l.from} ${l.to} ${l.type}`, l]),
  );
  return {
    ...graph,
    nodes,
    links: [...links.values()].filter((l) => drawn.has(l.from) && drawn.has(l.to)),
  };
}

/** Sizes in the units of the drawing. */
const OPEN = { w: 176, h: 74 };
const CLOSED = { w: 156, h: 46 };
const GAP = { x: 40, y: 8 };
/** Closed boxes are small and stand closer, so more of them are in view. */
const CLOSED_GAP = 4;
const PAD = 24;

/** Why an open decision stands where it does in the order. */
export function whyLine(n: GraphNode): string {
  if (!n.hasBlock) return 'No links recorded yet, so it comes after the others';
  const parts = [
    n.settles > 0 && `one option settles ${n.settles} other${n.settles > 1 ? 's' : ''}`,
    n.affects > 0 && `affects ${n.affects}`,
    n.needsPerson && 'needs you',
  ].filter((p): p is string => Boolean(p));
  const line = parts.join(', ') || 'stands on its own';
  return line[0]!.toUpperCase() + line.slice(1);
}

/** For each of `ids`, the longest chain of links among them leading to it; a loop is cut where met. */
function depths(ids: string[], links: GraphLink[]): Map<string, number> {
  const before = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const l of links) if (before.has(l.from)) before.get(l.to)?.push(l.from);
  const done = new Map<string, number>();
  const path = new Set<string>();
  const depthOf = (id: string): number => {
    const known = done.get(id);
    if (known !== undefined) return known;
    path.add(id);
    let depth = 0;
    for (const from of before.get(id)!)
      if (!path.has(from)) depth = Math.max(depth, depthOf(from) + 1);
    path.delete(id);
    done.set(id, depth);
    return depth;
  };
  for (const id of ids) depthOf(id);
  return done;
}

/** Puts `ids` in one column, each as near the row it wants as the ones above allow. */
function rows(ids: string[], want: (id: string) => number): Map<string, number> {
  const sorted = ids
    .map((id, i) => ({ id, i, at: want(id) }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const at = new Map<string, number>();
  let free = 0;
  for (const s of sorted) {
    const row = Math.max(free, Number.isFinite(s.at) ? Math.floor(s.at) : free);
    at.set(s.id, row);
    free = row + 1;
  }
  return at;
}

export function layoutMap(graph: DecisionGraph): {
  boxes: Map<string, MapBox>;
  width: number;
  height: number;
} {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const open = graph.order.filter((id) => nodes.get(id)?.open);
  const closed = graph.nodes.filter((n) => !n.open).map((n) => n.id);
  const depth = depths(
    open,
    graph.links.filter((l) => l.type === 'settles' || l.type === 'shapes'),
  );
  const columns: string[][] = [];
  for (const id of open) (columns[depth.get(id)!] ??= []).push(id);
  const closedDepth = depths(closed, graph.links);
  const past: string[][] = [];
  for (const id of closed) (past[closedDepth.get(id)!] ??= []).push(id);
  // A loop can leave a depth unused.
  const pastColumns = past.filter(Boolean);

  const boxes = new Map<string, MapBox>();
  const rowOf = new Map<string, number>();
  let x = PAD + pastColumns.length * (CLOSED.w + GAP.x);
  for (const ids of columns) {
    const placed = rows(ids, (id) => {
      const from = graph.links.filter((l) => l.to === id).flatMap((l) => rowOf.get(l.from) ?? []);
      return from.length ? Math.min(...from) : Number.POSITIVE_INFINITY;
    });
    // Those nothing leads to keep the computed order; the others go beside what leads to them.
    for (const [id, row] of placed) {
      rowOf.set(id, row);
      boxes.set(id, { x, y: PAD / 2 + row * (OPEN.h + GAP.y), ...OPEN });
    }
    x += OPEN.w + GAP.x;
  }

  // A closed decision stands near those its links lead to, so the columns nearest the open ones
  // are placed first.
  const near = (id: string) => {
    const to = graph.links.filter((l) => l.from === id).flatMap((l) => boxes.get(l.to)?.y ?? []);
    return to.length ? to.reduce((a, b) => a + b, 0) / to.length : 0;
  };
  for (let column = pastColumns.length - 1; column >= 0; column--)
    pastColumns[column]!.map((id) => ({ id, at: near(id) }))
      .sort((a, b) => a.at - b.at)
      .forEach(({ id }, i) =>
        boxes.set(id, {
          x: PAD + column * (CLOSED.w + GAP.x),
          y: PAD / 2 + i * (CLOSED.h + CLOSED_GAP),
          ...CLOSED,
        }),
      );

  const all = [...boxes.values()];
  return {
    boxes,
    width: Math.max(0, ...all.map((b) => b.x + b.w)) + PAD,
    height: Math.max(0, ...all.map((b) => b.y + b.h)) + PAD / 2,
  };
}

/** A curve from the right of one box to the left of another; backwards it loops out to the left. */
export function linkPath(a: MapBox, b: MapBox): string {
  const forward = b.x > a.x;
  const sameColumn = a.x === b.x;
  const x1 = forward ? a.x + a.w : a.x;
  const x2 = sameColumn || forward ? b.x : b.x + b.w;
  const y1 = a.y + a.h / 2;
  const y2 = b.y + b.h / 2;
  const k = sameColumn ? -PAD : (x2 - x1) / 2;
  const c2 = sameColumn ? x2 + k : x2 - k;
  return `M${x1},${y1} C${x1 + k},${y1} ${c2},${y2} ${x2},${y2}`;
}
