import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './Field.module.css';

/** A text input. Give it an `aria-label` or a label element. */
export function TextField({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(styles.field, className)} {...rest} />;
}

/** A text input of several lines. Give it an `aria-label` or a label element. */
export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(styles.field, className)} {...rest} />;
}

/** Controls on one line, such as a search box and its button. */
export function Toolbar({ className, ...rest }: React.HTMLAttributes<HTMLElement>) {
  return <form className={cx(styles.toolbar, className)} {...rest} />;
}
