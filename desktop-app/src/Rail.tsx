import { Button } from './design/index.js';
import { ariaKeys, bindingById, keyLabel, projectBinding } from './keys/bindings.js';
import type { ProjectRow } from './service.js';
import styles from './nav.module.css';

/** The label of every entry point that adds a project. */
export const ADD_PROJECT = 'Add project…';

/** The two letters of a project's tile: the first two characters of its id, upper-cased. */
export const tileLetters = (id: string): string => id.slice(0, 2).toUpperCase();

/** The most urgent state of a project, for its dot: failed, then waiting, then running. */
export const dotOf = (p: ProjectRow): 'failed' | 'waiting' | 'running' | 'none' => {
  const c = p.counts;
  if (!c) return 'none';
  if (c.failed > 0) return 'failed';
  if (c.waiting > 0) return 'waiting';
  if (c.running > 0) return 'running';
  return 'none';
};

/** The tile's tooltip: id, its key, and what waits and failed. An unavailable project says so. */
export const tileTip = (p: ProjectRow, index: number): string => {
  if (!p.available) return `${p.id}: unavailable`;
  const key = projectBinding(index);
  const c = p.counts;
  return [
    key ? `${p.id} (${keyLabel(key)})` : p.id,
    ...(c && c.waiting > 0 ? [`${c.waiting} waiting`] : []),
    ...(c && c.failed > 0 ? [`${c.failed} failed`] : []),
  ].join(', ');
};

/**
 * Inside a project the projects list collapses to this rail (AISDLC-1607): a Waiting tile with its
 * count, a divider, then a two-letter tile per project with a status dot. `»` shows the names.
 */
export function ProjectRail(props: {
  projects: ProjectRow[];
  selected: string | null;
  waiting: number;
  onHome: () => void;
  onSelect: (id: string) => void;
  onExpand: () => void;
  onAddProject: () => void;
}) {
  const toggle = bindingById('rail');
  return (
    <ul aria-label="Projects" className={styles.rail}>
      <li className={styles.divided} data-testid="rail-divider">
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
      {props.projects.map((p, i) => {
        const tip = tileTip(p, i);
        return (
          <li key={p.id}>
            <button
              type="button"
              data-nav
              className={styles.tile}
              aria-pressed={props.selected === p.id}
              aria-disabled={p.available ? undefined : true}
              aria-label={tip}
              title={tip}
              onClick={p.available ? () => props.onSelect(p.id) : undefined}
            >
              {tileLetters(p.id)}
              <span className={styles.dot} data-status={dotOf(p)} aria-hidden="true" />
            </button>
          </li>
        );
      })}
      <li className={styles.railFoot}>
        <Button
          variant="ghost"
          data-nav
          aria-label={ADD_PROJECT}
          title={ADD_PROJECT}
          onClick={props.onAddProject}
        >
          +
        </Button>
      </li>
      <li>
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
