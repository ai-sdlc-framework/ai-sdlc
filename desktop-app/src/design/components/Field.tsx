import type { InputHTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './Field.module.css';

/** A text input. Give it an `aria-label` or a label element. */
export function TextField({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(styles.field, className)} {...rest} />;
}

/** Controls on one line, such as a search box and its button. */
export function Toolbar({ className, ...rest }: React.HTMLAttributes<HTMLElement>) {
  return <form className={cx(styles.toolbar, className)} {...rest} />;
}
