import type { ReactNode } from 'react';
import { cx } from './cx.js';
import styles from './StatusBadge.module.css';

/** The five states of work; one color each in both themes. */
export const STATUSES = ['waiting', 'running', 'held', 'failed', 'done'] as const;
export type Status = (typeof STATUSES)[number];

/** Maps a service state word to a status, or null when it is none of the five. */
export function statusOf(word: string | null | undefined): Status | null {
  const w = (word ?? '').toLowerCase();
  if (['waiting', 'queued', 'open', 'idle', 'to do'].includes(w)) return 'waiting';
  if (['running', 'inflight', 'in flight', 'in progress', 'active', 'working'].includes(w))
    return 'running';
  if (['held', 'blocked', 'paused'].includes(w)) return 'held';
  if (['failed', 'error', 'dead', 'crashed'].includes(w)) return 'failed';
  if (
    [
      'done',
      'completed',
      'answered',
      'merged',
      'passed',
      'accepted',
      'implemented',
      'signed off',
      'approved',
    ].includes(w)
  )
    return 'done';
  return null;
}

/** A status as a dot and a word: color never carries the state alone. */
export function StatusBadge(props: { status: Status; children?: ReactNode; className?: string }) {
  return (
    <span
      data-status={props.status}
      className={cx(styles.badge, styles[props.status], props.className)}
    >
      <span className={styles.dot} aria-hidden="true" />
      {props.children ?? props.status}
    </span>
  );
}

/**
 * A state word of the service as a badge. A word `statusOf` does not map gets the neutral badge:
 * status color is spent only on the five known states (AISDLC-1603).
 */
export function StateBadge(props: {
  word: string | null | undefined;
  /** The text shown, when it differs from the word, for example with a count. */
  children?: ReactNode;
  className?: string;
}) {
  const status = statusOf(props.word);
  if (status !== null)
    return <StatusBadge status={status}>{props.children ?? props.word}</StatusBadge>;
  return (
    <span data-status="neutral" className={cx(styles.badge, styles.neutral, props.className)}>
      <span className={styles.dot} aria-hidden="true" />
      {props.children ?? (props.word || 'unknown')}
    </span>
  );
}
