import type { HTMLAttributes, ReactNode, TableHTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './List.module.css';

/** A dense list of rows. */
export function List({ className, ...rest }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={cx(styles.list, className)} {...rest} />;
}

/** One compact row; `detail` opens beneath it. */
export function ListRow({
  className,
  detail,
  selected,
  children,
  ...rest
}: HTMLAttributes<HTMLLIElement> & { detail?: ReactNode; selected?: boolean }) {
  return (
    <li className={cx(styles.row, selected && styles.selected, className)} {...rest}>
      <div className={styles.head}>{children}</div>
      {detail}
    </li>
  );
}

/** The identifier of a row: monospace, never wraps. */
export function RowId({ children }: { children: ReactNode }) {
  return <strong className={styles.id}>{children}</strong>;
}

/** Secondary text of a row. */
export function RowMeta({ children }: { children: ReactNode }) {
  return <span className={styles.meta}>{children}</span>;
}

/** A table of dense rows. */
export function Table({ className, ...rest }: TableHTMLAttributes<HTMLTableElement>) {
  return <table className={cx(styles.table, className)} {...rest} />;
}
