import { useEffect } from 'react';
import { TitleBadge, type Status } from '../design/index.js';
import { cx } from '../design/components/cx.js';
import styles from './Board.module.css';
import { displaySubject, parseTitle, scopeIndex, shortScope } from './task-title.js';

/** The dot of a row: the group's state, `queued` being neutral. */
export type RowDot = Status | 'queued';

/** The width, in characters, of the id column: the longest id on the board. */
export function idColumnWidth(ids: readonly string[]): number {
  return ids.reduce((n, id) => Math.max(n, id.length), 0);
}

/**
 * Renders nothing; publishes the id column's width as `--id-col` on the document root, where every row's id cell
 * reads it. Setting it through the CSSOM keeps views free of inline `style` attributes.
 */
export function IdColumn({ ids }: { ids: readonly string[] }): null {
  const chars = idColumnWidth(ids);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--id-col', `${chars}ch`);
    return () => {
      root.style.removeProperty('--id-col');
    };
  }, [chars]);
  return null;
}

/** The accessible name and tooltip of a row: the title as written, after the id. */
export function rowName(id: string, title: string | undefined): string {
  return title ? `${id}: ${title}` : id;
}

/**
 * The contents of one task row, shared by the Board groups and the Backlog list: dot, id,
 * subject, then (held reason, type badge, scope badge, PR, age) on the right (AISDLC-1617).
 * Every column but the subject has a fixed width, so the subject starts at the same x in every row.
 */
export function TaskRowBody(props: {
  id: string;
  title?: string;
  /** Shown in place of the parsed subject, for a row that is not a task title. */
  subject?: string;
  dot: RowDot;
  dotLabel: string;
  /** Muted text left of the badges, cut first when the row is narrow. */
  note?: string;
  pr?: string;
  prFailed?: boolean;
  age?: string | null;
}) {
  const parsed = props.title ? parseTitle(props.title) : undefined;
  const subject = props.subject ?? (parsed ? displaySubject(parsed.subject) : '');
  return (
    <>
      <span
        className={styles.dot}
        data-status={props.dot}
        title={props.dotLabel}
        aria-hidden="true"
      />
      <strong className={styles.rowId}>{props.id}</strong>
      <span className={styles.subject} title={props.title}>
        {subject}
      </span>
      {props.note && <span className={styles.note}>{props.note}</span>}
      {parsed?.type && (
        <TitleBadge
          kind="type"
          type={parsed.type}
          breaking={parsed.breaking}
          className={styles.typeBadge}
        />
      )}
      {parsed?.scope && (
        <TitleBadge
          kind="scope"
          scope={parsed.scope}
          shown={shortScope(parsed.scope)}
          index={scopeIndex(parsed.scope)}
          className={styles.scopeBadge}
        />
      )}
      <span className={cx(styles.pr, props.prFailed && styles.prFailed)} data-testid="pr-state">
        {props.pr ?? ''}
      </span>
      <span className={styles.age}>{props.age ?? ''}</span>
    </>
  );
}
