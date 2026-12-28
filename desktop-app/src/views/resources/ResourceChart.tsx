import type { ResourceSpan } from '@ai-sdlc/control-contract';
import { fmt, fmtAge, SPAN_MS, SPAN_NAMES, type Series } from './model.js';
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

/**
 * The y range: from zero, or around the values and the limit when a base of zero would press them
 * into the upper half, so that for example a change of the free disk stays readable.
 */
export function yRange(values: readonly number[], limit: number | null): [number, number] {
  const all = limit === null ? values : [...values, limit];
  const high = Math.max(0, ...all);
  const low = all.length > 0 ? Math.min(...all) : 0;
  if (low <= high / 2) return [0, Math.max(1, high) * 1.05];
  const pad = Math.max(0.5, (high - low) * 0.1);
  return [Math.max(0, low - pad), high + pad];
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
  const { from } = data;
  // An axis that starts at the first sample is labelled with its own age.
  const start = to - from < SPAN_MS[span] * 0.98 ? fmtAge(to - from) : SPAN_NAMES[span];
  const [bottom, top] = yRange(data.values, limit?.value ?? null);
  const x = (t: number) => ((t - from) / (to - from)) * WIDTH;
  const y = (v: number) => HEIGHT - ((v - bottom) / (top - bottom)) * HEIGHT;
  const range = `${fmt(bottom)} to ${fmt(top)}${unit}`;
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
        aria-label={`${title}, last ${SPAN_NAMES[span]}. ${summary} Axis from ${start} ago, ${range}.`}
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
        <span>{start} ago</span>
        <span>y: {range}</span>
        <span>now</span>
      </p>
    </figure>
  );
}
