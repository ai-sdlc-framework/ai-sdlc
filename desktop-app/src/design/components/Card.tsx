import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx.js';
import styles from './Card.module.css';

/** A bordered panel. `title` renders a heading above the body. */
export function Card({
  title,
  className,
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLElement>, 'title'> & { title?: ReactNode }) {
  return (
    <section className={cx(styles.card, className)} {...rest}>
      {title !== undefined && <h3 className={styles.title}>{title}</h3>}
      {children}
    </section>
  );
}

/**
 * Cards side by side, each at least one column wide. The row scrolls sideways when it is wider
 * than its pane, so it is a labeled region with a tab stop; `stacked` puts the cards in a column.
 */
export function CardRow({
  className,
  stacked = false,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { 'aria-label': string; stacked?: boolean }) {
  return (
    <div
      role="region"
      tabIndex={0}
      data-stacked={stacked}
      className={cx(styles.row, className)}
      {...rest}
    />
  );
}
