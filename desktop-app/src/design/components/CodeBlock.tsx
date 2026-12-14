import type { HTMLAttributes } from 'react';
import { cx } from './cx.js';
import styles from './CodeBlock.module.css';

export interface CodeBlockProps extends HTMLAttributes<HTMLElement> {
  /** `pre` for code, logs and diffs; `div` when the children are block elements. */
  as?: 'pre' | 'div';
  /** Colors added and removed lines of a unified diff. The text is never changed. */
  diff?: boolean;
  children?: React.ReactNode;
}

/** A block that scrolls is a labeled region with a tab stop, so the keyboard can scroll it. */
const SCROLL = { role: 'region', tabIndex: 0 } as const;

/** Monospace text for RFC text, diffs and logs. Children are text; no markup is built from them. */
export function CodeBlock({ as: Tag = 'pre', diff, className, children, ...rest }: CodeBlockProps) {
  if (diff && typeof children === 'string') {
    const lines = children.split('\n');
    return (
      <Tag
        {...SCROLL}
        aria-label={rest['aria-label'] ?? 'Code'}
        className={cx(styles.block, className)}
        {...rest}
      >
        {lines.map((line, i) => (
          <span key={i} data-kind={kindOf(line)} className={cx(styles.line, styles[kindOf(line)])}>
            {i < lines.length - 1 ? `${line}\n` : line}
          </span>
        ))}
      </Tag>
    );
  }
  return (
    <Tag
      {...SCROLL}
      aria-label={rest['aria-label'] ?? 'Code'}
      className={cx(styles.block, className)}
      {...rest}
    >
      {children}
    </Tag>
  );
}

function kindOf(line: string): 'add' | 'del' | 'hunk' | 'ctx' {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'add';
  if (line.startsWith('-') && !line.startsWith('---')) return 'del';
  if (line.startsWith('@@')) return 'hunk';
  return 'ctx';
}
