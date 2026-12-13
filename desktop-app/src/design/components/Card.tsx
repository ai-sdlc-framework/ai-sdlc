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
      {title !== undefined && <h4 className={styles.title}>{title}</h4>}
      {children}
    </section>
  );
}

/** Cards side by side, each at least one column wide. */
export function CardRow({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(styles.row, className)} {...rest} />;
}
