import { useState } from 'react';
import { Button, ButtonGroup } from '../design/index.js';
import type { ViewApi } from '../service.js';
import { SafeText } from './SafeText.js';
import styles from './TaskDetail.module.css';
import { useLoaded } from './use-view.js';

/** The lines of a log tail the app asks for. */
export const LOG_TAIL_LINES = 40;

const SECTIONS = ['Verdict', 'Escalation', 'Log tail', 'Session'] as const;
type Section = (typeof SECTIONS)[number];

/** Why a held item is held, from the board. */
export interface HeldInfo {
  reason?: string;
  waitsOn?: string[];
  /** When the hold began, when the service says. */
  since?: string;
}

const REFUSALS: Record<string, string> = {
  'not-in-list': 'The service does not list this item.',
  'looks-like-a-path': 'The service refuses this id.',
  'no-record': 'The service has no record for this item yet.',
};

function Block({ id, name, children }: { id: string; name: Section; children: React.ReactNode }) {
  return (
    <section id={id} aria-label={name} className={styles.drill}>
      <h4 className={styles.sectionHeading}>{name}</h4>
      {children}
    </section>
  );
}

function Verdict({ api, project, taskId }: { api: ViewApi; project: string; taskId: string }) {
  const loaded = useLoaded(
    () => api.call('hierarchy.verdict', { taskId }, project),
    [api, project, taskId],
  );
  if (loaded.kind === 'loading') return <p role="status">Loading the verdict</p>;
  if (loaded.kind === 'failed')
    return <p role="status">Could not load the verdict: {loaded.message}</p>;
  const v = loaded.value;
  if (!v.ok) return <p>{REFUSALS[v.reason]}</p>;
  return (
    <>
      <p className={styles.short}>
        {v.kind} {v.state}
        {v.outcome ? `, outcome ${v.outcome}` : ''}
        {v.completedAt ? `, ${v.completedAt}` : ''}
        {v.prUrl ? `, ${v.prUrl}` : ''}
      </p>
      <SafeText text={v.text} label="Verdict" />
      {v.truncated && <p className={styles.short}>The text is cut to its size limit.</p>}
    </>
  );
}

function Escalation({ api, project, taskId }: { api: ViewApi; project: string; taskId: string }) {
  const loaded = useLoaded(
    () => api.call('hierarchy.escalation', { taskId }, project),
    [api, project, taskId],
  );
  if (loaded.kind === 'loading') return <p role="status">Loading the escalation</p>;
  if (loaded.kind === 'failed')
    return <p role="status">Could not load the escalation: {loaded.message}</p>;
  const e = loaded.value;
  if (!e.ok) return <p>No escalation file for this item.</p>;
  return (
    <>
      <p className={styles.short}>
        {e.file}, {e.answered ? 'answered' : 'no answer yet'}
        {e.createdAt ? `, ${e.createdAt}` : ''}
      </p>
      <SafeText text={e.text} label="Escalation file" />
      {e.truncated && <p className={styles.short}>The text is cut to its size limit.</p>}
    </>
  );
}

/** The log can hold a secret a session printed: it is read on a request and kept on this screen only. */
function LogTail({ api, project, taskId }: { api: ViewApi; project: string; taskId: string }) {
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'failed'; message: string }
    | { kind: 'ready'; lines: string[]; truncated: boolean; refused?: string }
  >({ kind: 'idle' });
  const show = () => {
    setState({ kind: 'loading' });
    api.call('hierarchy.logTail', { taskId, lines: LOG_TAIL_LINES }, project).then(
      (r) =>
        setState(
          r.ok
            ? { kind: 'ready', lines: r.lines, truncated: r.truncated }
            : { kind: 'ready', lines: [], truncated: false, refused: REFUSALS[r.reason] },
        ),
      (e: unknown) =>
        setState({ kind: 'failed', message: e instanceof Error ? e.message : String(e) }),
    );
  };
  if (state.kind === 'idle')
    return (
      <Button variant="ghost" data-nav onClick={show}>
        Show log tail
      </Button>
    );
  if (state.kind === 'loading') return <p role="status">Loading the log tail</p>;
  if (state.kind === 'failed') return <p role="status">Could not load the log: {state.message}</p>;
  if (state.refused) return <p>{state.refused}</p>;
  if (state.lines.length === 0) return <p>The log is empty.</p>;
  return (
    <>
      <SafeText text={state.lines.join('\n')} label="Log tail" />
      {state.truncated && <p className={styles.short}>Only the last lines are shown.</p>}
    </>
  );
}

