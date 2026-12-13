import { useState } from 'react';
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

interface LedgerEntry {
  id: string;
  kind: string | null;
  claim: string;
  status: string | null;
}

/** The ledger entries a `decisions.show` answer carries, read defensively (the record is loose). */
export function ledgerEntries(shown: Rec): LedgerEntry[] {
  const entries = rec(shown.ledger).entries;
  if (!Array.isArray(entries)) return [];
  return entries.map((raw, i) => {
    const e = rec(raw);
    return {
      id: str(e.id) ?? String(i),
      kind: str(e.kind),
      claim: str(e.claim) ?? '',
      status: str(e.status),
    };
  });
}

function DecisionDetail({ api, project, id }: ViewProps & { id: string }) {
  const loaded = useLoaded(
    () => api.call('decisions.show', { decisionId: id }, project),
    [api, project, id],
  );
  return (
    <LoadedBody loaded={loaded} what={`decision ${id}`}>
      {(shown) => {
        if (!shown.found) return <p>The decision {id} was not found.</p>;
        const spec = rec(shown.decision.spec);
        const status = rec(shown.decision.status);
        const tier = str(status.escalationTier) ?? str(rec(spec.escalation).route);
        const ledger = ledgerEntries(shown as unknown as Rec);
        return (
          <div>
            {str(spec.body) && <SafeText text={str(spec.body)!} />}
            <p data-testid={`tier-${id}`}>Routing tier: {tier ?? 'not routed'}</p>
            <h4>Options</h4>
            <ul aria-label={`Options of ${id}`}>
              {shown.options.map((o, i) => {
                const oid = str(rec(o).id) ?? String(i);
                const recommended = oid === shown.recommendedOptionId;
                return (
                  <li key={oid}>
                    <strong>{oid}</strong>
                    {recommended && <em> (recommended)</em>}
                    {status.answeredOptionId === oid && <em> (answered)</em>}
                    <SafeText text={str(rec(o).description) ?? ''} />
                  </li>
                );
              })}
            </ul>
            <h4>Evidence ledger</h4>
            {ledger.length === 0 ? (
              <p>
                {shown.ledgerPath
                  ? `A ledger is recorded at ${shown.ledgerPath}; the service did not send its entries.`
                  : 'No evidence ledger is recorded.'}
              </p>
            ) : (
              <ul aria-label={`Evidence ledger of ${id}`}>
                {ledger.map((e) => (
                  <li key={e.id}>
                    [{e.id}] {e.kind ?? 'entry'} ({e.status ?? 'unchecked'}): {e.claim}
                  </li>
                ))}
              </ul>
            )}
          </div>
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
          <ul aria-label="Decisions">
            {ordered.map((d) => {
              const id = d.metadata.id;
              return (
                <li key={id} data-lifecycle={d.status.lifecycle}>
                  <strong>{id}</strong> [{d.status.lifecycle}]{' '}
                  {str(rec(d.spec).summary) ?? '(no summary)'}{' '}
                  <button
                    type="button"
                    aria-expanded={open === id}
                    onClick={() => setOpen(open === id ? null : id)}
                  >
                    {open === id ? 'Hide' : 'Show'} {id}
                  </button>
                  {open === id && <DecisionDetail api={api} project={project} id={id} />}
                </li>
              );
            })}
          </ul>
        );
      }}
    </PagedBody>
  );
}
