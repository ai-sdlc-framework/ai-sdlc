/**
 * The decision map (AISDLC-1746): one box for each decision of the `decisions.graph` read and one
 * line for each link. The lines are drawn; the boxes are buttons, so each can be reached and
 * chosen with the keyboard and carries everything the drawing shows in its name. With no link to
 * draw there is no drawing, only a sentence that says so (AISDLC-1803).
 */
import { useEffect, useId, useMemo, useRef } from 'react';
import { ErrorState, LoadingState } from '../design/index.js';
import { INFERRED } from './DecisionStructure.js';
import { layoutMap, linkPath, type DecisionGraph, type GraphNode } from './decision-map-layout.js';
import type { Loaded } from './use-view.js';
import styles from './DecisionMap.module.css';

export const NO_LINKS_YET = 'No links are recorded between these decisions yet.';

interface MapProps {
  selected: string | null;
  onOpen: (id: string) => void;
  /** What the tried options say of a decision, in words. */
  marks: (id: string) => string[];
}

function Missing({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className={styles.note}>Links left out because their decision does not exist: {count}</p>
  );
}

/** `graph` is what is to be drawn, as {@link shownGraph} gives it. */
export function DecisionMap({ graph, ...props }: MapProps & { graph: Loaded<DecisionGraph> }) {
  if (graph.kind === 'loading') return <LoadingState>Loading the map.</LoadingState>;
  if (graph.kind === 'failed')
    return <ErrorState role="status">Could not load the map: {graph.message}</ErrorState>;
  if (graph.value.links.length === 0)
    return (
      <>
        <p className={styles.note}>{NO_LINKS_YET}</p>
        <Missing count={graph.value.missingLinks} />
      </>
    );
  return <Drawing graph={graph.value} {...props} />;
}

function Box({
  node,
  linked,
  dim,
  selected,
  marks,
  onOpen,
}: {
  node: GraphNode;
  /** The selected decision this one has a line to or from. */
  linked: string | null;
  dim: boolean;
  selected: boolean;
  marks: string[];
  onOpen: (id: string) => void;
}) {
  const tags = [
    ...(node.needsPerson && node.open ? ['needs you'] : []),
    ...(node.open ? [] : ['decided']),
    ...marks,
  ];
  const name = [`${node.id} ${node.summary}`, ...tags, ...(linked ? [`linked to ${linked}`] : [])];
  return (
    <button
      type="button"
      data-nav
      data-box={node.id}
      data-open={node.open}
      data-person={node.open && node.needsPerson ? 'true' : undefined}
      data-moot={marks.includes('would fall away') ? 'true' : undefined}
      data-changes={marks.includes('would change') ? 'true' : undefined}
      data-dim={dim ? 'true' : undefined}
      className={styles.box}
      aria-current={selected ? 'true' : undefined}
      aria-label={name.join(', ')}
      title={node.summary}
      onClick={() => onOpen(node.id)}
    >
      <span className={styles.top}>
        <span className={styles.id}>{node.id}</span>
        {tags.map((t) => (
          <span key={t} className={styles.tag} data-tag={t.split(' ')[0]}>
            {t}
          </span>
        ))}
      </span>
      <span className={styles.summary}>{node.summary}</span>
    </button>
  );
}

function Drawing({ graph, selected, onOpen, marks }: MapProps & { graph: DecisionGraph }) {
  const map = useMemo(() => layoutMap(graph), [graph]);
  const marker = useId().replaceAll(':', '');
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selected) return;
    const el = scroll.current?.querySelector(`[data-box="${selected}"]`);
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  const shown = selected !== null && map.boxes.has(selected) ? selected : null;
  const touches = (l: { from: string; to: string }) => l.from === shown || l.to === shown;
  const near = new Set(graph.links.filter(touches).flatMap((l) => [l.from, l.to]));
  // The lines of the selected box are drawn last, over the others.
  const links = [...graph.links].sort((a, b) => Number(touches(a)) - Number(touches(b)));

  const head = (kind: string) => (
    <marker
      id={`${marker}-${kind}`}
      viewBox="0 0 10 10"
      refX="9"
      refY="5"
      markerWidth="6"
      markerHeight="6"
      orient="auto"
    >
      <path className={styles[`head-${kind}`]} d="M0,1 L9,5 L0,9 z" />
    </marker>
  );

  return (
    <div className={styles.group} role="group" aria-label="Decision map">
      <p className={styles.legend}>
        <span>
          <i className={styles.key} aria-hidden="true" data-key="quoted" />
          stated in a draft
        </span>
        <span>
          <i className={styles.key} aria-hidden="true" data-key="inferred" />
          {INFERRED}
        </span>
        <span>
          <i className={styles.key} aria-hidden="true" data-key="relates" />
          related only
        </span>
        <span>
          <span className={styles.tag} data-tag="needs">
            needs you
          </span>{' '}
          only you can answer
        </span>
      </p>
      <Missing count={graph.missingLinks} />
      <div ref={scroll} className={styles.scroll} data-pane="map">
        <svg width={map.width} height={map.height}>
          <defs>
            {head('quoted')}
            {head('inferred')}
            {head('on')}
          </defs>
          <g aria-hidden="true">
            {links.map((l) => {
              const on = shown !== null && touches(l);
              const inferred = l.basis === 'inferred';
              return (
                <path
                  key={`${l.from} ${l.to} ${l.type}`}
                  className={styles.link}
                  data-link={`${l.from} ${l.to}`}
                  data-type={l.type}
                  data-basis={l.basis}
                  data-on={on ? 'true' : undefined}
                  data-off={shown !== null && !on ? 'true' : undefined}
                  d={linkPath(map.boxes.get(l.from)!, map.boxes.get(l.to)!)}
                  markerEnd={`url(#${marker}-${inferred ? 'inferred' : on ? 'on' : 'quoted'})`}
                />
              );
            })}
          </g>
          {graph.nodes.map((n) => (
            <foreignObject key={n.id} {...box(map.boxes.get(n.id)!)}>
              <Box
                node={n}
                selected={n.id === shown}
                linked={n.id !== shown && near.has(n.id) ? shown : null}
                dim={shown !== null && n.id !== shown && !near.has(n.id)}
                marks={marks(n.id)}
                onOpen={onOpen}
              />
            </foreignObject>
          ))}
        </svg>
      </div>
    </div>
  );
}

const box = (b: { x: number; y: number; w: number; h: number }) => ({
  x: b.x,
  y: b.y,
  width: b.w,
  height: b.h,
});
