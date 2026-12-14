import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx.js';
import { Tooltip } from './Overlays.js';
import styles from './MenuItem.module.css';

export interface MenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The current entry: marked for assistive technology and drawn as selected. */
  selected?: boolean;
  /** `page` marks a navigation entry (aria-current); `pressed` a toggle (aria-pressed). */
  semantics?: 'page' | 'pressed';
  /** The key of the entry, in Muted Ink after its label. */
  hint?: ReactNode;
  /** The full text, shown on hover and focus when the label is cut with an ellipsis. */
  tooltip?: string;
}

/** One entry of a sidebar or menu, with a selected state. */
export function MenuItem({
  selected = false,
  semantics = 'page',
  hint,
  tooltip,
  className,
  type = 'button',
  children,
  ...rest
}: MenuItemProps) {
  const aria =
    semantics === 'page'
      ? { 'aria-current': selected ? ('page' as const) : undefined }
      : { 'aria-pressed': selected };
  const button = (
    <button
      type={type}
      data-selected={selected}
      className={cx(styles.item, selected && styles.selected, className)}
      {...aria}
      {...rest}
    >
      <span className={styles.label}>{children}</span>
      {hint !== undefined && <span className={styles.hint}>{hint}</span>}
    </button>
  );
  return tooltip ? <Tooltip content={tooltip}>{button}</Tooltip> : button;
}
