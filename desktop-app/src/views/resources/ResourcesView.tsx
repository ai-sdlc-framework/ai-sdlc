/**
 * What the machine does for ai-sdlc (AISDLC-1737): the newest sample against its limits, who uses
 * it, its history and the configured limits. It shows the whole machine and changes nothing.
 */
import { useState, type ReactNode } from 'react';
import {
  ControlTransportError,
  RESOURCE_SPANS,
  type ResourceSpan,
} from '@ai-sdlc/control-contract';
import {
  Button,
  ButtonGroup,
  Card,
  CodeBlock,
  EmptyState,
  ErrorState,
  KeyValueList,
  LoadingState,
  Notice,
  RowId,
  RowMeta,
  Table,
} from '../../design/index.js';
import { isMac } from '../../keys/bindings.js';
import { DOWNLOAD_HINT, INSTALL_HINT, NOT_CONNECTED, type ViewApi } from '../../service.js';
import type { ViewProps } from '../use-view.js';
import {
  fmt,
  fmtAge,
  fmtCurrent,
  fmtMb,
  fmtValue,
  holdSentences,
  parseSample,
  series,
  sortRows,
  SPAN_NAMES,
  STALE_AFTER_MS,
  usageRows,
  type LimitRow,
  type PointField,
  type ProjectLimits,
  type ResourceRead,
  type Sample,
  type Sort,
  type SortColumn,
  type UsageRow,
} from './model.js';
import { ResourceChart, type ChartLimit } from './ResourceChart.js';
import { useNow, usePolled } from './usePolled.js';
import styles from './ResourcesView.module.css';

export const RESOURCES_POLL_MS = 10_000;
/** A span the service reads from its log files is read less often. */
export const LONG_SPAN_POLL_MS = 60_000;

/** The limits and the queue of every available project. */
async function readProjectLimits(api: ViewApi, project: string): Promise<ProjectLimits[]> {
  const { projects } = await api.call('projects.list', {}, project);
  return Promise.all(
    projects
      .filter((p) => p.available)
      .map(async ({ id, root }) => {
        const [limits, board] = await Promise.allSettled([
          api.call('resources.limits', {}, id),
          api.call('hierarchy.boardCounts', {}, id),
        ]);
        return {
          project: id,
          root,
          rows: limits.status === 'fulfilled' ? limits.value.rows : null,
          queued: board.status === 'fulfilled' ? board.value.queued : null,
        };
      }),
  );
}

const unreachable = (e: Error): boolean =>
  e instanceof ControlTransportError || e.message === NOT_CONNECTED;

function Failure({ error, what }: { error: Error; what: string }) {
  if (!unreachable(error)) {
    return (
      <ErrorState role="status">
        Could not read {what}: {error.message}
      </ErrorState>
    );
  }
  return (
    <div>
      <ErrorState>
        The control service is not running. {DOWNLOAD_HINT}. From a checkout, run:
      </ErrorState>
      <CodeBlock>{INSTALL_HINT}</CodeBlock>
    </div>
  );
}

// ── Now ──────────────────────────────────────────────────────────────────────

const rowOf = (limits: ProjectLimits[] | null, name: string): LimitRow | undefined =>
  limits?.flatMap((p) => p.rows ?? []).find((r) => r.name === name);

/** The machine's limits are the same for every project, so the first that was read speaks. */
function hostLimits(sample: Sample, limits: ProjectLimits[] | null) {
  const cores = rowOf(limits, 'load against cores')?.value;
  const floor = rowOf(limits, 'available memory floor')?.value;
  return {
    cores: typeof cores === 'number' ? cores : sample.host.cores,
    floorMb: typeof floor === 'number' ? floor / 1024 ** 2 : null,
  };
}

function Value(props: { value: string; limit?: string; over?: boolean }) {
  return (
    <>
      <span className={styles.figure}>{props.value}</span>{' '}
      <RowMeta>{props.limit ?? 'no limit'}</RowMeta>
      {props.over && (
        <>
          {' '}
          <strong className={styles.over}>
            <span aria-hidden="true">! </span>limit reached
          </strong>
        </>
      )}
    </>
  );
}

