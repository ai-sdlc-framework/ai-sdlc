/**
 * The runs of the project (RFC-0072 Phase 3, AISDLC-1695.1): the list with its filters, and for
 * one run its conversation and its logs. Transcript and log text is untrusted; it is only ever a
 * React text node, never markup, Markdown or a link.
 */
import { useEffect, useState } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  ButtonGroup,
  ChoiceMenu,
  CodeBlock,
  EmptyState,
  List,
  ListRow,
  Notice,
  RowMeta,
  Table,
} from '../design/index.js';
import { now as clock } from '../clock.js';
import { HeaderActions } from '../nav.js';
import {
  ageOf,
  agentName,
  entryAgentName,
  lastedOf,
  outcomeOf,
  timeOf,
  waitingText,
  type RunRow,
} from './run-format.js';
import styles from './RunsView.module.css';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  useLoaded,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

/** The values are those of `cli-runs list --since`; the empty one lists every run. */
const SINCE = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'all', label: 'all' },
];
const ALL = 'all';
/** The list is oldest first and shown newest first, so all of it is read. */
const LIST_PAGE = 200;
const MAX_LIST_PAGES = 50;
/** How often an open running attempt is asked for its live state. */
export const LIVE_POLL_MS = 10_000;

type Transcript = Extract<CallResponse<'runs.transcript'>, { state: string }>;
type Entry = Transcript['entries'][number];
type Call = Extract<CallResponse<'runs.transcript'>, { call: unknown }>['call'];
type Detail = Extract<CallResponse<'runs.show'>, { ok: true }>;

const MISSING: Record<Exclude<Transcript['state'], 'ok'>, string> = {
  deleted: 'The transcript of this run has been deleted. The run stays in the list.',
  'no-session': 'No session was recorded for this run, so there is no conversation to show.',
  'no-harness': 'This run has no transcript for its harness.',
  refused: 'The recorded transcript path was refused: it is outside the transcript folder.',
};

const refused = (reason: string) => new Error(`the service refused: ${reason}`);

async function listRuns(
  api: ViewProps['api'],
  project: string,
  filter: { since?: string; task?: string },
): Promise<{ runs: RunRow[]; recordedSince?: string }> {
  const runs: RunRow[] = [];
  let cursor: string | undefined;
  let recordedSince: string | undefined;
  for (let i = 0; i < MAX_LIST_PAGES; i++) {
    const r = await api.call('runs.list', { ...filter, cursor, limit: LIST_PAGE }, project);
    if (!r.ok) throw refused(r.reason);
    runs.push(...r.items);
    recordedSince = r.recordedSince;
    if (r.cursor === null) break;
    cursor = r.cursor;
  }
  return { runs, recordedSince };
}

