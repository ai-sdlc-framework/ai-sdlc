import { useState } from 'react';
import type { CallRequest, CallResponse } from '@ai-sdlc/control-contract';
import { Button, Card, ErrorState, Notice, RowId, RowMeta, Table } from '../design/index.js';
import { Frame, SESSIONS_POLL_MS, useRead } from './ControlViews.js';
import type { ViewProps } from './use-view.js';
import { callWrite } from './write.js';
import styles from './LoadoutSection.module.css';

type View = Extract<CallResponse<'hierarchy.loadout'>, { ok: true }>;
type Row = View['rows'][number];
type Role = CallRequest<'hierarchy.setLoadout'>['role'];

const ROLES: readonly { role: Role; label: string }[] = [
  { role: 'planner', label: 'Planner' },
  { role: 'operator-dispatch', label: 'Dispatch' },
  { role: 'executor', label: 'Executors' },
];

const KIND: Record<Row['kind'], string> = {
  plugin: 'Plugin',
  server: 'Tool server',
  connectors: 'claude.ai',
};

const origin = (row: Row) =>
  row.origin === 'plugin' ? `plugin ${row.plugin}` : `${row.origin} configuration`;

/** What the sessions on the old set do next, in words. */
function oldState(s: View['old'][number]): string {
  if (s.pending) return s.busy ? 'restarts when it is idle' : 'restarting';
  return s.busy ? 'busy' : 'idle';
}

/**
 * The plugins and tool servers of each role, with a switch each. A change is saved at once; a
 * refused one shows its reason and the switch stays as it was, since it shows only what the
 * service reads. Nothing restarts without `Restart now`.
 */
export function LoadoutSection({ api, project }: ViewProps) {
  const state = useRead(
    api,
    project,
    async () => {
      const r = await api.call('hierarchy.loadout', {}, project);
      if (!r.ok) throw new Error(r.reason);
      return r;
    },
    ['board'],
    // A session turning idle or busy changes no watched file.
    SESSIONS_POLL_MS,
  );
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(write: () => ReturnType<typeof callWrite>) {
    if (busy) return;
    setBusy(true);
    setRefused(null);
    const r = await write();
    setBusy(false);
    if (!r.ok) setRefused(r.reason);
    state.reload();
  }

  const change = (row: Row, role: Role, on: boolean) =>
    send(() =>
      callWrite(
        api,
        'hierarchy.setLoadout',
        { role, kind: row.kind, on, ...(row.kind === 'connectors' ? {} : { name: row.name }) },
        project,
      ),
    );

  return (
    <Card aria-label="Plugins and tool servers" className={styles.card}>
      <h3>Plugins and tool servers</h3>
      <p>What the sessions of each role load. A change applies when a session starts.</p>
      {refused && <ErrorState role="alert">{refused}</ErrorState>}
      <Frame
        title="plugins and tool servers"
        state={state}
        isEmpty={() => false}
        emptyText="Nothing to switch."
      >
        {(view) => (
          <>
            {view.problems.map((p) => (
              <Notice key={p}>{p}</Notice>
            ))}
            <div role="status">
              {view.old.length > 0 && (
                <div className={styles.old}>
                  <span>
                    Still running the old set:{' '}
                    {view.old.map((s) => `${s.name} (${oldState(s)})`).join(', ')}.
                  </span>
                  <Button
                    disabled={view.old.every((s) => s.pending)}
                    onClick={() =>
                      void send(() =>
                        callWrite(api, 'hierarchy.restart', { loadout: true }, project),
                      )
                    }
                  >
                    Restart now
                  </Button>
                </div>
              )}
            </div>
            <Table aria-label="Plugins and tool servers">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>From</th>
                  {ROLES.map((r) => (
                    <th key={r.role}>{r.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr key={`${row.kind}:${row.name}`}>
                    <td>
                      <RowId>{row.name}</RowId> <RowMeta>{KIND[row.kind]}</RowMeta>
                      {row.locked && <div className={styles.note}>{row.locked}</div>}
                    </td>
                    <td>{origin(row)}</td>
                    {ROLES.map(({ role, label }) => {
                      const cell = row.roles[role];
                      return (
                        <td key={role}>
                          <Button
                            variant="ghost"
                            role="switch"
                            aria-checked={cell.on}
                            aria-label={`${row.name} for ${label}`}
                            aria-busy={busy}
                            disabled={row.locked !== undefined || cell.blocked !== undefined}
                            onClick={() => void change(row, role, !cell.on)}
                          >
                            <span className={styles.track} aria-hidden="true" />
                            {cell.on ? 'On' : 'Off'}
                          </Button>
                          {cell.blocked && <div className={styles.note}>{cell.blocked}</div>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </Frame>
    </Card>
  );
}