function Session({ api, project, taskId }: { api: ViewApi; project: string; taskId: string }) {
  const loaded = useLoaded(
    () => api.call('hierarchy.roster', { limit: 200 }, project),
    [api, project, taskId],
  );
  if (loaded.kind === 'loading') return <p role="status">Loading the session</p>;
  if (loaded.kind === 'failed')
    return <p role="status">Could not load the session: {loaded.message}</p>;
  const entry = loaded.value.items.find((s) => s.taskId === taskId);
  if (!entry) return <p>No session is recorded for this item.</p>;
  return (
    <p>
      {entry.name}, {entry.status}, {entry.model}, started {entry.startedAt}
    </p>
  );
}

/**
 * What a failed or held item needs to be understood (AISDLC-1568): its verdict, escalation file,
 * log tail and session, stacked in that order after the task's own sections, with a bar of anchors.
 * Each section is one step from the item. The service lists the ids; the app never builds a path.
 */
export function DrillDown({
  api,
  project,
  taskId,
  held,
}: {
  api: ViewApi;
  project: string;
  taskId: string;
  held?: HeldInfo;
}) {
  const idOf = (s: Section) => `drill-${taskId}-${s.toLowerCase().replace(' ', '-')}`;
  const go = (s: Section) => document.getElementById(idOf(s))?.scrollIntoView?.({ block: 'start' });
  return (
    <div className={styles.drillRoot} aria-label="Drill-down">
      {held && (
        <div className={styles.notice} role="note">
          <p>
            Held{held.reason ? `: ${held.reason}` : '.'}
            {held.waitsOn && held.waitsOn.length > 0 ? ` Waits on ${held.waitsOn.join(', ')}.` : ''}
            {held.since ? ` Since ${held.since}.` : ''}
          </p>
        </div>
      )}
      <ButtonGroup label="Drill-down sections">
        {SECTIONS.map((s) => (
          <Button key={s} variant="ghost" data-nav onClick={() => go(s)}>
            {s}
          </Button>
        ))}
      </ButtonGroup>
      <Block id={idOf('Verdict')} name="Verdict">
        <Verdict api={api} project={project} taskId={taskId} />
      </Block>
      <Block id={idOf('Escalation')} name="Escalation">
        <Escalation api={api} project={project} taskId={taskId} />
      </Block>
      <Block id={idOf('Log tail')} name="Log tail">
        <LogTail api={api} project={project} taskId={taskId} />
      </Block>
      <Block id={idOf('Session')} name="Session">
        <Session api={api} project={project} taskId={taskId} />
      </Block>
    </div>
  );
}

/** A held pull request: its hold record and its state, from the hold list the service returned. */
export function HeldPrDetail({
  pr,
}: {
  pr: { pr: number; state: string; holdUntil: string; updatedAt?: string };
}) {
  return (
    <article aria-label={`Held PR ${pr.pr}`} className={styles.article}>
      <h3 className={styles.title}>PR #{pr.pr}</h3>
      <dl className={styles.grid} aria-label="Hold record">
        <div className={styles.cell}>
          <dt className={styles.label}>PR state</dt>
          <dd className={styles.value}>{pr.state}</dd>
        </div>
        <div className={styles.cell}>
          <dt className={styles.label}>Held until</dt>
          <dd className={styles.value}>{pr.holdUntil}</dd>
        </div>
        {pr.updatedAt && (
          <div className={styles.cell}>
            <dt className={styles.label}>Since</dt>
            <dd className={styles.value}>{pr.updatedAt}</dd>
          </div>
        )}
      </dl>
    </article>
  );
}
