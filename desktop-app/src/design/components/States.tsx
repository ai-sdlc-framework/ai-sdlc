import { useEffect, useState, type HTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './States.module.css';

/** Nothing to show: the message and nothing else. */
export function EmptyState({ className, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cx(styles.state, styles.empty, className)} {...rest} />;
}

/** Work that takes longer than this shows how long it has been going. */
export const SLOW_AFTER_S = 3;

/** Work in progress; announced politely. After a few seconds it shows the elapsed time. */
export function LoadingState({
  className,
  children,
  elapsed = true,
  ...rest
}: HTMLAttributes<HTMLParagraphElement> & {
  /** Off when the text already says how long the work has been going. */
  elapsed?: boolean;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p role="status" className={cx(styles.state, className)} {...rest}>
      <span className={styles.spinner} aria-hidden="true" />
      {children}
      {elapsed && seconds >= SLOW_AFTER_S && <span data-testid="elapsed"> {seconds} s</span>}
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