function nowItems(sample: Sample, limits: ProjectLimits[] | null) {
  const { host } = sample;
  const { cores, floorMb } = hostLimits(sample, limits);
  const load = host.load[0];
  const free = sample.projects.flatMap((p) =>
    p.freeGb === null ? [] : [{ label: p.label, gb: p.freeGb }],
  );
  const least = free.sort((a, b) => a.gb - b.gb)[0];
  const unknown = <Value value="not measured" />;
  const item = (key: string, label: string, value: ReactNode) => ({ key, label, value });
  return [
    item(
      'cpu',
      'CPU',
      host.cpu === null ? unknown : <Value value={`${fmt(host.cpu)}% of all cores`} />,
    ),
    item(
      'load',
      'Load',
      load === undefined ? (
        // Windows has no load average.
        <Value value="not available" />
      ) : (
        <Value
          value={host.load.map(fmt).join(', ')}
          limit={cores === null ? undefined : `limit ${fmt(cores)} (cores), 1, 5 and 15 minutes`}
          over={cores !== null && load >= cores}
        />
      ),
    ),
    item(
      'memory',
      'Memory',
      host.memMb === null || host.availMb === null ? (
        unknown
      ) : (
        <Value
          value={`${fmtMb(host.memMb - host.availMb)} used of ${fmtMb(host.memMb)}, ${fmtMb(host.availMb)} available`}
          limit={floorMb === null ? undefined : `limit: ${fmtMb(floorMb)} available or more`}
          over={floorMb !== null && host.availMb < floorMb}
        />
      ),
    ),
    item('swap', 'Swap', host.swapMb === null ? unknown : <Value value={fmtMb(host.swapMb)} />),
    item(
      'disk',
      'Disk free',
      least ? <Value value={`${fmt(least.gb)} GB (${least.label})`} /> : unknown,
    ),
    item('procs', 'Processes', host.procs === null ? unknown : <Value value={fmt(host.procs)} />),
    item(
      'launch',
      'Launches per second',
      sample.launchPerSec === null ? unknown : <Value value={fmt(sample.launchPerSec)} />,
    ),
  ];
}

function Holds({ limits }: { limits: ProjectLimits[] | null }) {
  if (!limits) return <LoadingState>Loading the limits.</LoadingState>;
  const sentences = holdSentences(limits);
  return (
    <div role="status" aria-label="Held work">
      {sentences.length === 0 ? (
        <p>No limit is holding work.</p>
      ) : (
        sentences.map((s) => (
          <p key={s} className={styles.hold}>
            <span aria-hidden="true">! </span>
            {s}
          </p>
        ))
      )}
    </div>
  );
}

// ── Who is using it ──────────────────────────────────────────────────────────

const COLUMNS: [SortColumn, string][] = [
  ['name', 'Who'],
  ['cpu', 'CPU %'],
  ['rssMb', 'Memory'],
  ['procs', 'Processes'],
];

