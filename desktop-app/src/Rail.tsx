import { Button } from './design/index.js';
import { ariaKeys, bindingById, keyLabel } from './keys/bindings.js';
import type { ProjectRow } from './service.js';
import styles from './nav.module.css';

/** The two letters of a project's tile. */
export const tileLetters = (id: string): string => {
  const words = id.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? id).slice(0, 2);
  return letters.toUpperCase();
};

/** The most urgent state of a project, for its dot: failed, then waiting, then running. */
export const dotOf = (p: ProjectRow): 'failed' | 'waiting' | 'running' | 'none' => {
  const c = p.counts;
  if (!c) return 'none';
  if (c.failed > 0) return 'failed';
  if (c.waiting > 0) return 'waiting';
  if (c.running > 0) return 'running';
  return 'none';
};

/**
 * Inside a project the projects list collapses to this rail (AISDLC-1607): a Waiting tile with its
 * count, then a two-letter tile per project with a status dot. `»` shows the names.
 */
export function ProjectRail(props: {
  projects: ProjectRow[];
  selected: string | null;
  waiting: number;
  onHome: () => void;
  onSelect: (id: string) => void;
  onExpand: () => void;
}) {
  const toggle = bindingById('rail');
  return (
    <ul aria-label="Projects" className={styles.rail}>
      <li>
        <button
          type="button"
          data-nav
          className={`${styles.tile} ${styles.waitingTile}`}
          aria-label={`Waiting for you (${props.waiting})`}
          title="Waiting for you"
          onClick={props.onHome}
        >
          {props.waiting}
        </button>
      </li>
      {props.projects.map((p) => (
        <li key={p.id}>
          <button
            type="button"
            data-nav
            className={styles.tile}
            aria-pressed={props.selected === p.id}
            aria-label={p.id}
            title={p.id}
            onClick={() => props.onSelect(p.id)}
          >
            {tileLetters(p.id)}
            <span className={styles.dot} data-status={dotOf(p)} aria-hidden="true" />
          </button>
        </li>
      ))}
      <li className={styles.railFoot}>
        <Button
          variant="ghost"
          data-nav
          aria-label="Show project names"
          aria-keyshortcuts={ariaKeys(toggle)}
          title={`Show project names (${keyLabel(toggle)})`}
          onClick={props.onExpand}
        >
          »
        </Button>
      </li>
    </ul>
  );
}
