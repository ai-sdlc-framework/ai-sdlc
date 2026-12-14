import { Dialog } from '../design/index.js';
import { BINDINGS, GROUPS, keyLabel, type Binding } from './bindings.js';
import styles from './ShortcutSheet.module.css';

/** Bindings that do the same thing under another key (j and Down) share one line. */
function lines(group: string, table: readonly Binding[]): { label: string; keys: string[] }[] {
  const out: { label: string; keys: string[] }[] = [];
  for (const b of table.filter((x) => x.group === group)) {
    const same = out.find((l) => l.label === b.label);
    if (same) same.keys.push(keyLabel(b));
    else out.push({ label: b.label, keys: [keyLabel(b)] });
  }
  return out;
}

/** Every binding, grouped, generated from the table the handler reads. */
export function ShortcutSheet(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Keyboard shortcuts"
      description="Single keys work when focus is not in a text field or the terminal."
    >
      {GROUPS.map((g) => (
        <section key={g} aria-label={g} data-testid={`sheet-${g}`}>
          <h3>{g}</h3>
          <dl className={styles.list}>
            {lines(g, BINDINGS).map((l) => (
              <div key={l.label} className={styles.pair}>
                <dt>{l.label}</dt>
                <dd>
                  {l.keys.map((k) => (
                    <kbd key={k} className={styles.key}>
                      {k}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Dialog>
  );
}
