import type { ResourceSpan } from '@ai-sdlc/control-contract';
import { fmt, SPAN_MS, SPAN_NAMES, type Series } from './model.js';
import styles from './ResourcesView.module.css';

const WIDTH = 600;
const HEIGHT = 120;
/** A lone sample is drawn as a short stroke of this width. */
const DOT = 3;

export interface ChartLimit {
  value: number;
  /** For example `limit 12` or `limit 60 GB`. */
  words: string;
}

/** What the chart shows, in words: the picture is never the only carrier. */
export function chartSummary(
  data: Series,
  span: ResourceSpan,
  unit: string,
  limit: ChartLimit | null,
): string {
  const { values, gaps } = data;
  if (values.length === 0) return `No samples in the last ${SPAN_NAMES[span]}.`;
  const show = (n: number) => `${fmt(n)}${unit}`;
  const parts = [
    `Latest ${show(values.at(-1)!)}, lowest ${show(Math.min(...values))}, highest ${show(Math.max(...values))}.`,
    limit ? `Dashed line: ${limit.words}.` : 'No limit.',
    gaps.length === 0
      ? 'No missing samples.'
      : `${gaps.length === 1 ? '1 gap' : `${gaps.length} gaps`} with no samples, shaded.`,
  ];
  return parts.join(' ');
}

/** One value over time: a broken line where samples are missing, a dashed line at the limit. */
export function ResourceChart(props: {
  title: string;
  unit: string;
  span: ResourceSpan;
  to: number;
  data: Series;
  limit: ChartLimit | null;
}) {
  const { title, span, to, data, limit, unit } = props;
  const from = to - SPAN_MS[span];
  const top = Math.max(1, ...data.values, limit?.value ?? 0) * 1.05;
  const x = (t: number) => ((t - from) / SPAN_MS[span]) * WIDTH;
  const y = (v: number) => HEIGHT - (v / top) * HEIGHT;
  const summary = chartSummary(data, span, unit, limit);
  return (
    <figure className={styles.chart}>
      <figcaption>
        <strong>{title}</strong> <span className={styles.muted}>{summary}</span>
      </figcaption>
      <svg
        className={styles.plot}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${title}, last ${SPAN_NAMES[span]}. ${summary}`}
      >
        {data.gaps.map(([a, b]) => (
          <rect
            key={a}
            data-testid="gap"
            className={styles.gap}
            x={x(a)}
            y={0}
            width={x(b) - x(a)}
            height={HEIGHT}
          />
        ))}
        {data.segments.map((segment) => (
          <polyline
            key={segment[0]![0]}
            className={styles.line}
            points={(segment.length > 1
              ? segment.map(([t, v]) => `${x(t)},${y(v)}`)
              : [
                  `${x(segment[0]![0]) - DOT},${y(segment[0]![1])}`,
                  `${x(segment[0]![0])},${y(segment[0]![1])}`,
                ]
            ).join(' ')}
          />
        ))}
        {limit && (
          <line
            data-testid="limit-line"
            className={styles.limit}
            x1={0}
            x2={WIDTH}
            y1={y(limit.value)}
            y2={y(limit.value)}
          />
        )}
      </svg>
      <p className={styles.axis} aria-hidden="true">
        <span>{SPAN_NAMES[span]} ago</span>
        <span>now</span>
      </p>
    </figure>
  );
}
