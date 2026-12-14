import { useState, type ReactNode } from 'react';
import { App } from '../App.js';
import {
  ActionMenu,
  Button,
  ButtonGroup,
  Card,
  CardRow,
  ChoiceMenu,
  CodeBlock,
  ConnectionStatus,
  Dialog,
  EmptyState,
  ErrorState,
  KeyValueList,
  List,
  ListRow,
  LoadingState,
  MenuItem,
  Notice,
  RowId,
  RowMeta,
  STATUSES,
  StatusBadge,
  Table,
  TextField,
  Tooltip,
} from '../design/index.js';
import { MENU_ENTRIES } from '../menu.js';
import { ProjectView } from '../views/index.js';
import { sampleApi, sampleStore } from './sample-api.js';
import styles from './Gallery.module.css';

const COLOR_TOKENS = [
  'bg',
  'surface',
  'surface-raised',
  'surface-hover',
  'surface-selected',
  'text',
  'text-muted',
  'border',
  'border-strong',
  'accent',
  'on-accent',
  'focus',
  'danger',
  'on-danger',
];

const SAMPLE_DIFF = `@@ -1,3 +1,4 @@
 export const a = 1;
-export const b = 2;
+export const b = 3;
+export const c = 4;`;

function Section(props: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={props.title}>
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
}

function Components({ container }: { container: HTMLElement | null }) {
  return (
    <>
      <Section title="Color tokens">
        <div className={styles.swatches}>
          {COLOR_TOKENS.map((t) => (
            <div key={t} className={styles.swatch}>
              <span className={styles.chip} style={{ background: `var(--color-${t})` }} />
              <code>--color-{t}</code>
            </div>
          ))}
          {STATUSES.map((s) => (
            <div key={s} className={styles.swatch}>
              <span className={styles.chip} style={{ background: `var(--status-${s}-solid)` }} />
              <code>--status-{s}-*</code>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Type scale">
        <p className={styles.xl}>Extra large, headings of a view</p>
        <p className={styles.lg}>Large, section headings</p>
        <p>Medium, the body text of a dense tool</p>
        <p className={styles.sm}>Small, secondary text</p>
        <p className={styles.mono}>Monospace for identifiers and logs</p>
      </Section>
      <Section title="Buttons">
        <div className={styles.inline}>
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button disabled>Disabled</Button>
        </div>
        <ButtonGroup label="Example group">
          <Button variant="ghost" aria-pressed={true}>
            open
          </Button>
          <Button variant="ghost" aria-pressed={false}>
            completed
          </Button>
        </ButtonGroup>
      </Section>
      <Section title="Status badges">
        <div className={styles.inline}>
          {STATUSES.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </div>
      </Section>
      <Section title="Menu items">
        <div className={styles.narrow}>
          <MenuItem selected>Decisions (selected)</MenuItem>
          <MenuItem>RFCs and features</MenuItem>
        </div>
      </Section>
      <Section title="List rows and table">
        <List aria-label="Example rows">
          <ListRow>
            <RowId>DEC-0468</RowId>
            <StatusBadge status="waiting">open</StatusBadge>
            <span>A row is one dense line</span>
            <Button variant="ghost">Show DEC-0468</Button>
          </ListRow>
          <ListRow selected>
            <RowId>DEC-0423</RowId>
            <StatusBadge status="done">answered</StatusBadge>
            <RowMeta>a selected row</RowMeta>
          </ListRow>
        </List>
        <Table aria-label="Example table">
          <thead>
            <tr>
              <th>Session</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <RowId>executor-1</RowId>
              </td>
              <td>
                <StatusBadge status="running" />
              </td>
            </tr>
          </tbody>
        </Table>
      </Section>
      <Section title="Cards">
        <CardRow aria-label="Example cards">
          <Card title="A card">Cards group related content.</Card>
          <Card title="Another card">They sit side by side when there is room.</Card>
        </CardRow>
      </Section>
      <Section title="Empty, loading and error states">
        <EmptyState>There is nothing here.</EmptyState>
        <LoadingState>Loading the example.</LoadingState>
        <ErrorState>Could not load the example: the service is down.</ErrorState>
        <Notice>The list is cut: 25 of 90 files are shown.</Notice>
      </Section>
      <Section title="Code block">
        <CodeBlock>{'$ pnpm test\n  3 files, 74 tests passed'}</CodeBlock>
        <CodeBlock diff>{SAMPLE_DIFF}</CodeBlock>
      </Section>
      <Section title="Key-value list">
        <KeyValueList
          items={[
            { key: 'a', label: 'Access', value: 'read-only' },
            { key: 'b', label: 'Shown', value: 'the whole file' },
          ]}
        />
      </Section>
      <Section title="Form controls and connection line">
        <div className={styles.inline}>
          <TextField aria-label="Example field" placeholder="Search" />
        </div>
        <ConnectionStatus state="connecting">Connecting to the local service.</ConnectionStatus>
        <ConnectionStatus state="connected">
          Connected to service 0.1.0 (contract 1.0.0).
        </ConnectionStatus>
        <ConnectionStatus state="problem">The service is not running.</ConnectionStatus>
      </Section>
      <Section title="Overlays (Radix: dialog, tooltip, menus)">
        <div className={styles.inline}>
          <Dialog
            container={container}
            title="Example dialog"
            description="Focus is trapped here and Escape closes it."
            trigger={<Button>Open dialog</Button>}
          />
          <Tooltip content="A short hint">
            <Button variant="ghost">Hover or focus me</Button>
          </Tooltip>
          <ChoiceMenu
            label="Example choices"
            value="a"
            onValueChange={() => undefined}
            choices={[
              { value: 'a', label: 'First choice' },
              { value: 'b', label: 'Second choice' },
            ]}
            trigger={<Button>Choices</Button>}
          />
          <ActionMenu
            label="Example actions"
            actions={[{ key: 'x', label: 'Do something', onSelect: () => undefined }]}
            trigger={<Button>Actions</Button>}
          />
        </div>
      </Section>
    </>
  );
}

function Views() {
  return (
    <>
      <Section title="Whole app with sample data">
        <div className={styles.frame}>
          <App store={sampleStore} initialProject="ai-sdlc" />
        </div>
      </Section>
      {MENU_ENTRIES.map((entry) => (
        <Section key={entry} title={`View: ${entry}`}>
          <ProjectView entry={entry} api={sampleApi} project="ai-sdlc" />
        </Section>
      ))}
    </>
  );
}

function ThemePane({ theme }: { theme: 'light' | 'dark' }) {
  // The overlays are drawn inside the pane, so they take its theme.
  const [pane, setPane] = useState<HTMLElement | null>(null);
  return (
    <div ref={setPane} data-theme={theme} data-testid={`pane-${theme}`} className={styles.pane}>
      <h2>{theme === 'light' ? 'Light theme' : 'Dark theme'}</h2>
      <Components container={pane} />
      <Views />
    </div>
  );
}

/** Every token, component and view, once per theme, side by side. */
export function Gallery() {
  return (
    <div className={styles.gallery}>
      {(['light', 'dark'] as const).map((theme) => (
        <ThemePane key={theme} theme={theme} />
      ))}
    </div>
  );
}
