import { useId } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import { RowId } from '../design/index.js';
import styles from './PlanProgress.module.css';

type PlanList = CallResponse<'rfcs.list'>;
export type Stages = NonNullable<PlanList['stages']>;
export type StageKey = keyof Stages;
type PlanItem = PlanList['items'][number];
type Next = NonNullable<PlanItem['next']>;

/** The counted stages in the order of the bar and the legend. */
const STAGES: readonly [StageKey, string][] = [
  ['implemented', 'Implemented'],
  ['close', 'Built, not closed'],
  ['building', 'Building'],
  ['decide', 'Needs a decision'],
  ['no-tasks', 'No tasks yet'],
];

/** The colour class of a next step that needs a person; the text says the same without colour. */
export const nextTone = (next: Next): string | undefined =>
  next.kind === 'failed-task'
    ? styles.failed
    : next.kind === 'answer-question'
      ? styles.waiting
      : undefined;

/** Landed tasks of one plan. Nothing at all for a plan without tasks. */
export function TaskBar({
  landed,
  total,
  stage,
  large,
}: {
  landed: number;
  total: number;
  stage?: PlanItem['stage'];
  large?: boolean;
}) {
  if (total <= 0) return null;
  return (
    <svg
      className={large ? styles.largeBar : styles.bar}
      role="img"
      aria-label={`${landed} of ${total} tasks landed`}
    >
      <rect className={styles.track} width="100%" height="100%" />
      <rect
        className={stage === 'building' ? styles.building : styles.implemented}
        width={`${(landed / total) * 100}%`}
        height="100%"
      />
    </svg>
  );
}

/** How far all plans are: the figure, the bar by stage, the filtering legend and the next step. */
export function PlanOverview({
  stages,
  filter,
  onFilter,
  next,
  onOpen,
}: {
  stages: Stages;
  filter: StageKey | null;
  onFilter: (stage: StageKey | null) => void;
  /** The plan the service names; its step is absent when the plan is past the list limit. */
  next: { id: string; step?: Next } | null;
  onOpen: (id: string) => void;
}) {
  // `useId` has colons, which a `url(#...)` reference cannot hold.
  const hatch = `hatch${useId().replace(/:/g, '')}`;
  const total = STAGES.reduce((sum, [key]) => sum + stages[key], 0);
  if (total === 0) return null;
  const paint = (key: StageKey) =>
    key === 'close' ? { fill: `url(#${hatch})` } : { className: styles[key] };
  let start = 0;
  return (
    <section className={styles.overview} aria-label="Progress of all plans">
      <p className={styles.figure}>
        <span>
          {stages.implemented} of {total} {total === 1 ? 'plan' : 'plans'} implemented
        </span>
        <span className={styles.percent}>{Math.round((stages.implemented / total) * 100)}%</span>
      </p>
      <svg
        className={styles.stageBar}
        role="img"
        aria-label={STAGES.map(([key, word]) => `${stages[key]} ${word}`).join(', ')}
      >
        <defs>
          {/* A pattern takes its tile size from attributes only; CSS leaves it 0 by 0. */}
          <pattern id={hatch} width="8" height="8" patternUnits="userSpaceOnUse">
            <rect className={styles.hatchGround} width="100%" height="100%" />
            <path className={styles.hatchLine} d="M-2 2 L2 -2 M0 6 L6 0 M4 8 L8 4" />
          </pattern>
        </defs>
        {STAGES.filter(([key]) => stages[key] > 0).map(([key]) => {
          const x = start;
          start += (stages[key] / total) * 100;
          return (
            <rect
              key={key}
              data-stage={key}
              x={`${x}%`}
              width={`${(stages[key] / total) * 100}%`}
              height="100%"
              {...paint(key)}
            />
          );
        })}
      </svg>
      <div className={styles.legend} role="group" aria-label="Filter plans by stage">
        {STAGES.map(([key, word]) => (
          <button
            key={key}
            type="button"
            className={styles.entry}
            aria-pressed={filter === key}
            onClick={() => onFilter(filter === key ? null : key)}
          >
            <svg className={styles.dot} aria-hidden="true">
              <rect width="100%" height="100%" {...paint(key)} />
            </svg>
            {stages[key]} {word}
          </button>
        ))}
      </div>
      {next && (
        <button type="button" className={styles.next} onClick={() => onOpen(next.id)}>
          <strong>Next step</strong>
          <RowId>{next.id}</RowId>
          {next.step && <span className={styles.nextText}>{next.step.text}</span>}
        </button>
      )}
    </section>
  );
}
