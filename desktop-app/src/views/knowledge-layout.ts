/**
 * The ring layout of the knowledge graph (AISDLC-1629): the selected entry in the middle, one ring
 * per depth. A first-ring entry gets a slice of the circle in proportion to what hangs below it;
 * rings stretch to an ellipse to fill the pane; label boxes that overlap push each other apart.
 * Pure functions, no graph library.
 */

export interface LayoutNode {
  id: string;
  /** Steps from the selected entry. */
  distance: number;
  /** The label drawn under (or over) the node. */
  label: string;
}

export interface LayoutEdge {
  src: string;
  type: string;
  dst: string;
}

export interface Placed {
  x: number;
  y: number;
  /** Angle on the ring. */
  a: number;
  /** The label goes above the node. */
  up: boolean;
}

export interface Box {
  w: number;
  h: number;
}

export const DEFAULT_BOX: Box = { w: 1000, h: 800 };
const RING = [0, 1, 1.85, 2.6];
export const NODE_R = 12;
export const CENTER_R = 20;
export const radiusOf = (id: string, center: string): number => (id === center ? CENTER_R : NODE_R);
const labelWidth = (label: string, isCenter: boolean): number =>
  label.length * (isCenter ? 8 : 6.6) + 12;

/** One short line for a node label. */
export function shortLabel(title: string, max = 28): string {
  return title.length > max ? `${title.slice(0, max - 1)}…` : title;
}

/** The parent of each node: its nearest neighbour one ring closer (smallest id), else the centre. */
export function parentsOf(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  center: string,
): Map<string, string> {
  const dist = new Map(nodes.map((n) => [n.id, n.distance]));
  const parent = new Map<string, string>();
  for (const n of nodes) {
    if (n.id === center) continue;
    const near = edges
      .flatMap((e) => (e.src === n.id ? [e.dst] : e.dst === n.id ? [e.src] : []))
      .filter((o) => dist.get(o) === n.distance - 1)
      .sort();
    parent.set(n.id, near[0] ?? center);
  }
  return parent;
}

function kbox(p: Placed, w: number, r: number) {
  return p.up
    ? { l: p.x - w / 2, r: p.x + w / 2, t: p.y - r - 44, b: p.y + r + 6 }
    : { l: p.x - w / 2, r: p.x + w / 2, t: p.y - r - 6, b: p.y + r + 44 };
}

/** Where each node goes, relative to the centre at (0, 0). The centre is the first node. */
export function layout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  center: string,
  box: Box = DEFAULT_BOX,
): Map<string, Placed> {
  const parent = parentsOf(nodes, edges, center);
  const maxD = Math.min(3, Math.max(1, ...nodes.map((n) => n.distance)));
  const ring = RING[maxD]!;
  const rx = Math.min(240, Math.min(box.w / 2 - 100, 1.5 * (box.h / 2 - 60)) / ring);
  const ry = Math.min(200, Math.min(box.h / 2 - 60, 1.4 * (box.w / 2 - 100)) / ring);
  const pos = new Map<string, Placed>([[center, { x: 0, y: 0, a: 0, up: false }]]);
  for (let d = 1; d <= maxD; d++) {
    const ids = nodes.filter((n) => Math.min(3, n.distance) === d).map((n) => n.id);
    if (ids.length === 0) continue;
    let want: [string, number][];
    if (d === 1) {
      const below = (id: string) => {
        let count = 1;
        for (const m of nodes) {
          for (let x = parent.get(m.id); x; x = parent.get(x)) {
            if (x === id) {
              count++;
              break;
            }
            if (x === center) break;
          }
        }
        return count;
      };
      const ws = ids.map(below);
      const tot = ws.reduce((x, y) => x + y, 0);
      let acc = -Math.PI / 2;
      want = ids.map((n, i) => {
        const mid = acc + (Math.PI * ws[i]!) / tot;
        acc += (2 * Math.PI * ws[i]!) / tot;
        return [n, mid];
      });
    } else {
      const byParent = new Map<string, string[]>();
      for (const n of ids) {
        const p = parent.get(n) ?? center;
        byParent.set(p, [...(byParent.get(p) ?? []), n]);
      }
      want = [];
      for (const [p, kids] of byParent) {
        const pa = pos.get(p)?.a ?? 0;
        const step = 150 / (RING[d]! * Math.min(rx, ry) * 1.15);
        kids.forEach((k, i) => want.push([k, pa + (i - (kids.length - 1) / 2) * step]));
      }
    }
    want.sort((x, y) => x[1] - y[1]);
    const n = want.length;
    const gap = Math.min((2 * Math.PI) / n, 150 / (RING[d]! * Math.min(rx, ry) * 1.2));
    const ang = want.map((w) => w[1]);
    for (let it = 0; it < 300 && n > 1; it++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const diff = ang[j]! + (j === 0 ? 2 * Math.PI : 0) - ang[i]!;
        if (diff < gap - 1e-6) {
          const push = (gap - diff) / 2;
          ang[i]! -= push;
          ang[j]! += push;
          moved = true;
        }
      }
      if (!moved) break;
    }
    want.forEach(([id], i) => {
      const x = RING[d]! * rx * Math.cos(ang[i]!);
      const y = RING[d]! * ry * Math.sin(ang[i]!);
      pos.set(id, { x, y, a: ang[i]!, up: y < -10 });
    });
  }
  const ids = nodes.map((n) => n.id);
  const wOf = new Map(nodes.map((n) => [n.id, labelWidth(n.label, n.id === center)]));
  const lim = { x: box.w / 2 - 8, y: box.h / 2 - 8 };
  for (let it = 0; it < 400; it++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const p = pos.get(ids[i]!)!;
        const q = pos.get(ids[j]!)!;
        if (!p || !q) continue;
        const A = kbox(p, wOf.get(ids[i]!)!, radiusOf(ids[i]!, center));
        const B = kbox(q, wOf.get(ids[j]!)!, radiusOf(ids[j]!, center));
        const ox = Math.min(A.r, B.r) - Math.max(A.l, B.l) + 10;
        const oy = Math.min(A.b, B.b) - Math.max(A.t, B.t) + 6;
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const fp = ids[i] === center ? 0 : ids[j] === center ? 1 : 0.5;
        const fq = 1 - fp;
        if (ox < oy) {
          const s = q.x >= p.x ? 1 : -1;
          p.x -= s * ox * fp;
          q.x += s * ox * fq;
        } else {
          const s = q.y + (q.up ? -19 : 19) >= p.y + (p.up ? -19 : 19) ? 1 : -1;
          p.y -= s * oy * fp;
          q.y += s * oy * fq;
        }
      }
    }
    for (const id of ids) {
      if (id === center) continue;
      const p = pos.get(id)!;
      const w = wOf.get(id)!;
      const r = radiusOf(id, center);
      p.x = Math.max(-lim.x + w / 2, Math.min(lim.x - w / 2, p.x));
      p.y = Math.max(
        -lim.y + (p.up ? r + 44 : r + 6),
        Math.min(lim.y - (p.up ? r + 6 : r + 44), p.y),
      );
    }
    if (!moved) break;
  }
  return pos;
}

