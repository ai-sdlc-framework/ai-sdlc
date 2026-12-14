import { useState } from 'react';
import {
  Button,
  EmptyState,
  ErrorState,
  KeyValueList,
  List,
  ListRow,
  RowId,
  RowMeta,
  StateBadge,
  StatusBadge,
} from '../design/index.js';
import { ageOf } from '../age.js';
import { AnswerForm } from './AnswerForm.js';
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
export const str = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 ? v : null;
export const rec = (v: unknown): Rec => (typeof v === 'object' && v !== null ? (v as Rec) : {});

/** When a decision was opened; the record keeps it in one of a few places. */
export function openedAt(decision: {
  metadata?: unknown;
  spec?: unknown;
  status?: unknown;
}): string | undefined {
  const m = rec(decision.metadata);
  const s = rec(decision.status);
  return (
    str(m.createdAt) ??
    str(m.creationTimestamp) ??
    str(s.openedAt) ??
    str(rec(decision.spec).createdAt) ??
    undefined
  );
}

/**
 * The reason the decision record carries for its recommendation: the rationale of the Stage C
 * recommendation when it names the recommended option. Null when the record has none.
 */
export function recommendationReason(
  decision: { status?: unknown },
  recommendedId: string | undefined,
): string | null {
  if (!recommendedId) return null;
  const stageC = rec(rec(rec(decision.status).evaluation).stageC);
  const recommendation = rec(stageC.recommendation);
  return str(recommendation.optionId) === recommendedId ? str(recommendation.rationale) : null;
}

/** A claim's source as `file:line` plus its quote; any other shape as `key: value` pairs. */
export function sourceParts(source: unknown): { where: string; quote: string | null } {
  if (source === null || source === undefined) return { where: 'none', quote: null };
  if (typeof source === 'string') return { where: source, quote: null };
  const o = rec(source);
  const file = str(o.file) ?? str(o.path) ?? str(o.url);
  const line = typeof o.line === 'number' || str(o.line) ? String(o.line) : null;
  const quote = str(o.quote) ?? str(o.text) ?? str(o.excerpt);
  if (file) return { where: line ? `${file}:${line}` : file, quote };
  const pairs = Object.entries(o)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(', ');
  return { where: pairs || 'none', quote };
}

type Ev = ReturnType<typeof useEvidence>;

function useEvidence({ api, project, id }: ViewProps & { id: string }) {
  return useLoaded(
    () => api.call('decisions.evidence', { decisionId: id }, project),
    [api, project, id],
  );
}

function Verdict({ ev }: { ev: Ev }) {
  if (ev.kind !== 'ready') return <RowMeta>reading</RowMeta>;
  const v = ev.value;
  if (v.status === 'ledger')
    return v.ok ? (
      <StatusBadge status="done">passed</StatusBadge>
    ) : (
      <StatusBadge status="failed">failed</StatusBadge>
    );
  if (v.status === 'malformed') return <StatusBadge status="failed">malformed</StatusBadge>;
  return <StateBadge word="no ledger" />;
}

function Evidence({ id, ev }: { id: string; ev: Ev }) {
  return (
    <LoadedBody loaded={ev} what={`the evidence of ${id}`}>
      {(v) => {
        if (v.status === 'no-ledger')
          return <EmptyState>No evidence ledger is recorded.</EmptyState>;
        if (v.status === 'malformed') {
          return (
            <ErrorState>
              The evidence ledger of {id} is malformed: {v.message}
            </ErrorState>
          );
        }
        return (
          <div>
            <p data-testid={`evidence-result-${id}`}>
              Evidence check: {v.ok ? 'passed' : 'failed'}
              {v.researchedBy ? `, researched by ${v.researchedBy}` : ''}
            </p>
            <List aria-label={`Evidence ledger of ${id}`}>
              {v.claims.map((c) => {
                const src = sourceParts(c.source);
                return (
                  <ListRow key={c.id}>
                    <RowId>{c.id}</RowId>
                    <span>
                      {c.kind || 'entry'} ({c.result}): {c.claim}
                    </span>
                    <RowMeta>
                      <code>{src.where}</code>
                    </RowMeta>
                    {src.quote && <SafeText text={`"${src.quote}"`} />}
                    {c.failure && <SafeText text={`Failure: ${c.failure}`} />}
                  </ListRow>
                );
              })}
            </List>
          </div>
        );
      }}
    </LoadedBody>
  );
}

