import {
  Button,
  EmptyState,
  List,
  ListRow,
  LoadingState,
  RowId,
  RowMeta,
  StatusBadge,
} from '../design/index.js';
import { ageOf } from '../age.js';
import type { WaitingItem, WaitingKind } from './waiting.js';
import styles from './WaitingHome.module.css';

const STATUS = {
  warning: 'failed',
  decision: 'waiting',
  escalation: 'waiting',
  failed: 'failed',
  'held-pr': 'held',
  held: 'held',
} as const;
const WORD: Record<WaitingKind, string> = {
  warning: 'warning',
  decision: 'decision',
  escalation: 'escalation',
  failed: 'failed',
  'held-pr': 'held PR',
  held: 'held',
};

/** The start pane: what waits for a person, across projects, each a link to the item. */
export function WaitingHome(props: {
  items: WaitingItem[];
  loading: boolean;
  onOpen: (item: WaitingItem) => void;
  /** True when no project is registered: the pane says so and offers to add one. */
  noProjects?: boolean;
  onAddProject?: () => void;
}) {
  if (props.noProjects) {
    return (
      <>
        <EmptyState>No projects yet.</EmptyState>
        <Button variant="ghost" data-nav onClick={props.onAddProject}>
          + Add project…
        </Button>
      </>
    );
  }
  if (props.loading) return <LoadingState>Loading what is waiting.</LoadingState>;
  if (props.items.length === 0) return <EmptyState>Nothing is waiting for you.</EmptyState>;
  return (
    <List aria-label="Waiting for you">
      {props.items.map((i) => {
        const age = ageOf(i.since);
        return (
          <ListRow key={i.key}>
            <StatusBadge status={STATUS[i.kind]}>{WORD[i.kind]}</StatusBadge>
            <RowId>{i.id}</RowId>
            <span className={styles.title}>{i.title}</span>
            <RowMeta>{i.project}</RowMeta>
            {age && <RowMeta>{age}</RowMeta>}
            {/* A warning is about the computer: there is no item to open. */}
            {i.kind !== 'warning' && (
              <Button variant="ghost" data-nav onClick={() => props.onOpen(i)}>
                Open {i.id}
              </Button>
            )}
          </ListRow>
        );
      })}
    </List>
  );
}
