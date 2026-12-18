import { useRef, useState, type ReactElement } from 'react';
import {
  EmptyState,
  ErrorState,
  KeyValueList,
  RowMeta,
  Splitter,
  StateBadge,
  StatusBadge,
  Table,
  useSplitWidth,
} from '../design/index.js';
import type { CallResponse } from '@ai-sdlc/control-contract';
import { ageOf } from '../age.js';
import { AnswerForm } from './AnswerForm.js';
import { SafeText } from './SafeText.js';
import styles from './DecisionsView.module.css';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  useLoaded,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

/** The list pane's width in rem; the values match the stylesheet's default and limits. */
const SPLIT = {
  storageKey: 'ai-sdlc.split.decisions',
  property: '--split-list',
  defaultRem: 33.75,
  minRem: 15,
  restRem: 28.5,
};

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
 * The reason the decision record carries for its recommendation: the research reason when one was
 * attached (AISDLC-1661), else the rationale of the Stage C recommendation when it names the
 * recommended option. Null when the record has none.
 */
export function recommendationReason(
  decision: { status?: unknown },
  recommendedId: string | undefined,
): string | null {
  if (!recommendedId) return null;
  const researched = str(rec(decision.status).recommendationReason);
  if (researched) return researched;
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

/** The Stage C counter-arguments of a decision record, as plain strings. */
export function counterArguments(decision: { status?: unknown }): string[] {
  const list = rec(rec(rec(decision.status).evaluation).stageC).counterArguments;
  return Array.isArray(list)
    ? list.filter((c): c is string => typeof c === 'string' && c !== '')
    : [];
}

type Ev = ReturnType<typeof useEvidence>;
type Claim = Extract<CallResponse<'decisions.evidence'>, { status: 'ledger' }>['claims'][number];

function useEvidence({ api, project, id }: ViewProps & { id: string }) {
  return useLoaded(
    () => api.call('decisions.evidence', { decisionId: id }, project),
    [api, project, id],
  );
}

/** The research state of a decision in its list row: a dot and a word. */
function ResearchState({ ev }: { ev: Ev }) {
  if (ev.kind !== 'ready') return <RowMeta>reading</RowMeta>;
  const v = ev.value;
  if (v.status === 'ledger' && v.ok) return <StatusBadge status="done">researched</StatusBadge>;
  if (v.status === 'no-ledger') return <StateBadge word="no ledger" />;
  return <StatusBadge status="failed">ledger failed</StatusBadge>;
}

/** What the ledger says of the research, in one banner. */
function Banner({ id, ev }: { id: string; ev: Ev }) {
  if (ev.kind === 'loading') return <p className={styles.banner}>Reading the evidence.</p>;
  if (ev.kind === 'failed')
    return (
      <ErrorState>
        Could not read the evidence of {id}: {ev.message}
      </ErrorState>
    );
  const v = ev.value;
  if (v.status === 'no-ledger') return <EmptyState>No evidence ledger is recorded.</EmptyState>;
  if (v.status === 'malformed')
    return (
      <ErrorState>
        The evidence ledger of {id} is malformed: {v.message}
      </ErrorState>
    );
  const total = v.claims.length;
  if (!v.ok) {
    const bad = v.claims.filter((c) => c.result === 'failed').length;
    return (
      <p className={styles.banner} data-ledger="failed" role="alert">
        <StatusBadge status="failed">failed</StatusBadge>
        <span data-testid={`evidence-result-${id}`}>
          The ledger failed: {bad} of {total} claims did not hold, so the recommendation is not
          trusted.
        </span>
      </p>
    );
  }
  const age = ageOf(v.researchedAt);
  return (
    <p className={styles.banner} data-ledger="passed">
      <StatusBadge status="done">passed</StatusBadge>
      <span data-testid={`evidence-result-${id}`}>
        Ledger passed: {total} of {total} claims checked against their sources.
        {v.researchedBy ? ` Researched by ${v.researchedBy}${age ? `, ${age} ago` : ''}.` : ''}
      </span>
    </p>
  );
}

function ClaimsTable({ id, claims, failed }: { id: string; claims: Claim[]; failed: boolean }) {
  return (
    <details className={styles.claims} open={failed}>
      <summary>Claims ({claims.length})</summary>
      <Table aria-label={`Evidence ledger of ${id}`}>
        <thead>
          <tr>
            <th>Id</th>
            <th>Claim</th>
            <th>Source</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {claims.map((c) => {
            const src = sourceParts(c.source);
            return (
              <tr key={c.id}>
                <td className={styles.mono}>{c.id}</td>
                <td>{c.claim}</td>
                <td>
                  <code>{src.where}</code>
                  {src.quote && <SafeText text={`"${src.quote}"`} />}
                </td>
                <td>
                  {c.result === 'passed' ? (
                    <StatusBadge status="done">passed</StatusBadge>
                  ) : (
                    <StatusBadge status="failed">failed</StatusBadge>
                  )}
                  {c.failure && <SafeText text={c.failure} />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </details>
  );
}

/** The research block: recommendation, why, the case against it, the weakest assumption, claims. */
function Research({
  id,
  ev,
  recommended,
  reason,
  against,
}: {
  id: string;
  ev: Ev;
  recommended: string | undefined;
  reason: string | null;
  against: string[];
}) {
  const ledger = ev.kind === 'ready' && ev.value.status === 'ledger' ? ev.value : null;
  const assumptions = (ledger?.claims ?? []).filter((c) => c.kind === 'assumption');
  const items = [
    recommended && {
      key: 'recommendation',
      label: 'Recommendation',
      value: <span className={styles.mono}>{recommended}</span>,
    },
    reason && { key: 'why', label: 'Why', value: <SafeText text={reason} /> },
    against.length > 0 && {
      key: 'against',
      label: 'Against it',
      value: <SafeText text={against.join(' ')} />,
    },
    assumptions.length > 0 && {
      key: 'weakest',
      label: 'Weakest assumption',
      value: (
        <div>
          {assumptions.map((a) => (
            <div key={a.id} className={styles.assumption}>
              <SafeText text={a.claim} />
              {a.falsifiedBy && <SafeText text={`Would be wrong if: ${a.falsifiedBy}`} />}
            </div>
          ))}
        </div>
      ),
    },
  ].filter((i): i is { key: string; label: string; value: ReactElement } => Boolean(i));
  return (
    <>
      <Banner id={id} ev={ev} />
      {items.length > 0 && <KeyValueList aria-label={`Research of ${id}`} items={items} />}
      {ledger && ledger.claims.length > 0 && (
        <ClaimsTable id={id} claims={ledger.claims} failed={!ledger.ok} />
      )}
    </>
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
        const reason = recommendationReason(shown.decision, shown.recommendedOptionId);
        return (
          <div>
            <div className={styles.head}>
              <span className={styles.mono}>{id}</span>
              <StateBadge word={String(status.lifecycle)} />
            </div>
            <h2 className={styles.title}>{str(spec.summary) ?? '(no summary)'}</h2>
            <p className={styles.sub} aria-label={`Summary of ${id}`}>
              <span data-testid={`tier-${id}`}>Routed to {tier ?? 'not routed'}</span>
              <span data-testid={`age-${id}`}>
                {opened ? `Opened ${opened}${age ? ` (${age} ago)` : ''}` : 'Opening not recorded'}
              </span>
            </p>
            {str(spec.body) && <SafeText text={str(spec.body)!} label={`Body of ${id}`} wide />}
            <h3>Research</h3>
            <Research
              id={id}
              ev={ev}
              recommended={shown.recommendedOptionId}
              reason={reason}
              against={counterArguments(shown.decision)}
            />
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
                recommendationReason={reason}
                evidence={ev}
                answered={
                  status.lifecycle !== 'open' && str(status.answeredOptionId)
                    ? { optionId: str(status.answeredOptionId)!, at: str(status.answeredAt) }
                    : null
                }
              />
            )}
          </div>
        );
      }}
    </LoadedBody>
  );
}

type Item = CallResponse<'decisions.list'>['items'][number];

function DecisionRow({
  api,
  project,
  d,
  selected,
  onOpen,
}: ViewProps & { d: Item; selected: boolean; onOpen: () => void }) {
  const id = d.metadata.id;
  const isOpen = d.status.lifecycle === 'open';
  const ev = useEvidence({ api, project, id });
  const age = ageOf(openedAt(d));
  return (
    <li data-lifecycle={d.status.lifecycle}>
      <button
        type="button"
        className={styles.row}
        data-nav
        aria-current={selected ? 'true' : undefined}
        aria-label={`${id} ${str(rec(d.spec).summary) ?? '(no summary)'}`}
        onClick={onOpen}
      >
        <span className={styles.meta}>
          <StateBadge word={d.status.lifecycle} />
          <span className={styles.mono}>{id}</span>
          {isOpen && <ResearchState ev={ev} />}
          {age && <RowMeta>{age}</RowMeta>}
        </span>
        <span className={styles.summary}>{str(rec(d.spec).summary) ?? '(no summary)'}</span>
      </button>
    </li>
  );
}

export function DecisionsView(props: ViewProps) {
  const { api, project } = props;
  const version = useRefreshOn(api, project, ['decisions']);
  const [open, setOpen] = useState<string | null>(props.focusId ?? null);
  // An item opened from elsewhere (the palette, the next waiting item) takes focus when the
  // detail first appears; Enter on a row of the list does not.
  const focused = useRef(false);
  const detail = (el: HTMLElement | null) => {
    if (el && props.focusId && !focused.current) {
      focused.current = true;
      el.focus();
    }
  };
  const split = useSplitWidth(SPLIT);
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
          { name: 'Answered and withdrawn', items: items.filter((d) => !isOpen(d)) },
        ];
        return (
          <div className={styles.split} ref={split.ref}>
            <section className={styles.left} aria-label="Decision list">
              {groups.map((g) => (
                <section key={g.name} aria-label={`${g.name} decisions`}>
                  <h3 className={styles.group}>
                    {g.name} <span className={styles.count}>{g.items.length}</span>
                  </h3>
                  {g.items.length === 0 ? (
                    <EmptyState>None.</EmptyState>
                  ) : (
                    <ul className={styles.list} aria-label={`${g.name} decisions list`}>
                      {g.items.map((d) => (
                        <DecisionRow
                          key={d.metadata.id}
                          api={api}
                          project={project}
                          d={d}
                          selected={open === d.metadata.id}
                          onOpen={() => setOpen(d.metadata.id)}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </section>
            <Splitter label="Width of the decision list" split={split} />
            <section
              ref={detail}
              className={styles.right}
              aria-label="Decision detail"
              data-pane="detail"
              tabIndex={-1}
            >
              {open ? (
                <DecisionDetail key={open} api={api} project={project} id={open} />
              ) : (
                <EmptyState>
                  Select a decision. <kbd>j</kbd> <kbd>k</kbd> move, <kbd>Enter</kbd> opens.
                </EmptyState>
              )}
            </section>
          </div>
        );
      }}
    </PagedBody>
  );
}
