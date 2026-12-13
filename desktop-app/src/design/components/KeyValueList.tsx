import type { ReactNode } from 'react';
import { cx } from './cx.js';
import styles from './KeyValueList.module.css';

export interface KeyValue {
  key: string;
  label: ReactNode;
  value: ReactNode;
}

/** Labels and values, one pair per line, for settings and details. */
export function KeyValueList(props: {
  items: KeyValue[];
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <dl className={cx(styles.list, props.className)} aria-label={props['aria-label']}>
      {props.items.map((item) => (
        <div key={item.key} className={styles.pair}>
          <dt className={styles.label}>{item.label}</dt>
          <dd className={styles.value}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
