import type { CallResponse } from '@ai-sdlc/control-contract';
import { RowId, StateBadge } from '../design/index.js';
import { useNavigate } from '../nav.js';
import type { ViewApi } from '../service.js';
import { DrillDown, type HeldInfo } from './DrillDown.js';
import { Markdown } from './Markdown.js';
import styles from './TaskDetail.module.css';
import { useLoaded, useRefreshOn } from './use-view.js';

type Task = NonNullable<CallResponse<'backlog.show'>['task']>;

const MAX_DEPS = 20;

/** The plan a task carries: the `rfc-NNNN` label as an RFC id. */
export function planIdOf(labels: readonly string[]): string | null {
  const m = labels.map((l) => /^rfc-(\d+)$/i.exec(l)).find((x) => x !== null && x !== undefined);
  return m ? `RFC-${m[1]}` : null;
}

const dayOf = (d: string) => d.slice(0, 10);

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.cell}>
      <dt className={styles.label}>{label}</dt>
      <dd className={styles.value}>{children}</dd>
    </div>
  );
}

function Metadata({
  api,
  project,
  task,
  pr,
}: {
  api: ViewApi;
  project: string;
  task: Task;
  pr: string;
}) {
  const navigate = useNavigate();
  const from = { focusId: task.id, label: `${task.id} ${task.title}` };
  const planId = planIdOf(task.labels);
  const deps = task.dependencies.slice(0, MAX_DEPS);
  const plan = useLoaded(
    async () => (planId ? await api.call('rfcs.detail', { id: planId }, project) : null),
    [api, project, planId],
  );
  const depStatus = useLoaded(
    () =>
      Promise.all(
        deps.map(async (id) => {
          const r = await api.call('backlog.show', { taskId: id }, project);
          return [id, r.task?.status ?? ''] as const;
        }),
      ),
    [api, project, deps.join(',')],
  );
  const statusOfDep = new Map(depStatus.kind === 'ready' ? depStatus.value : []);
  const planTitle = plan.kind === 'ready' && plan.value && plan.value.ok ? plan.value.title : null;
  const parent = task.parent_task_id ?? task.parentTaskId;
  const refs = task.references ?? [];
  const external = task.permittedExternalPaths ?? [];
  const dates = [
    ['created', task.created_date],
    ['updated', task.updated_date],
    ['completed', task.completed_date],
  ].filter((d): d is [string, string] => d[1] !== undefined);
  return (
    <>
      <dl className={styles.grid} aria-label="Properties">
        <Cell label="Status">{task.status}</Cell>
        <Cell label="Priority">{task.priority || 'none'}</Cell>
        <Cell label="Pull request">{pr}</Cell>
        <Cell label="Dispatch">{task.dispatchable === false ? 'human only' : 'automatic'}</Cell>
        <Cell label="Plan">
          {planId ? (
            <button
              type="button"
              data-nav
              className={styles.link}
              aria-label={`Open plan ${planId}`}
              onClick={() => navigate({ entry: 'Plans', focusId: planId }, from)}
            >
              {planId}
              {planTitle ? ` ${planTitle}` : ''}
            </button>
          ) : (
            'none'
          )}
        </Cell>
        <Cell label="Depends on">
          {deps.length === 0 ? (
            'none'
          ) : (
            <ul className={styles.deps} aria-label="Depends on">
              {deps.map((id) => (
                <li key={id}>
                  <button
                    type="button"
                    data-nav
                    className={styles.link}
                    aria-label={`Open ${id}`}
                    onClick={() => navigate({ entry: 'Tasks', focusId: id }, from)}
                  >
                    {id}
                  </button>{' '}
                  <StateBadge word={statusOfDep.get(id) || null}>
                    <span className="visually-hidden">{statusOfDep.get(id) || 'unknown'}</span>
                  </StateBadge>
                </li>
              ))}
            </ul>
          )}
        </Cell>
        <Cell label="Assignee">
          {task.assignee && task.assignee.length > 0 ? task.assignee.join(', ') : 'unassigned'}
        </Cell>
        {parent && (
          <Cell label="Parent task">
            <button
              type="button"
              data-nav
              className={styles.link}
              aria-label={`Open ${parent}`}
              onClick={() => navigate({ entry: 'Tasks', focusId: parent }, from)}
            >
              {parent}
            </button>
          </Cell>
        )}
        {task.milestone && <Cell label="Milestone">{task.milestone}</Cell>}
      </dl>
      <div className={styles.footer} aria-label="More about this task">
        {task.labels.length > 0 && (
          <ul className={styles.chips} aria-label="Labels">
            {task.labels.map((l) => (
              <li key={l} className={styles.chip}>
                {l}
              </li>
            ))}
          </ul>
        )}
        {dates.map(([k, v]) => (
          <span key={k}>
            {k} {dayOf(v)}
          </span>
        ))}
        {task.drift_status && <span>drift {task.drift_status}</span>}
        {(refs.length > 0 || external.length > 0) && (
          <details className={styles.refs}>
            <summary>
              {refs.length} {refs.length === 1 ? 'reference' : 'references'}
              {external.length > 0 ? `, may write to ${external.length}` : ''}
            </summary>
            {refs.length > 0 && (
              <ul className={styles.refsList} aria-label="References">
                {refs.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
            {external.length > 0 && (
              <>
                <span>may write to</span>
                <ul className={styles.refsList} aria-label="May write to">
                  {external.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </>
            )}
          </details>
        )}
      </div>
    </>
  );
}

function Criteria({
  items,
}: {
  items: NonNullable<NonNullable<Task['sections']>[number]['criteria']>;
}) {
  const met = items.filter((c) => c.checked).length;
  return (
    <>
      <h4 className={styles.sectionHeading}>
        Acceptance criteria{' '}
        <span className={styles.short}>
          {met} of {items.length} met
        </span>
      </h4>
      <ul className={styles.criteria} aria-label="Acceptance criteria">
        {items.map((c) => (
          <li key={c.number} className={styles.criterion}>
            <input
              type="checkbox"
              className={styles.checkbox}
              checked={c.checked}
              readOnly
              aria-readonly="true"
              aria-label={`#${c.number} ${c.text}`}
            />
            <span className={styles.num}>#{c.number}</span>
            <span>{c.text}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** One task as its file states it: header, properties, notice, then every body section. */
export function TaskDetail({
  api,
  project,
  taskId,
  state,
  age,
  pr,
  drill,
}: {
  api: ViewApi;
  project: string;
  taskId: string;
  /** Set for a failed or held item: adds the drill-down after the task's own sections. */
  drill?: { held?: HeldInfo };
  /** The board's short state word, when the board lists the task. */
  state?: string;
  age?: string | null;
  pr: string;
}) {
  const version = useRefreshOn(api, project, ['board']);
  const loaded = useLoaded(
    () => api.call('backlog.show', { taskId }, project),
    [api, project, taskId, version],
  );
  if (loaded.kind === 'loading') return <p role="status">Loading {taskId}</p>;
  if (loaded.kind === 'failed')
    return (
      <p role="status">
        Could not load {taskId}: {loaded.message}
      </p>
    );
  const task = loaded.value.task;
  if (!task) return <p role="status">{taskId} is not in the backlog</p>;
  const blocked = task.blocked?.reason;
  const human = task.dispatchable === false;
  return (
    <article className={styles.article} aria-label={`Task ${task.id}`}>
      <div className={styles.header}>
        <RowId>{task.id}</RowId>
        <StateBadge word={task.status} />
        <h3 className={styles.title}>{task.title}</h3>
        {state && <span className={styles.short}>{state}</span>}
        {age && <span className={styles.short}>{age}</span>}
      </div>
      <Metadata api={api} project={project} task={task} pr={pr} />
      {(blocked || human) && (
        <div className={styles.notice} role="note">
          {blocked && <p>Blocked. {blocked}</p>}
          {human && (
            <p>Human only{task.dispatchableReason ? `: ${task.dispatchableReason}` : '.'}</p>
          )}
        </div>
      )}
      {(task.sections ?? []).map((s, i) =>
        s.criteria ? (
          <Criteria key={`${i}-${s.heading}`} items={s.criteria} />
        ) : (
          <section key={`${i}-${s.heading}`} aria-label={s.heading}>
            <h4 className={styles.sectionHeading}>{s.heading}</h4>
            <Markdown text={s.markdown} />
          </section>
        ),
      )}
      {task.sectionsTruncated && <p className={styles.short}>The text is cut to its size limit.</p>}
      {drill && (
        <DrillDown key={task.id} api={api} project={project} taskId={task.id} held={drill.held} />
      )}
    </article>
  );
}