function DecisionDetail({ api, project, id }: ViewProps & { id: string }) {
  const loaded = useLoaded(
    () => api.call('decisions.show', { decisionId: id }, project),
    [api, project, id],
  );
  const ev = useEvidence({ api, project, id });
  return (
    <LoadedBody loaded={loaded} what={`decision ${id}`}>
      {(shown) => {
        if (!shown.found) return <EmptyState>The decision {id} was not found.</EmptyState>;
        const spec = rec(shown.decision.spec);
        const status = rec(shown.decision.status);
        const tier = str(status.escalationTier) ?? str(rec(spec.escalation).route);
        const opened = openedAt(shown.decision);
        const age = ageOf(opened);
        return (
          <div>
            <KeyValueList
              aria-label={`Summary of ${id}`}
              items={[
                { key: 'evidence', label: 'Evidence', value: <Verdict ev={ev} /> },
                {
                  key: 'tier',
                  label: 'Routing tier',
                  value: <span data-testid={`tier-${id}`}>{tier ?? 'not routed'}</span>,
                },
                {
                  key: 'age',
                  label: 'Opened',
                  value: (
                    <span data-testid={`age-${id}`}>
                      {opened ? `${opened}${age ? ` (${age} ago)` : ''}` : 'not recorded'}
                    </span>
                  ),
                },
                {
                  key: 'recommended',
                  label: 'Recommended',
                  value: shown.recommendedOptionId ? (
                    <RowId>{shown.recommendedOptionId}</RowId>
                  ) : (
                    'none'
                  ),
                },
              ]}
            />
            {str(spec.body) && <SafeText text={str(spec.body)!} label={`Body of ${id}`} />}
            <h3>Answer</h3>
            {status.lifecycle !== 'open' && !str(status.answeredOptionId) ? (
              <EmptyState>
                This decision is {String(status.lifecycle)}; it takes no answer.
              </EmptyState>
            ) : (
              <AnswerForm
                api={api}
                project={project}
                id={id}
                options={shown.options.map((o, i) => ({
                  id: str(rec(o).id) ?? String(i),
                  description: str(rec(o).description) ?? '',
                }))}
                recommendedId={shown.recommendedOptionId}
                recommendationReason={recommendationReason(
                  shown.decision,
                  shown.recommendedOptionId,
                )}
                evidence={ev}
                answered={
                  status.lifecycle !== 'open' && str(status.answeredOptionId)
                    ? { optionId: str(status.answeredOptionId)!, at: str(status.answeredAt) }
                    : null
                }
              />
            )}
            <h3>Evidence ledger</h3>
            <Evidence id={id} ev={ev} />
          </div>
        );
      }}
    </LoadedBody>
  );
}

export function DecisionsView(props: ViewProps) {
  const { api, project } = props;
  const version = useRefreshOn(api, project, ['decisions']);
  const [open, setOpen] = useState<string | null>(props.focusId ?? null);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call('decisions.list', { cursor, limit: PAGE_SIZE }, project);
      return { items: r.items, next: r.nextCursor, total: r.total };
    },
    [api, project],
    version,
  );
  return (
    <PagedBody paged={paged} what="decisions" empty="There are no decisions.">
      {(items) => {
        const isOpen = (d: (typeof items)[number]) => d.status.lifecycle === 'open';
        const groups = [
          { name: 'Open', items: items.filter(isOpen) },
          { name: 'Answered', items: items.filter((d) => !isOpen(d)) },
        ];
        return (
          <>
            {groups.map((g) => (
              <section key={g.name} aria-label={`${g.name} decisions`}>
                <h3>
                  {g.name} ({g.items.length})
                </h3>
                {g.items.length === 0 ? (
                  <EmptyState>None.</EmptyState>
                ) : (
                  <List aria-label={`${g.name} decisions list`}>
                    {g.items.map((d) => {
                      const id = d.metadata.id;
                      const age = ageOf(openedAt(d));
                      return (
                        <ListRow
                          key={id}
                          data-lifecycle={d.status.lifecycle}
                          detail={
                            open === id && <DecisionDetail api={api} project={project} id={id} />
                          }
                        >
                          <RowId>{id}</RowId>
                          <StateBadge word={d.status.lifecycle} />
                          <span>{str(rec(d.spec).summary) ?? '(no summary)'}</span>
                          {age && <RowMeta>{age}</RowMeta>}
                          <Button
                            variant="ghost"
                            data-nav
                            aria-expanded={open === id}
                            onClick={() => setOpen(open === id ? null : id)}
                          >
                            {open === id ? 'Hide' : 'Show'} {id}
                          </Button>
                        </ListRow>
                      );
                    })}
                  </List>
                )}
              </section>
            ))}
          </>
        );
      }}
    </PagedBody>
  );
}
