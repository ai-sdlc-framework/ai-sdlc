import {
  useEffect,
  useRef,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type TableHTMLAttributes,
} from 'react';
import { cx } from './cx.js';
import styles from './List.module.css';

/** A dense list of rows. */
export function List({ className, ...rest }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={cx(styles.list, className)} {...rest} />;
}

/**
 * One compact row; `detail` opens beneath it. A selected row says so to assistive technology
 * (`aria-current`) and draws an edge. When the detail opens, focus moves into it; Escape inside it
 * closes it (by activating the row's expanded toggle) and returns focus to that toggle. With
 * `keepFocus`, focus stays where it is when the detail opens, and Escape anywhere in the row closes
 * it.
 */
export function ListRow({
  className,
  detail,
  selected,
  keepFocus,
  children,
  ...rest
}: HTMLAttributes<HTMLLIElement> & {
  detail?: ReactNode;
  selected?: boolean;
  keepFocus?: boolean;
}) {
  const head = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const hasDetail = Boolean(detail);
  useEffect(() => {
    if (hasDetail && !keepFocus) body.current?.focus();
  }, [hasDetail, keepFocus]);
  const closeOnEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    const toggle = head.current?.querySelector<HTMLElement>('[aria-expanded="true"]');
    if (!toggle) return;
    e.stopPropagation();
    toggle.click();
    toggle.focus();
  };
  return (
    <li
      className={cx(styles.row, selected && styles.selected, className)}
      aria-current={selected ? 'true' : undefined}
      onKeyDown={keepFocus ? closeOnEscape : undefined}
      {...rest}
    >
      <div className={styles.head} ref={head}>
        {children}
      </div>
      {hasDetail && (
        <div
          ref={body}
          tabIndex={-1}
          role="group"
          aria-label="Detail"
          data-pane="detail"
          className={styles.detail}
          onKeyDown={keepFocus ? undefined : closeOnEscape}
        >
          {detail}
        </div>
      )}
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
