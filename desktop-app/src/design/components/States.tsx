import type { HTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './States.module.css';

/** Nothing to show: the message and nothing else. */
export function EmptyState({ className, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cx(styles.state, styles.empty, className)} {...rest} />;
}

/** Work in progress; announced politely. */
export function LoadingState({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p role="status" className={cx(styles.state, className)} {...rest}>
      <span className={styles.spinner} aria-hidden="true" />
      {children}
    </p>
  );
}

/** A failure; announced at once. */
export function ErrorState({ className, children, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p role="alert" className={cx(styles.state, styles.error, className)} {...rest}>
      <span className={styles.mark} aria-hidden="true" />
      {children}
    </p>
  );
}

/** A side remark, such as a cut list. */
export function Notice({ className, children, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p role="note" className={cx(styles.state, styles.notice, className)} {...rest}>
      {children}
    </p>
  );
}
