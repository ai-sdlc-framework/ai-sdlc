import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  CENTER_R,
  DEFAULT_BOX,
  edgePath,
  layout,
  moveFocus,
  radiusOf,
  shortLabel,
  type Arrow,
  type Box,
} from './knowledge-layout.js';
import styles from './KnowledgeView.module.css';

export type Graph = CallResponse<'knowledge.graph'>;

/** The words of the four relations, outgoing then incoming. */
export const RELATION_WORDS: Record<string, [string, string]> = {
  supports: ['Supports', 'Supported by'],
  depends_on: ['Depends on', 'Needed by'],
  supersedes: ['Supersedes', 'Superseded by'],
  contradicts: ['Contradicts', 'Contradicted by'],
};

/** The class that colors a node by its trunk. */
export const trunkClass = (trunk: string): string =>
  (styles as Record<string, string>)[trunk] ?? styles.other!;

const ARROWED = ['depends_on', 'supersedes'];
const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/** The graph around one entry as inline SVG at its real pixel size. */
export function KnowledgeGraph(props: {
  graph: Graph;
  center: string;
  focus: string;
  onFocus: (id: string) => void;
  onOpen: (id: string) => void;
  onEscape: () => void;
}) {
  const { graph, center, focus } = props;
  const canvas = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box>(DEFAULT_BOX);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setBox({ w: el.clientWidth, h: el.clientHeight });
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const byId = useMemo(() => new Map(graph.summaries.map((s) => [s.id, s])), [graph]);
  const nodes = useMemo(
    () =>
      graph.summaries.map((s) => ({
        id: s.id,
        distance: s.id === center ? 0 : Math.max(1, s.distance),
        label: shortLabel(s.title),
      })),
    [graph, center],
  );
  const pos = useMemo(() => layout(nodes, graph.edges, center, box), [nodes, graph, center, box]);
  const ids = nodes.map((n) => n.id);
  const edges = graph.edges.filter((e) => pos.has(e.src) && pos.has(e.dst));

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (ARROWS.has(e.key)) {
      e.preventDefault();
      const next = moveFocus(e.key as Arrow, focus, pos, graph.edges);
      if (next) props.onFocus(next);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      props.onOpen(focus);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      props.onEscape();
    }
  };

  const marker = (t: string) => (
    <marker
      key={t}
      id={`km-${t}`}
      viewBox="0 0 10 10"
      refX="8"
      refY="5"
      markerWidth="7"
      markerHeight="7"
      orient="auto-start-reverse"
    >
      <path className={styles.arrow} d="M0,1 L9,5 L0,9 z" />
    </marker>
  );

  return (
    <div className={styles.canvas} ref={canvas}>
      <svg
        className={styles.graph}
        width={box.w}
        height={box.h}
        viewBox={`${-box.w / 2} ${-box.h / 2} ${box.w} ${box.h}`}
        tabIndex={0}
        role="group"
        aria-label={`Graph around ${center}. Arrow keys move between linked entries; Enter opens the focused entry; Escape returns to the tree.`}
        data-testid="graph"
        onKeyDown={onKeyDown}
      >
        <defs>{ARROWED.map(marker)}</defs>
        <g>
          {edges.map((e, i) => {
            const dim = byId.get(e.src)?.superseded || byId.get(e.dst)?.superseded;
            const words = RELATION_WORDS[e.type]?.[0].toLowerCase() ?? e.type;
            return (
              <path
                key={i}
                data-edge={e.type}
                className={[styles.edge, styles[e.type as 'depends_on'], dim ? styles.dim : '']
                  .filter(Boolean)
                  .join(' ')}
                d={edgePath(e, pos, ids, center)}
                markerEnd={ARROWED.includes(e.type) ? `url(#km-${e.type})` : undefined}
              >
                <title>{`${e.src} ${words} ${e.dst}`}</title>
              </path>
            );
          })}
        </g>
        <g>
          {graph.summaries.map((s) => {
            const p = pos.get(s.id);
            if (!p) return null;
            const r = radiusOf(s.id, center);
            const isCenter = s.id === center;
            const [labelY, idY] = p.up ? [-(r + 27), -(r + 12)] : [r + 22, r + 37];
            const cls = [
              styles.gnode,
              trunkClass(s.trunk),
              s.authority === 'inferred' ? styles.inferredNode : '',
              s.superseded ? styles.faded : '',
              isCenter ? styles.center : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <g
                key={s.id}
                className={cls}
                data-id={s.id}
                data-authority={s.authority}
                data-superseded={s.superseded ? 'true' : undefined}
                transform={`translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`}
                role="button"
                aria-label={`${s.id}: ${s.title}`}
                onClick={() => props.onOpen(s.id)}
              >
                <title>{`${s.id} · ${s.title} · ${s.trunk} / ${s.type} · ${s.authority} · confidence ${s.confidence.toFixed(2)}`}</title>
                {s.id === focus && <circle className={styles.focusMark} r={r + 10} />}
                <circle className={styles.track} r={r + 5} />
                <circle
                  className={styles.conf}
                  r={r + 5}
                  pathLength={100}
                  strokeDasharray={`${Math.round(s.confidence * 100)} 100`}
                  transform="rotate(-90)"
                />
                <circle className={styles.body} r={isCenter ? CENTER_R : r} />
                <text className={styles.label} y={labelY}>
                  {shortLabel(s.title)}
                </text>
                <text className={styles.gid} y={idY}>
                  {s.id}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