function Usage({ sample }: { sample: Sample }) {
  const [sort, setSort] = useState<Sort>({ column: 'cpu', ascending: false });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (!sample.total) {
    return (
      <ErrorState role="status">
        The last sample did not list the processes{sample.error ? `: ${sample.error}` : ''}.
      </ErrorState>
    );
  }
  const other = `Everything else on this ${isMac() ? 'Mac' : 'computer'}`;
  const rows = sortRows(usageRows(sample, other), sort);
  const [cpu, rssMb, procs] = sample.total;
  const toggle = (key: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const cells = (r: { cpu: number; rssMb: number; procs: number }) => (
    <>
      <td className={styles.number}>{fmt(r.cpu)}</td>
      <td className={styles.number}>{fmtMb(r.rssMb)}</td>
      <td className={styles.number}>{r.procs}</td>
    </>
  );
  const line = (r: UsageRow, child: boolean) => (
    <tr key={r.key}>
      <th scope="row" className={child ? styles.child : styles.name}>
        {r.children.length > 0 ? (
          <Button
            variant="ghost"
            data-nav
            aria-expanded={open.has(r.key)}
            onClick={() => toggle(r.key)}
          >
            <span aria-hidden="true">{open.has(r.key) ? '▾' : '▸'}</span>
            {r.name}
          </Button>
        ) : (
          r.name
        )}
      </th>
      {cells(r)}
    </tr>
  );
  return (
    <>
      <Table aria-label="Use by project">
        <thead>
          <tr>
            {COLUMNS.map(([column, label]) => {
              const sorted = sort.column === column;
              return (
                <th
                  key={column}
                  aria-sort={sorted ? (sort.ascending ? 'ascending' : 'descending') : undefined}
                  className={column === 'name' ? undefined : styles.number}
                >
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setSort({
                        column,
                        // A first press gives names from A and numbers from the largest.
                        ascending: sorted ? !sort.ascending : column === 'name',
                      })
                    }
                  >
                    {label}
                    <span aria-hidden="true">{sorted ? (sort.ascending ? '↑' : '↓') : ''}</span>
                  </Button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.flatMap((r) => [
            line(r, false),
            ...(open.has(r.key) ? r.children.map((c) => line(c, true)) : []),
          ])}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={styles.name}>
              All processes
            </th>
            {cells({ cpu, rssMb, procs })}
          </tr>
        </tfoot>
      </Table>
      <p className={styles.muted}>
        CPU is the share of all cores since the previous sample. A process that started and ended
        between two samples is in no row. Memory is resident memory, so shared pages are counted in
        each process that holds them.
      </p>
    </>
  );
}

// ── History and limits ───────────────────────────────────────────────────────

interface ChartSpec {
  title: string;
  field: PointField;
  unit: string;
  /** Turns a value of the sample record into the unit of the chart. */
  scale: number;
  limit?: (l: { cores: number | null; usableMb: number | null }) => ChartLimit | null;
}

const CHARTS: ChartSpec[] = [
  { title: 'CPU', field: 'cpu', unit: '%', scale: 1 },
  {
    title: 'Load',
    field: 'load',
    unit: '',
    scale: 1,
    limit: ({ cores }) => (cores === null ? null : { value: cores, words: `limit ${fmt(cores)}` }),
  },
  {
    title: 'Memory used',
    field: 'usedMb',
    unit: ' GB',
    scale: 1 / 1024,
    limit: ({ usableMb }) =>
      usableMb === null
        ? null
        : { value: usableMb / 1024, words: `limit ${fmt(usableMb / 1024)} GB` },
  },
  { title: 'Swap used', field: 'swapMb', unit: ' GB', scale: 1 / 1024 },
  { title: 'Disk free', field: 'diskFreeGb', unit: ' GB', scale: 1 },
  { title: 'Processes', field: 'procs', unit: '', scale: 1 },
  { title: 'Launches per second', field: 'launchPerSec', unit: '', scale: 1 },
];

function History(props: {
  span: ResourceSpan;
  setSpan: (s: ResourceSpan) => void;
  read: ResourceRead | null;
  error: Error | null;
  sample: Sample | null;
  limits: ProjectLimits[] | null;
  to: number;
}) {
  const { span, read, error, sample, to } = props;
  const host = sample ? hostLimits(sample, props.limits) : { cores: null, floorMb: null };
  const memMb = sample?.host.memMb ?? null;
  const usableMb = memMb === null || host.floorMb === null ? null : memMb - host.floorMb;
  return (
    <>
      <ButtonGroup label="Time span of the charts">
        {RESOURCE_SPANS.map((s) => (
          <Button
            key={s}
            variant="ghost"
            aria-pressed={s === span}
            onClick={() => props.setSpan(s)}
          >
            {SPAN_NAMES[s]}
          </Button>
        ))}
      </ButtonGroup>
      {error && <Failure error={error} what="the history" />}
      {!read ? (
        !error && <LoadingState>Loading the history.</LoadingState>
      ) : (
        <div className={styles.charts}>
          {CHARTS.map((c) => {
            const data = series(read.points, c.field, span, to);
            const scaled = {
              from: data.from,
              gaps: data.gaps,
              values: data.values.map((v) => v * c.scale),
              segments: data.segments.map((s) =>
                s.map(([t, v]): [number, number] => [t, v * c.scale]),
              ),
            };
            return (
              <ResourceChart
                key={c.field}
                title={c.title}
                unit={c.unit}
                span={span}
                to={to}
                data={scaled}
                limit={c.limit?.({ cores: host.cores, usableMb }) ?? null}
              />
            );
          })}
        </div>
      )}
    </>
  );
}

function Limits({ limits, project }: { limits: ProjectLimits[] | null; project: string }) {
  const [chosen, setChosen] = useState(project);
  if (!limits) return <LoadingState>Loading the limits.</LoadingState>;
  const of = limits.find((p) => p.project === chosen) ?? limits[0];
  if (!of) return <EmptyState>No project is available.</EmptyState>;
  return (
    <>
      {limits.length > 1 && (
        <ButtonGroup label="Project of the limits">
          {limits.map((p) => (
            <Button
              key={p.project}
              variant="ghost"
              aria-pressed={p.project === of.project}
              onClick={() => setChosen(p.project)}
            >
              {p.project}
            </Button>
          ))}
        </ButtonGroup>
      )}
      {!of.rows ? (
        <ErrorState role="status">Could not read the limits of {of.project}.</ErrorState>
      ) : (
        <div role="region" tabIndex={0} aria-label="Limits table" className={styles.scroll}>
          <Table aria-label={`Limits of ${of.project}`}>
            <thead>
              <tr>
                <th>Limit</th>
                <th>Value</th>
                <th>Current use</th>
                <th>Default</th>
                <th>Set in</th>
                <th>When reached</th>
              </tr>
            </thead>
            <tbody>
              {of.rows.map((r) => (
                <tr key={r.name}>
                  <th scope="row" className={styles.name}>
                    <RowId>{r.name}</RowId>
                  </th>
                  <td>{fmtValue(r.value, r.unit)}</td>
                  <td>{fmtCurrent(r)}</td>
                  <td>{fmtValue(r.default, r.unit)}</td>
                  <td className={styles.wrap}>
                    {r.source}: {r.sourceName.replace(`${of.root}/`, '')}
                  </td>
                  <td className={styles.wrap}>
                    {r.whenReached}
                    {r.limitedBy && <RowMeta> Set by {r.limitedBy}.</RowMeta>}
                    {r.detail && <RowMeta> ({r.detail})</RowMeta>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      <p className={styles.muted}>
        Values from the environment are those of the control service. No control here changes a
        limit.
      </p>
    </>
  );
}

// ── The view ─────────────────────────────────────────────────────────────────

export function ResourcesView({ api, project }: ViewProps) {
  const [span, setSpan] = useState<ResourceSpan>('1h');
  const at = useNow(1000);
  const hour = usePolled(
    () => api.call('resources.read', { span: '1h' }, project),
    RESOURCES_POLL_MS,
    project,
  );
  const long = usePolled(
    () => (span === '1h' ? Promise.resolve(null) : api.call('resources.read', { span }, project)),
    LONG_SPAN_POLL_MS,
    `${project} ${span}`,
  );
  const limits = usePolled(() => readProjectLimits(api, project), RESOURCES_POLL_MS, project);

  const newest = hour.value?.newest ?? null;
  const sample = newest ? parseSample(newest.sample) : null;
  const age = newest ? at - Date.parse(newest.ts) : null;
  const old = age !== null && age > STALE_AFTER_MS;
  // Numbers kept from an earlier read are never shown as live.
  const live = !old && !hour.error;
  const heldNow = limits.error ? null : limits.value;

  return (
    <div className={styles.view}>
      <Card title="Now" aria-label="Now">
        {hour.error && <Failure error={hour.error} what="the resources" />}
        {limits.error && !hour.error && <Failure error={limits.error} what="the limits" />}
        {!hour.value && !hour.error && <LoadingState>Loading the resources.</LoadingState>}
        {hour.value && !newest && <EmptyState>The service has taken no sample yet.</EmptyState>}
        {sample && age !== null && (
          <>
            {!live && (
              <Notice>
                <strong>Not live.</strong> These values are {fmtAge(age)} old.
              </Notice>
            )}
            {live && <Holds limits={heldNow} />}
            <KeyValueList
              aria-label={live ? 'Live values' : `Values ${fmtAge(age)} old`}
              items={nowItems(sample, limits.value)}
            />
          </>
        )}
      </Card>
      <Card title="Who is using it" aria-label="Who is using it">
        {sample && !live && age !== null && <Notice>Not live: {fmtAge(age)} old.</Notice>}
        {sample ? <Usage sample={sample} /> : <EmptyState>No sample to show.</EmptyState>}
      </Card>
      <Card title="History" aria-label="History">
        <History
          span={span}
          setSpan={setSpan}
          read={span === '1h' ? hour.value : long.value}
          error={span === '1h' ? null : long.error}
          sample={sample}
          limits={limits.value}
          to={at}
        />
      </Card>
      <Card title="Limits" aria-label="Limits">
        {limits.value && limits.error && (
          <Notice>Not live: the last read of the limits failed.</Notice>
        )}
        <Limits limits={limits.value} project={project} />
      </Card>
    </div>
  );
}
