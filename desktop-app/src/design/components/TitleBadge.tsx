import { cx } from './cx.js';
import styles from './TitleBadge.module.css';

const TYPES = [
  'feat',
  'fix',
  'chore',
  'docs',
  'refactor',
  'test',
  'perf',
  'ci',
  'build',
  'revert',
] as const;

/** One badge for a commit type (filled) or a scope (outlined); the two never look alike. */
export function TitleBadge(
  props:
    | { kind: 'type'; type: string; breaking?: boolean; className?: string }
    | { kind: 'scope'; scope: string; shown: string; index: number; className?: string },
) {
  if (props.kind === 'type') {
    const known = (TYPES as readonly string[]).includes(props.type) ? props.type : 'neutral';
    return (
      <span
        data-badge="type"
        data-type={known}
        className={cx(styles.badge, styles.filled, styles[known], props.className)}
      >
        {props.type}
        {props.breaking ? '!' : ''}
      </span>
    );
  }
  return (
    <span
      data-badge="scope"
      data-scope-color={props.index}
      title={props.scope}
      className={cx(styles.badge, styles.outlined, styles[`scope${props.index}`], props.className)}
    >
      {props.shown}
    </span>
  );
}