/** The SVG path of an edge: a line, bent round a node that lies in the way. */
export function edgePath(
  e: LayoutEdge,
  pos: ReadonlyMap<string, Placed>,
  ids: readonly string[],
  center: string,
): string {
  const p = pos.get(e.src)!;
  const q = pos.get(e.dst)!;
  const L0 = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const nx = -(q.y - p.y) / L0;
  const ny = (q.x - p.x) / L0;
  let ctl: { x: number; y: number } | null = null;
  for (const o of ids) {
    if (o === e.src || o === e.dst) continue;
    const m = pos.get(o)!;
    const tt = ((m.x - p.x) * (q.x - p.x) + (m.y - p.y) * (q.y - p.y)) / (L0 * L0);
    if (tt <= 0.05 || tt >= 0.95) continue;
    const side = (m.x - p.x) * nx + (m.y - p.y) * ny;
    if (Math.abs(side) < radiusOf(o, center) + 16) {
      const want = m.up ? 1 : -1;
      const s2 = Math.abs(ny) > 0.3 ? (ny * want > 0 ? 1 : -1) : side >= 0 ? -1 : 1;
      const off =
        2 * (radiusOf(o, center) + 26 + (s2 * side > 0 ? Math.abs(side) : -Math.abs(side)));
      ctl = { x: (p.x + q.x) / 2 + s2 * nx * off, y: (p.y + q.y) / 2 + s2 * ny * off };
      break;
    }
  }
  const from = ctl ?? q;
  const to = ctl ?? p;
  const ua = Math.hypot(from.x - p.x, from.y - p.y) || 1;
  const ub = Math.hypot(q.x - to.x, q.y - to.y) || 1;
  const tip = e.type === 'depends_on' || e.type === 'supersedes' ? 9 : 5;
  const ra = radiusOf(e.src, center) + 5;
  const rb = radiusOf(e.dst, center) + tip;
  const x1 = p.x + ((from.x - p.x) / ua) * ra;
  const y1 = p.y + ((from.y - p.y) / ua) * ra;
  const x2 = q.x - ((q.x - to.x) / ub) * rb;
  const y2 = q.y - ((q.y - to.y) / ub) * rb;
  const f = (v: number) => v.toFixed(1);
  return ctl
    ? `M${f(x1)},${f(y1)} Q${f(ctl.x)},${f(ctl.y)} ${f(x2)},${f(y2)}`
    : `M${f(x1)},${f(y1)} L${f(x2)},${f(y2)}`;
}

export type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
const DIRS: Record<Arrow, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The linked entry that lies most in the direction of the key; any entry when none is linked that way. */
export function moveFocus(
  key: Arrow,
  focus: string,
  pos: ReadonlyMap<string, Placed>,
  edges: readonly LayoutEdge[],
): string | null {
  const from = pos.get(focus);
  if (!from) return null;
  const dir = DIRS[key];
  const linked = new Set(
    edges.flatMap((e) => (e.src === focus ? [e.dst] : e.dst === focus ? [e.src] : [])),
  );
  const score = (id: string) => {
    const p = pos.get(id)!;
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    const L = Math.hypot(dx, dy) || 1;
    const cos = (dx * dir[0] + dy * dir[1]) / L;
    return cos > 0.3 ? L / cos ** 2 : Infinity;
  };
  const pick = (ids: Iterable<string>) =>
    [...ids]
      .filter((id) => id !== focus && pos.has(id))
      .map((id) => [id, score(id)] as const)
      .filter((x) => x[1] < Infinity)
      .sort((a, b) => a[1] - b[1])[0]?.[0] ?? null;
  return pick(linked) ?? pick(pos.keys());
}
