import { useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  List,
  ListRow,
  RowId,
  StatusBadge,
  statusOf,
} from '../design/index.js';
import { SafeText } from './SafeText.js';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  useLoaded,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

type Rec = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const rec = (v: unknown): Rec => (typeof v === 'object' && v !== null ? (v as Rec) : {});

function Evidence({ api, project, id }: ViewProps & { id: string }) {
  const loaded = useLoaded(
    () => api.call('decisions.evidence', { decisionId: id }, project),
    [api, project, id],
  );
  return (
    <LoadedBody loaded={loaded} what={`the evidence of ${id}`}>
      {(ev) => {
        if (ev.status === 'no-ledger')
          return <EmptyState>No evidence ledger is recorded.</EmptyState>;
        if (ev.status === 'malformed') {
          return (
            <ErrorState>
              The evidence ledger of {id} is malformed: {ev.message}
            </ErrorState>
          );
        }
        return (
          <div>
            <p data-testid={`evidence-result-${id}`}>
              Evidence check: {ev.ok ? 'passed' : 'failed'}
              {ev.researchedBy ? `, researched by ${ev.researchedBy}` : ''}
            </p>
            <List aria-label={`Evidence ledger of ${id}`}>
              {ev.claims.map((c) => (
                <ListRow
                  key={c.id}
                  detail={
                    <>
                      <SafeText text={`Source: ${sourceText(c.source)}`} />
                      {c.failure && <SafeText text={`Failure: ${c.failure}`} />}
                    </>
                  }
                >
                  [{c.id}] {c.kind || 'entry'} ({c.result}): {c.claim}
                </ListRow>
              ))}
            </List>
          </div>
        );
      }}
    </LoadedBody>
  );
}

function sourceText(source: unknown): string {
  if (source === null || source === undefined) return 'none';
  return typeof source === 'string' ? source : JSON.stringify(source);
}

function DecisionDetail({ api, project, id }: ViewProps & { id: string }) {
  const loaded = useLoaded(
    () => api.call('decisions.show', { decisionId: id }, project),
    [api, project, id],
  );
  return (
    <LoadedBody loaded={loaded} what={`decision ${id}`}>
      {(shown) => {
        if (!shown.found) return <EmptyState>The decision {id} was not found.</EmptyState>;
        const spec = rec(shown.decision.spec);
        const status = rec(shown.decision.status);
        const tier = str(status.escalationTier) ?? str(rec(spec.escalation).route);
        return (
          <Card>
            {str(spec.body) && <SafeText text={str(spec.body)!} />}
            <p data-testid={`tier-${id}`}>Routing tier: {tier ?? 'not routed'}</p>
            <h4>Options</h4>
            <List aria-label={`Options of ${id}`}>
              {shown.options.map((o, i) => {
                const oid = str(rec(o).id) ?? String(i);
                const recommended = oid === shown.recommendedOptionId;
                return (
                  <ListRow key={oid} detail={<SafeText text={str(rec(o).description) ?? ''} />}>
                    <RowId>{oid}</RowId>
                    {recommended && <em> (recommended)</em>}
                    {status.answeredOptionId === oid && <em> (answered)</em>}
                  </ListRow>
                );
              })}
            </List>
            <h4>Evidence ledger</h4>
            <Evidence api={api} project={project} id={id} />
          </Card>
        );
      }}
    </LoadedBody>
  );
}

export function DecisionsView(props: ViewProps) {
  const { api, project } = props;
  const version = useRefreshOn(api, project, ['decisions']);
  const [open, setOpen] = useState<string | null>(null);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call('decisions.list', { cursor, limit: PAGE_SIZE }, project);
      return { items: r.items, next: r.nextCursor, total: r.total };
    },
    [api, project, version],
  );
  return (
    <PagedBody paged={paged} what="decisions" empty="There are no decisions.">
      {(items) => {
        const isOpen = (d: (typeof items)[number]) => d.status.lifecycle === 'open';
        const ordered = [...items.filter(isOpen), ...items.filter((d) => !isOpen(d))];
        return (
          <List aria-label="Decisions">
            {ordered.map((d) => {
              const id = d.metadata.id;
              return (
                <ListRow
                  key={id}
                  data-lifecycle={d.status.lifecycle}
                  detail={open === id && <DecisionDetail api={api} project={project} id={id} />}
                >
                  <RowId>{id}</RowId>
                  <StatusBadge status={statusOf(d.status.lifecycle) ?? 'waiting'}>
                    {d.status.lifecycle}
                  </StatusBadge>
                  <span>{str(rec(d.spec).summary) ?? '(no summary)'}</span>
                  <Button
                    variant="ghost"
                    aria-expanded={open === id}
                    onClick={() => setOpen(open === id ? null : id)}
                  >
                    {open === id ? 'Hide' : 'Show'} {id}
                  </Button>
                </ListRow>
              );
            })}
          </List>
        );
      }}
    </PagedBody>
  );
}
