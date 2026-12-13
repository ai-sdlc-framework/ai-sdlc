import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './MenuItem.module.css';

export interface MenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The current entry: marked for assistive technology and drawn as selected. */
  selected?: boolean;
  /** `page` marks a navigation entry (aria-current); `pressed` a toggle (aria-pressed). */
  semantics?: 'page' | 'pressed';
}

/** One entry of a sidebar or menu, with a selected state. */
export function MenuItem({
  selected = false,
  semantics = 'page',
  className,
  type = 'button',
  ...rest
}: MenuItemProps) {
  const aria =
    semantics === 'page'
      ? { 'aria-current': selected ? ('page' as const) : undefined }
      : { 'aria-pressed': selected };
  return (
    <button
      type={type}
      data-selected={selected}
      className={cx(styles.item, selected && styles.selected, className)}
      {...aria}
      {...rest}
    />
  );
}