function Filter(props: {
  name: string;
  value: string;
  choices: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const label = props.choices.find((c) => c.value === props.value)?.label ?? props.value;
  return (
    <ChoiceMenu
      label={props.name}
      choices={props.choices}
      value={props.value}
      onValueChange={props.onChange}
      trigger={
        <Button variant="ghost">
          {props.name}: {label} <span aria-hidden="true">▾</span>
        </Button>
      }
    />
  );
}

const choices = (values: Iterable<string>, chosen: string) =>
  [ALL, ...[...new Set([...values, ...(chosen === ALL ? [] : [chosen])])].sort()].map((value) => ({
    value,
    label: value,
  }));

export function RunsView({ api, project }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [since, setSince] = useState('7d');
  const [task, setTask] = useState(ALL);
  const [outcome, setOutcome] = useState(ALL);
  const [selected, setSelected] = useState<RunRow | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  const loaded = useLoaded(async () => {
    const filter = since === ALL ? {} : { since };
    const every = await listRuns(api, project, filter);
    const ofTask = task === ALL ? every : await listRuns(api, project, { ...filter, task });
    return { every: every.runs, ...ofTask };
  }, [api, project, version, since, task]);
  return (
    <div>
      <LoadedBody loaded={loaded} what="the runs">
        {({ every, runs, recordedSince }) => {
          const nowMs = clock();
          const rows = runs.map((run) => ({ run, outcome: outcomeOf(run, runs) }));
          const matching = rows.filter((r) => outcome === ALL || r.outcome === outcome).reverse();
          // The chosen run follows a reload of the list, and stays open when a filter hides it.
          const current = selected && (runs.find((r) => r.runId === selected.runId) ?? selected);
          return (
            <>
              <HeaderActions>
                <div className={styles.filters}>
                  <Filter
                    name="Task"
                    value={task}
                    choices={choices(
                      every.map((r) => r.taskId),
                      task,
                    )}
                    onChange={setTask}
                  />
                  <Filter
                    name="Outcome"
                    value={outcome}
                    choices={choices(
                      rows.map((r) => r.outcome),
                      outcome,
                    )}
                    onChange={setOutcome}
                  />
                  <Filter name="Since" value={since} choices={SINCE} onChange={setSince} />
                </div>
              </HeaderActions>
              <RowMeta>
                {recordedSince
                  ? `Runs are recorded from ${recordedSince.slice(0, 10)}.`
                  : 'No run is recorded yet.'}
              </RowMeta>
              {matching.length === 0 ? (
                <EmptyState>No run matches the filters.</EmptyState>
              ) : (
                <Table aria-label="Runs" className={styles.runs}>
                  <thead>
                    <tr>
                      {['Task', 'Attempt', 'Started', 'Lasted', 'Outcome', 'Agents'].map((h) => (
                        <th key={h} scope="col">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matching.slice(0, shown).map(({ run, outcome: word }) => {
                      const on = current?.runId === run.runId;
                      return (
                        <tr
                          key={run.runId}
                          className={on ? styles.selected : undefined}
                          aria-current={on ? 'true' : undefined}
                        >
                          <td>
                            <button
                              type="button"
                              data-nav
                              className={styles.open}
                              aria-pressed={on}
                              aria-label={`${run.taskId}, attempt ${run.attempt}`}
                              onClick={() => setSelected(run)}
                            >
                              {run.taskId}
                            </button>
                          </td>
                          <td>{run.attempt}</td>
                          <td title={run.start}>{timeOf(run.start, nowMs)}</td>
                          <td>{lastedOf(run)}</td>
                          <td>{word === 'running' ? '' : word}</td>
                          <td>{run.agents}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
              {matching.length > shown && (
                <Button onClick={() => setShown((n) => n + PAGE_SIZE)}>Load more</Button>
              )}
              {current ? (
                <RunDetail
                  key={current.runId}
                  api={api}
                  project={project}
                  run={current}
                  version={version}
                />
              ) : (
                <EmptyState>Select a run to read its conversation and logs.</EmptyState>
              )}
            </>
          );
        }}
      </LoadedBody>
    </div>
  );
}

function RunDetail(props: ViewProps & { run: RunRow; version: number }) {
  const { api, project, run } = props;
  const [tab, setTab] = useState<'conversation' | 'logs'>('conversation');
  const [agent, setAgent] = useState<string | undefined>(undefined);
  const [detail, setDetail] = useState<Detail | null>(null);
  const logs = usePaged(
    async (cursor) => {
      const r = await api.call('runs.show', { runId: run.runId, logCursor: cursor }, project);
      if (!r.ok) throw refused(r.reason);
      setDetail(r);
      return { items: r.logs.items, next: r.logs.cursor, total: r.logs.total };
    },
    [api, project, run.runId],
    props.version,
  );
  const polled = useLivePoll(api, project, run);
  const latest = polled ?? detail?.run;
  const live = run.outcome === 'running' && latest?.outcome === 'running' ? latest.live : undefined;
  const agents = detail?.run.agentList ?? [];
  const path = [
    { id: 'main', name: agentName('main') },
    ...agents.map((a, i) => {
      const name = agentName(a.agentType);
      const before = agents.slice(0, i).filter((b) => agentName(b.agentType) === name).length;
      return { id: a.agentId, name: before ? `${name} ${before + 1}` : name };
    }),
  ];
  const heading = `${run.taskId}, attempt ${run.attempt}`;
  return (
    <section aria-label={`Run ${heading}`} className={styles.detail}>
      <div className={styles.detailHead}>
        <h3 className={styles.title}>{heading}</h3>
        <ButtonGroup label="Run view">
          {(['conversation', 'logs'] as const).map((t) => (
            <Button key={t} variant="ghost" aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t === 'conversation' ? 'Conversation' : 'Logs'}
            </Button>
          ))}
        </ButtonGroup>
      </div>
      {live && <LiveState live={live} />}
      {tab === 'conversation' ? (
        <>
          <div role="group" aria-label="Agents" className={styles.agents}>
            {path.map((a, i) => (
              <span key={a.id}>
                {i > 0 && <span aria-hidden="true">&gt; </span>}
                <Button
                  variant="ghost"
                  aria-pressed={agent === a.id}
                  onClick={() => setAgent(agent === a.id ? undefined : a.id)}
                >
                  {a.name}
                </Button>
              </span>
            ))}
          </div>
          <Conversation
            key={agent ?? ''}
            api={api}
            project={project}
            runId={run.runId}
            agentId={agent}
          />
        </>
      ) : (
        <PagedBody paged={logs} what="the logs" empty="No log record names this run.">
          {(records) => (
            <ul aria-label="Log records" className={styles.log}>
              {records.map((r, i) => (
                <li key={i} data-testid="log-record">
                  <span className={styles.time} title={r.ts}>
                    {timeOf(r.ts, clock())}
                  </span>
                  <span>{r.level}</span>
                  <span className={styles.who}>{r.source}</span>
                  <span className={styles.text}>{r.msg}</span>
                </li>
              ))}
            </ul>
          )}
        </PagedBody>
      )}
      {tab === 'logs' && detail?.logs.skipped && (
        <Notice>{countsText(detail.logs.noProject ?? 0, detail.logs.skipped)}</Notice>
      )}
    </section>
  );
}

/** Asks for a running attempt again until it ends or is left; undefined before the first answer. */
function useLivePoll(api: ViewProps['api'], project: string, run: RunRow) {
  const [polled, setPolled] = useState<Detail['run'] | undefined>(undefined);
  const running = run.outcome === 'running';
  useEffect(() => {
    if (!running) return;
    let left = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const r = await api.call('runs.show', { runId: run.runId, logLimit: 1 }, project);
        if (left) return;
        if (r.ok) {
          setPolled(r.run);
          if (r.run.outcome !== 'running') return;
        }
      } catch {
        // the next round asks again
      }
      if (!left) timer = setTimeout(() => void ask(), LIVE_POLL_MS);
    };
    timer = setTimeout(() => void ask(), LIVE_POLL_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [api, project, run.runId, running]);
  return polled;
}

function LiveState({ live }: { live: NonNullable<Detail['run']['live']> }) {
  const nowMs = clock();
  const { last, waiting } = live;
  return (
    <div role="status" aria-label="Live state">
      {waiting.map((w) => (
        <Notice key={w.reason}>{waitingText(w, nowMs)}</Notice>
      ))}
      {last ? (
        <RowMeta>
          Last activity {ageOf(last.time, nowMs)} ago,{' '}
          {last.speaker === 'person' ? 'person' : entryAgentName(last.agent)}:{' '}
          <span className={styles.text}>{last.text}</span>
        </RowMeta>
      ) : (
        <RowMeta>No activity is recorded yet.</RowMeta>
      )}
    </div>
  );
}

/** The counts `cli-logs` prints under its records, in its words. */
function countsText(noProject: number, skipped: NonNullable<Detail['logs']['skipped']>): string {
  const { missing, malformed, partial } = skipped;
  const names = missing.length > 0 ? ` (${missing.join(', ')})` : '';
  return (
    `${noProject} record(s) left out because they name no project; ` +
    `skipped: ${missing.length} source(s) with no file${names}, ` +
    `${malformed} malformed line(s), ${partial} half-written last line(s)`
  );
}

function Conversation({
  api,
  project,
  runId,
  agentId,
}: {
  api: ViewProps['api'];
  project: string;
  runId: string;
  agentId: string | undefined;
}) {
  const [meta, setMeta] = useState<Pick<Transcript, 'state' | 'note' | 'notices'> | null>(null);
  const paged = usePaged<Entry>(
    async (page) => {
      const r = await api.call('runs.transcript', { runId, agentId, page }, project);
      if (!r.ok) throw refused(r.reason);
      if (!('state' in r)) throw new Error('the service answered with no page');
      setMeta(r);
      return { items: r.entries, next: r.next ?? null };
    },
    [api, project, runId, agentId],
  );
  const missing = meta && meta.state !== 'ok' ? MISSING[meta.state] : null;
  return (
    <>
      {meta && <Notice>{meta.note}</Notice>}
      {meta?.notices.map((n) => (
        <Notice key={n}>{n}</Notice>
      ))}
      {missing ? (
        <EmptyState>{missing}</EmptyState>
      ) : (
        <PagedBody paged={paged} what="the conversation" empty="This run has no entries.">
          {(entries) => (
            <List aria-label="Conversation">
              {entries.map((e, i) => (
                <EntryRow key={i} api={api} project={project} runId={runId} entry={e} />
              ))}
            </List>
          )}
        </PagedBody>
      )}
    </>
  );
}

function EntryRow({
  api,
  project,
  runId,
  entry,
}: {
  api: ViewProps['api'];
  project: string;
  runId: string;
  entry: Entry;
}) {
  const [open, setOpen] = useState(false);
  const who = entry.speaker === 'person' ? 'person' : entryAgentName(entry.agent);
  return (
    <ListRow
      data-testid="entry"
      detail={
        open && entry.id ? (
          <CallDetail api={api} project={project} runId={runId} id={entry.id} />
        ) : undefined
      }
    >
      <div className={styles.entry} data-nav tabIndex={-1}>
        <span className={styles.time} title={entry.time}>
          {timeOf(entry.time, clock())}
        </span>
        <span className={styles.who}>{who}</span>
        <span className={styles.text}>{entry.text}</span>
      </div>
      {entry.id && (
        <Button
          variant="ghost"
          aria-expanded={open}
          aria-label={`More of the ${who} call at ${timeOf(entry.time, clock())}`}
          onClick={() => setOpen(!open)}
        >
          More
        </Button>
      )}
    </ListRow>
  );
}

function CallDetail({
  api,
  project,
  runId,
  id,
}: {
  api: ViewProps['api'];
  project: string;
  runId: string;
  id: string;
}) {
  const loaded = useLoaded<Call>(async () => {
    const r = await api.call('runs.transcript', { runId, entry: id }, project);
    if (!r.ok) throw refused(r.reason);
    if (!('call' in r)) throw new Error('the service answered with no call');
    return r.call;
  }, [api, project, runId, id]);
  return (
    <LoadedBody loaded={loaded} what="the call">
      {(call) => (
        <>
          <RowMeta>
            {call.tool}
            {call.isError ? ' (failed)' : ''}
          </RowMeta>
          {call.notices.map((n) => (
            <Notice key={n}>{n}</Notice>
          ))}
          <CodeBlock aria-label="Input">
            {typeof call.input === 'string' ? call.input : JSON.stringify(call.input, null, 2)}
          </CodeBlock>
          {call.output === undefined ? (
            <EmptyState>The transcript holds no result for this call.</EmptyState>
          ) : (
            <CodeBlock aria-label="Output">{call.output}</CodeBlock>
          )}
        </>
      )}
    </LoadedBody>
  );
}
