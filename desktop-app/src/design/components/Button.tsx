import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

/** A native button: Enter and Space work, and it is in the tab order. */
export function Button({
  variant = 'secondary',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      data-variant={variant}
      className={cx(styles.button, styles[variant], className)}
      {...rest}
    />
  );
}

/** Buttons that act as one control, for example a choice between two states. */
export function ButtonGroup(props: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div role="group" aria-label={props.label} className={cx(styles.group, props.className)}>
      {props.children}
    </div>
  );
}
