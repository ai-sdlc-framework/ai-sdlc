import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dialog, TextField } from '../design/index.js';
import type { ProjectRow, ViewApi } from '../service.js';
import {
  ITEM_KINDS,
  KIND_LABEL,
  fixedTargets,
  rank,
  usePaletteItems,
  type Target,
} from './targets.js';
import styles from './Palette.module.css';

const PLURAL: Record<(typeof ITEM_KINDS)[number], string> = {
  session: 'running sessions',
  decision: 'decisions',
  rfc: 'RFCs',
  task: 'open tasks',
  issue: 'failed board items',
};

/** The "go to anything" dialog: one field, one list, navigation only (AISDLC-1604). */
export function Palette(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: ViewApi;
  projects: ProjectRow[];
  /** The project that is open, whose menu entries are targets. */
  current: string | null;
  onGo: (target: Target) => void;
}) {
  const { open, onOpenChange, api, projects, current, onGo } = props;
  const loaded = usePaletteItems(api, projects, open);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const fixed = useMemo(() => fixedTargets(projects, current), [projects, current]);
  const results = useMemo(
    () => rank([...fixed, ...loaded.targets], query),
    [fixed, loaded.targets, query],
  );
  // Focus goes back to where it was when the palette closes without going anywhere.
  const returnTo = useRef<Element | null>(null);
  const went = useRef(false);
  useLayoutEffect(() => {
    if (open) {
      returnTo.current = document.activeElement;
      went.current = false;
    }
  }, [open]);
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);
  useEffect(() => setAt(0), [query]);
  const active = Math.min(at, results.length - 1);
  const missing = ITEM_KINDS.filter((k) => !loaded.searched.includes(k));
  const go = (t: Target | undefined) => {
    if (!t) return;
    went.current = true;
    onOpenChange(false);
    onGo(t);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (!went.current && returnTo.current instanceof HTMLElement) returnTo.current.focus();
      }}
      title="Go to anything"
      description="Type an id or a title. Up and Down choose, Enter goes, Escape closes."
    >
      <TextField
        className={styles.field}
        role="combobox"
        aria-label="Go to"
        aria-expanded="true"
        aria-controls="palette-results"
        aria-activedescendant={results[active] ? `palette-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setAt(Math.max(0, Math.min(results.length - 1, active + step)));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(results[active]);
          }
        }}
      />
      <p className={styles.note} data-testid="palette-searched">
        Searched: projects, menu entries, commands
        {loaded.searched.map((k) => `, ${PLURAL[k]}`).join('')}.
        {loaded.loading && ' Still reading.'}
        {!loaded.loading &&
          missing.length > 0 &&
          ` Not loaded: ${missing.map((k) => PLURAL[k]).join(', ')}.`}
      </p>
      <ul id="palette-results" role="listbox" aria-label="Results" className={styles.list}>
        {results.map((t, i) => (
          <li
            key={t.key}
            id={`palette-${i}`}
            role="option"
            aria-selected={i === active}
            className={`${styles.row} ${i === active ? styles.active : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => go(t)}
          >
            <span className={styles.kind}>{KIND_LABEL[t.kind]}</span>
            <span className={styles.id}>{t.id}</span>
            <span className={styles.title}>{t.title}</span>
            <span className={styles.project}>
              {t.kind === 'project' || t.kind === 'command' ? '' : t.project}
            </span>
          </li>
        ))}
      </ul>
      {results.length === 0 && <p className={styles.note}>Nothing matches.</p>}
    </Dialog>
  );
}
