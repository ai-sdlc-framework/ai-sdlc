import { useState, type FormEvent } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  Card,
  Dialog,
  ErrorState,
  KeyValueList,
  Notice,
  StateBadge,
  TextField,
} from '../design/index.js';
import type { ViewProps } from './use-view.js';
import { callWrite } from './write.js';
import styles from './HierarchyControls.module.css';

type Kind = 'down' | 'restart';

interface Pending {
  kind: Kind;
  /** What is in flight now; null when it could not be read. */
  sessions: number | null;
  inflight: number | null;
  unread: string | null;
}

const WHAT: Record<Kind, { title: string; verb: string; effect: (p: Pending) => string }> = {
  down: {
    title: 'Stop the hierarchy',
    verb: 'Stop',
    effect: (p) =>
      `Every session stops${p.sessions === null ? '' : ` (${p.sessions} now)`}. A task a session holds returns to the queue and its unfinished work is not carried over.`,
  },
  restart: {
    title: 'Restart the hierarchy',
    verb: 'Restart',
    effect: (p) =>
      `Dispatch and every executor restart${p.sessions === null ? '' : ` (${p.sessions} sessions now)`}; a busy executor restarts at the end of its task. The planner is left alone.`,
  },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type SessionRow = CallResponse<'hierarchy.status'>['items'][number];

/** The sessions that are not gone, by role: "2 running: planner, 1 executor". */
function runningText(live: SessionRow[]): string {
  if (live.length === 0) return 'none running';
  const byRole = new Map<string, number>();
  for (const r of live) byRole.set(r.entry.role, (byRole.get(r.entry.role) ?? 0) + 1);
  const roles = [...byRole].map(([role, n]) =>
    role === 'executor'
      ? plural(n, 'executor', 'executors')
      : n === 1
        ? role
        : `${n} ${role} sessions`,
  );
  return `${live.length} running: ${roles.join(', ')}`;
}

/**
 * Start, stop and restart the project's hierarchy, hold the board and resume it. Stop and restart
 * ask first and say what is in flight; hold asks for a reason. Every refusal shows its reason.
 * `sessions` is the view's last read, null before there is one. No read says whether the board is
 * held, so the chip speaks of the sessions only and every button stays available.
 */
export function HierarchyControls({
  api,
  project,
  sessions,
}: ViewProps & { sessions: SessionRow[] | null }) {
  const live = sessions?.filter((r) => r.state !== 'gone');
  const [executors, setExecutors] = useState('0');
  const [holding, setHolding] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);

  const report = (ok: boolean, text: string) => setOutcome({ ok, text });

  async function start(e: FormEvent) {
    e.preventDefault();
    const n = Number(executors);
    if (!Number.isInteger(n) || n < 0 || n > 16) {
      return report(false, 'The number of executors is a whole number from 0 to 16.');
    }
    setBusy(true);
    const r = await callWrite(api, 'hierarchy.up', { executors: n }, project);
    setBusy(false);
    if (!r.ok) return report(false, r.reason);
    const { started, existing, warnings } = r.value;
    report(
      true,
      `Started ${plural(started.length, 'session', 'sessions')}; ${existing.length} already running.` +
        (warnings.length ? ` ${warnings.join(' ')}` : ''),
    );
  }

  async function ask(kind: Kind) {
    setOutcome(null);
    let sessions: number | null = null;
    let inflight: number | null = null;
    let unread: string | null = null;
    try {
      sessions = (await api.call('hierarchy.roster', { limit: 1 }, project)).total;
      inflight = (await api.call('hierarchy.boardCounts', {}, project)).inflight;
    } catch (e) {
      unread = e instanceof Error ? e.message : String(e);
    }
    setPending({ kind, sessions, inflight, unread });
  }

  async function confirm() {
    if (!pending) return;
    const { kind } = pending;
    setBusy(true);
    const r =
      kind === 'down'
        ? await callWrite(api, 'hierarchy.down', {}, project)
        : await callWrite(api, 'hierarchy.restart', { all: true }, project);
    setBusy(false);
    setPending(null);
    if (!r.ok) return report(false, r.reason);
    if (kind === 'down') {
      const v = r.value as { stopped: unknown[]; refused: { name: string; reason: string }[] };
      report(
        true,
        `Stopped ${plural(v.stopped.length, 'session', 'sessions')}.` +
          (v.refused.length
            ? ` Left alone: ${v.refused.map((x) => `${x.name} (${x.reason})`).join('; ')}.`
            : ''),
      );
    } else {
      const v = r.value as { restarted?: unknown[]; failed?: { name: string; error: string }[] };
      const failed = v.failed ?? [];
      report(
        failed.length === 0,
        `Restarted ${plural(v.restarted?.length ?? 0, 'session', 'sessions')}.` +
          (failed.length
            ? ` Failed: ${failed.map((x) => `${x.name} (${x.error})`).join('; ')}.`
            : ''),
      );
    }
  }

  async function hold(e: FormEvent) {
    e.preventDefault();
    if (reason.trim() === '') return;
    setBusy(true);
    const r = await callWrite(api, 'hierarchy.hold', { reason: reason.trim() }, project);
    setBusy(false);
    if (!r.ok) return report(false, r.reason);
    setHolding(false);
    setReason('');
    report(true, `The board is held: ${r.value.held.reason}`);
  }

  async function resume() {
    setBusy(true);
    const r = await callWrite(api, 'hierarchy.resume', {}, project);
    setBusy(false);
    if (!r.ok) return report(false, r.reason);
    report(true, r.value.resumed ? 'The board is resumed.' : 'The board was not held.');
  }

  return (
    <Card aria-label="Hierarchy controls" className={styles.card}>
      <div className={styles.head}>
        <h3 className={styles.title}>Session hierarchy</h3>
        {live && (
          <StateBadge word={live.length > 0 ? 'running' : 'stopped'}>
            {live.length > 0 ? 'sessions running' : 'stopped'}
          </StateBadge>
        )}
      </div>
      <div className={styles.controls}>
        {live && (
          <KeyValueList
            className={styles.facts}
            items={[{ key: 'sessions', label: 'Sessions', value: runningText(live) }]}
          />
        )}
        <form className={styles.row} onSubmit={start} noValidate>
          <label className={styles.field}>
            <span>Executors</span>
            <TextField
              aria-label="Executors to start"
              type="number"
              min={0}
              max={16}
              value={executors}
              onChange={(e) => setExecutors(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy}>
            Start
          </Button>
          <Button disabled={busy} onClick={() => void ask('down')}>
            Stop
          </Button>
          <Button disabled={busy} onClick={() => void ask('restart')}>
            Restart
          </Button>
          <Button disabled={busy} onClick={() => setHolding((h) => !h)} aria-expanded={holding}>
            Hold
          </Button>
          <Button disabled={busy} onClick={() => void resume()}>
            Resume
          </Button>
        </form>
        <p className={styles.hint}>
          Hold stops new claims and relaunches; running work finishes and still reports.
        </p>
        {holding && (
          <form className={styles.row} onSubmit={hold}>
            <label className={styles.field}>
              <span>Why hold the board?</span>
              <TextField
                aria-label="Reason for the hold"
                value={reason}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
                autoFocus
              />
            </label>
            <Button
              onClick={() => {
                setHolding(false);
                setReason('');
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={busy || reason.trim() === ''}>
              Hold the board
            </Button>
          </form>
        )}
        {outcome &&
          (outcome.ok ? (
            <Notice role="status" className={styles.result}>
              {outcome.text}
            </Notice>
          ) : (
            <ErrorState className={styles.result}>{outcome.text}</ErrorState>
          ))}
      </div>
      <Dialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending ? WHAT[pending.kind].title : ''}
        description={pending ? WHAT[pending.kind].effect(pending) : undefined}
        actions={
          pending && (
            <>
              <Button onClick={() => setPending(null)}>Cancel</Button>
              <Button variant="danger" disabled={busy} onClick={() => void confirm()}>
                {WHAT[pending.kind].verb}
              </Button>
            </>
          )
        }
      >
        {pending && (
          <p data-testid="in-flight">
            {pending.unread
              ? `What is in flight could not be read (${pending.unread}).`
              : `${plural(pending.inflight ?? 0, 'task is', 'tasks are')} in flight.`}
          </p>
        )}
      </Dialog>
    </Card>
  );
}
