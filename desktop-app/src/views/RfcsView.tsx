import { useState } from 'react';
import { Button, List, ListRow, RowId, StateBadge } from '../design/index.js';
import { useNavigate } from '../nav.js';
import { SafeText } from './SafeText.js';
import {
  PAGE_SIZE,
  PagedBody,
  TEXT_BYTES,
  offsetCursor,
  offsetOf,
  useLoaded,
  useRefreshOn,
  usePaged,
  type ViewProps,
} from './use-view.js';

/** The template is not an RFC. */
const isTemplate = (id: string, title: string) => /^RFC-NNNN\b/i.test(`${id} ${title}`.trim());

/** The text of one RFC, a range at a time. */
function RfcText({ api, project, id }: ViewProps & { id: string }) {
  const version = useRefreshOn(api, project, ['board']);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'rfcs.show',
        { id, offset: offsetOf(cursor), maxBytes: TEXT_BYTES },
        project,
      );
      if (!r.ok) throw new Error(`${id} was not found`);
      return { items: [r.text], next: offsetCursor(r.nextOffset) };
    },
    [api, project, id],
    version,
  );
  return (
    <PagedBody paged={paged} what={id} empty="This RFC has no text.">
      {(parts) => <SafeText text={parts.join('')} label={`Text of ${id}`} />}
    </PagedBody>
  );
}

/** Stage, landed count, summary, open questions and linked tasks of one plan (AISDLC-1608). */
function PlanDetail({ api, project, id, title }: ViewProps & { id: string; title: string }) {
  const version = useRefreshOn(api, project, ['board']);
  const navigate = useNavigate();
  const loaded = useLoaded(
    () => api.call('rfcs.detail', { id }, project),
    [api, project, id, version],
  );
  if (loaded.kind === 'loading') return <p role="status">Loading {id}</p>;
  if (loaded.kind === 'failed')
    return (
      <p role="status">
        Could not load {id}: {loaded.message}
      </p>
    );
  const d = loaded.value;
  if (!d.ok) return <p role="status">{id} was not found</p>;
  return (
    <section aria-label={`Plan ${id}`}>
      <h3>
        <RowId>{d.id}</RowId> <StateBadge word={d.lifecycle} /> <span>{d.title}</span>
      </h3>
      <p>
        Stage: {d.lifecycle}. {d.landedCount} of {d.taskTotal} tasks landed.
      </p>
      {d.summary && <p>{d.summary}</p>}
      <h4>Open questions</h4>
      {d.questions.length === 0 ? (
        <p>None. Every question is resolved.</p>
      ) : (
        <List aria-label="Open questions">
          {d.questions.map((q) => (
            <ListRow key={q.id}>
              <RowId>{q.id}</RowId> <span>{q.title}</span>{' '}
              <StateBadge word={q.open ? 'open' : 'resolved'} />
            </ListRow>
          ))}
        </List>
      )}
      <h4>Tasks</h4>
      {d.tasks.length === 0 ? (
        <p>No tasks carry this plan.</p>
      ) : (
        <List aria-label="Tasks">
          {d.tasks.map((t) => (
            <ListRow key={t.id}>
              <Button
                variant="ghost"
                data-nav
                aria-label={`Open ${t.id}`}
                onClick={() =>
                  navigate(
                    { entry: 'Tasks', focusId: t.id },
                    { focusId: id, label: `${id} ${title}` },
                  )
                }
              >
                <RowId>{t.id}</RowId> <span>{t.title}</span> <StateBadge word={t.status} />
                <span className="visually-hidden">, </span>
                <span>{t.landed ? 'landed' : 'not landed'}</span>
                <span aria-hidden="true"> ›</span>
              </Button>
            </ListRow>
          ))}
        </List>
      )}
      {d.tasks.length < d.taskTotal && (
        <p>
          Showing {d.tasks.length} of {d.taskTotal} tasks.
        </p>
      )}
    </section>
  );
}

export function RfcsView({ api, project, focusId }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [open, setOpen] = useState<string | null>(focusId ?? null);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'rfcs.list',
        { offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return {
        items: r.items.filter((x) => !isTemplate(x.id, x.title)),
        next: offsetCursor(r.nextOffset),
        total: r.total,
      };
    },
    [api, project],
    version,
  );
  return (
    <PagedBody paged={paged} what="RFCs" empty="There are no RFCs.">
      {(items) => (
        <List aria-label="RFCs">
          {items.map((r) => (
            <ListRow
              key={r.id}
              selected={open === r.id}
              detail={
                open === r.id && (
                  <>
                    <PlanDetail api={api} project={project} id={r.id} title={r.title} />
                    <RfcText api={api} project={project} id={r.id} />
                  </>
                )
              }
            >
              <RowId>{r.id}</RowId> <span>{r.title}</span> <StateBadge word={r.lifecycle} />
              <span className="visually-hidden">, </span>
              <span>
                {r.openQuestions} open {r.openQuestions === 1 ? 'question' : 'questions'}
              </span>
              <Button
                variant="ghost"
                data-nav
                aria-expanded={open === r.id}
                onClick={() => setOpen(open === r.id ? null : r.id)}
              >
                {open === r.id ? 'Hide' : 'Read'} {r.id}
              </Button>
            </ListRow>
          ))}
        </List>
      )}
    </PagedBody>
  );
}
