import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  Button,
  ButtonGroup,
  EmptyState,
  ErrorState,
  LoadingState,
  KeyValueList,
  RowMeta,
  Splitter,
  StateBadge,
  StatusBadge,
  Table,
  useSplitWidth,
} from '../design/index.js';
import type { CallResponse } from '@ai-sdlc/control-contract';
import { ageOf, agoOf } from '../age.js';
import { AnswerForm, type Research as ResearchStatus } from './AnswerForm.js';
import { callWrite } from './write.js';
import { NOTICE_TEXT, type PlannerNotice } from './planner-notice.js';
import { SafeText } from './SafeText.js';
import { Markdown } from './Markdown.js';
import { rubricSections } from './rubric-draft.js';
import {
  affectedBy,
  DecisionLinksContext,
  Links,
  NO_STRUCTURE,
  Situation,
  structureOf,
  type Trial,
} from './DecisionStructure.js';
import { DecisionMap } from './DecisionMap.js';
import { shownGraph, whyLine, type DecisionGraph } from './decision-map-layout.js';
import styles from './DecisionsView.module.css';
import {
  LoadedBody,
  PAGE_SIZE,
  useLoaded,
  usePaged,
  useRefreshOn,
  type Paged,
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
    str(m.created) ??
    str(m.createdAt) ??
    str(m.creationTimestamp) ??
    str(s.openedAt) ??
    str(rec(decision.spec).createdAt) ??
    undefined
  );
}

/** The age on a list row: since opening while open, since the last change once closed. */
function rowAge(d: Item): string | null {
  if (!isClosed(d)) return ageOf(openedAt(d));
  const age = ageOf(str(rec(d.metadata).updated));
  if (!age) return null;
  return `changed ${agoOf(age)}`;
}

/**
 * The reason the decision record carries for its recommendation: the research reason when one was
 * attached (AISDLC-1661), else the rationale of the Stage C recommendation when it names the
 * recommended option. Null when the record has none.
 */
export function recommendationReason(
  decision: { status?: unknown; spec?: unknown },
  recommendedId: string | undefined,
): string | null {
  if (!recommendedId) return null;
  const researched = str(rec(decision.status).recommendationReason);
  if (researched) return researched;
  const spec = rec(decision.spec);
  const opening = str(spec.recommendationReason);
  if (opening && spec.recommendedOptionId === recommendedId) return opening;
  const stageC = rec(rec(rec(decision.status).evaluation).stageC);
  const recommendation = rec(stageC.recommendation);
  return str(recommendation.optionId) === recommendedId ? str(recommendation.rationale) : null;
}

const STAND_IN_OPTION_IDS = ['opt-answer', 'opt-defer'];

/**
 * True when the record has no real options yet (AISDLC-1765): it says it awaits research, or it
 * is an RFC question that still has the two stand-in options.
 */
export function needsResearch(decision: { metadata?: unknown; spec?: unknown }): boolean {
  const spec = rec(decision.spec);
  if (spec.awaitingResearch === true) return true;
  if (rec(decision.metadata).source !== 'rfc-open-question') return false;
  const ids = Array.isArray(spec.options) ? spec.options.map((o) => rec(o).id) : [];
  return (
    ids.length === STAND_IN_OPTION_IDS.length && STAND_IN_OPTION_IDS.every((id) => ids.includes(id))
  );
}

/** Where the decision came from, as the record says it; null when it names no source. */
export function sourceOf(decision: { metadata?: unknown; spec?: unknown }): string | null {
  const raisedBy = str(rec(rec(decision.spec).escalation).raisedBy);
  if (raisedBy) return `escalation from ${raisedBy}`;
  return str(rec(decision.metadata).source)?.replaceAll('-', ' ') ?? null;
}

/** The line of a decision that is no longer open. */
export function closedText(decision: { metadata?: unknown; status?: unknown }): string {
  const age = ageOf(
    str(rec(decision.status).answeredAt) ?? str(rec(decision.metadata).updated) ?? undefined,
  );
  return `Closed${age ? ` ${agoOf(age)}` : ''}. The record and its reason stay in the catalog.`;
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

/**
 * The case against the recommendation, as plain strings: the recorded counter-argument
 * (AISDLC-1767), else the Stage C list.
 */
export function counterArguments(decision: { status?: unknown; spec?: unknown }): string[] {
  const recorded =
    str(rec(decision.status).counterArgument) ?? str(rec(decision.spec).counterArgument);
  if (recorded) return [recorded];
  const list = rec(rec(rec(decision.status).evaluation).stageC).counterArguments;
  return Array.isArray(list)
    ? list.filter((c): c is string => typeof c === 'string' && c !== '')
    : [];
}

type Ev = ReturnType<typeof useEvidence>;
type Claim = Extract<CallResponse<'decisions.evidence'>, { status: 'ledger' }>['claims'][number];

/** `version` changes when the research record or the decisions changed; both are read again. */
function useEvidence({ api, project, id, version }: ViewProps & { id: string; version: number }) {
  return useLoaded(
    () => api.call('decisions.evidence', { decisionId: id }, project),
    [api, project, id, version],
  );
}

function useResearch({ api, project, id, version }: ViewProps & { id: string; version: number }) {
  return useLoaded(
    () => api.call('decisions.researchStatus', { decisionId: id }, project),
    [api, project, id, version],
  );
}

/** The research state of a decision in its list row: a dot and a word. */
function ResearchState({ research, needed }: { research: ResearchStatus; needed: boolean }) {
  if (research.kind === 'loading') return <RowMeta>reading</RowMeta>;
  if (research.kind === 'failed') return <RowMeta>research unknown</RowMeta>;
  const v = research.value;
  if (v.state === 'none') return <StateBadge word={needed ? 'needs research' : 'no research'} />;
  if (v.state === 'requested') return <StatusBadge status="waiting">requested</StatusBadge>;
  if (v.state === 'running') return <StatusBadge status="running">researching</StatusBadge>;
  if (v.state === 'failed') return <StatusBadge status="failed">research failed</StatusBadge>;
  return v.ok ? (
    <StatusBadge status="done">researched</StatusBadge>
  ) : (
    <StatusBadge status="failed">ledger failed</StatusBadge>
  );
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
  if (v.status === 'no-ledger') return <EmptyState>No research yet.</EmptyState>;
  if (v.status === 'malformed')
    return (
      <ErrorState>
        The evidence ledger of {id} is malformed: {v.message}
      </ErrorState>
    );
  const total = v.claims.length;
  if (!v.ok) {
    const bad = v.claims.filter((c) => c.result === 'failed').length;
    // A failure that names no claim (the ledger as a whole) has no row in the claims table.
    const whole = v.failures.filter((f) => !v.claims.some((c) => c.id === f.entry));
    return (
      <>
        <p className={styles.banner} data-ledger="failed" role="alert">
          <StatusBadge status="failed">failed</StatusBadge>
          <span data-testid={`evidence-result-${id}`}>
            The ledger failed: {bad} of {total} claims did not hold, so the recommendation is not
            trusted.
          </span>
        </p>
        {whole.map((f) => (
          <SafeText key={`${f.entry} ${f.reason}`} text={`${f.entry}: ${f.reason}`} />
        ))}
      </>
    );
  }
  const age = ageOf(v.researchedAt);
  return (
    <p className={styles.banner} data-ledger="passed">
      <StatusBadge status="done">passed</StatusBadge>
      <span data-testid={`evidence-result-${id}`}>
        Ledger passed: {total} of {total} claims checked against their sources.
        {v.researchedBy ? ` Researched by ${v.researchedBy}${age ? `, ${agoOf(age)}` : ''}.` : ''}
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
  action,
}: {
  id: string;
  ev: Ev;
  recommended: string | undefined;
  reason: string | null;
  against: string[];
  /** Shown directly under the banner, as in the mockup. */
  action?: ReactNode;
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
      {action}
      {items.length > 0 && <KeyValueList aria-label={`Research of ${id}`} items={items} />}
      {ledger && ledger.claims.length > 0 && (
        <ClaimsTable id={id} claims={ledger.claims} failed={!ledger.ok} />
      )}
    </>
  );
}

/** The stored draft of the question: its rubric steps as labelled rows, the rest as written. */
function About({ id, ev, open }: { id: string; ev: Ev; open: boolean }) {
  if (ev.kind !== 'ready') return null;
  const draft = ev.value.draft;
  if (!draft) {
    return open ? (
      <p className={styles.hint}>No research question stored; request research to get one.</p>
    ) : null;
  }
  const { intro, rows } = rubricSections(draft);
  return (
    <>
      <h3>What this is about</h3>
      {intro && <Markdown text={intro} />}
      {rows.length > 0 && (
        <KeyValueList
          aria-label={`What ${id} is about`}
          items={rows.map((r, i) => ({
            key: `${i}`,
            label: r.label,
            value: <Markdown text={r.text} />,
          }))}
        />
      )}
    </>
  );
}

/** ` 3m ago` or ` just now`, or an empty string when the time cannot be read. */
function since(iso: string): string {
  const age = ageOf(iso);
  return age ? ` ${agoOf(age)}` : '';
}

type Requested = (notice: PlannerNotice | null) => void;

/** The button that records a research request, with the line that says what it does. */
function RequestResearch({
  api,
  project,
  id,
  label,
  note,
  onRequested,
}: ViewProps & { id: string; label: string; note: string; onRequested: Requested }) {
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  async function send() {
    setPending(true);
    setRefusal(null);
    const r = await callWrite(api, 'decisions.requestResearch', { decisionId: id }, project);
    setPending(false);
    if (r.ok) {
      const { plannerNotice: outcome, requestedAt } = r.value;
      onRequested(outcome ? { requestedAt, outcome } : null);
    } else setRefusal(r.reason);
  }
  return (
    <>
      <div className={styles.request}>
        <Button disabled={pending} onClick={() => void send()}>
          {label}
        </Button>
        <span className={styles.hint}>{note}</span>
      </div>
      {refusal && <ErrorState>{refusal}</ErrorState>}
    </>
  );
}

/** The research block in whichever state the decision's research is. */
function ResearchPanel(
  props: ViewProps & {
    id: string;
    research: ResearchStatus;
    ev: Ev;
    recommended: string | undefined;
    reason: string | null;
    against: string[];
    open: boolean;
    /** The record has no options until research attaches them. */
    needed: boolean;
    notice: PlannerNotice | null;
    onRequested: Requested;
  },
) {
  const { id, research, ev, open } = props;
  if (research.kind === 'loading') return <p className={styles.banner}>Reading the research.</p>;
  const state = research.kind === 'ready' ? research.value : null;
  const button = (label: string, note: string) =>
    open && (
      <RequestResearch
        api={props.api}
        project={props.project}
        id={id}
        label={label}
        note={note}
        onRequested={props.onRequested}
      />
    );
  if (state?.state === 'requested') {
    const notice = state.requestedAt === props.notice?.requestedAt ? props.notice : null;
    return (
      <p className={styles.banner} role="status">
        {notice && notice.outcome !== 'queued'
          ? `Research requested. ${NOTICE_TEXT[notice.outcome]}`
          : `Research requested${since(state.requestedAt)}. ${
              notice ? NOTICE_TEXT.queued : 'The planner has not started it yet.'
            }`}
      </p>
    );
  }
  if (state?.state === 'running')
    return (
      <LoadingState elapsed={false}>
        <span>
          Research running. Started{since(state.startedAt)} by {state.session}; the ledger is
          checked when it finishes.
        </span>
      </LoadingState>
    );
  if (state?.state === 'failed')
    return (
      <>
        <ErrorState>
          <span>
            <strong>Research failed.</strong> The research agent stopped before writing a ledger:{' '}
            {state.reason.replace(/\.+$/, '')}.
          </span>
        </ErrorState>
        {button('Run research again', `Starts a new research agent for ${id}.`)}
      </>
    );
  if (state?.state === 'none')
    return (
      <>
        <EmptyState>
          {props.needed ? 'Needs research: this question has no options yet.' : 'No research yet.'}
        </EmptyState>
        {button('Request research', `The planner starts a research agent for ${id}.`)}
      </>
    );
  return (
    <Research
      id={id}
      ev={ev}
      recommended={props.recommended}
      reason={props.reason}
      against={props.against}
      action={
        state?.state === 'ledger' &&
        ((!state.ok && button('Run research again', 'The new agent sees which claims failed.')) ||
          (props.needed &&
            button('Run research again', 'Needs research: this question has no options yet.')))
      }
    />
  );
}

function DecisionDetail({
  api,
  project,
  id,
  version,
  tried,
  onTry,
}: ViewProps & {
  id: string;
  version: number;
  tried: string | null;
  onTry: (trial: Trial | null) => void;
}) {
  // Bumped after a request of this screen, so its state shows before the watcher reports it.
  const [requests, setRequests] = useState(0);
  const [notice, setNotice] = useState<PlannerNotice | null>(null);
  const loaded = useLoaded(
    () => api.call('decisions.show', { decisionId: id }, project),
    [api, project, id],
  );
  const ev = useEvidence({ api, project, id, version: version + requests });
  const research = useResearch({ api, project, id, version: version + requests });
  const proposal = useLoaded(
    () => api.call('decisions.proposalStatus', { decisionId: id }, project),
    [api, project, id, version + requests],
  );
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
        const source = sourceOf(shown.decision);
        const needed = status.lifecycle === 'open' && needsResearch(shown.decision);
        const structure = structureOf(ev);
        return (
          <div>
            <div className={styles.head}>
              <span className={styles.mono}>{id}</span>
              <StateBadge word={String(status.lifecycle)} />
            </div>
            <h2 className={styles.title}>{str(spec.summary) ?? '(no summary)'}</h2>
            <p className={styles.sub} aria-label={`Summary of ${id}`}>
              <span data-testid={`tier-${id}`}>{tier ? `Routed to ${tier}` : 'Not routed'}</span>
              <span data-testid={`age-${id}`}>
                {opened
                  ? `Opened ${opened}${age ? ` (${agoOf(age)})` : ''}`
                  : 'Opening not recorded'}
              </span>
              {source && <span data-testid={`source-${id}`}>From {source}</span>}
            </p>
            {str(spec.body) && (
              <section aria-label={`Body of ${id}`}>
                <Markdown text={str(spec.body)!} wide />
              </section>
            )}
            {structure && <Situation id={id} text={structure.situation} />}
            {ev.kind === 'ready' && !structure && <p className={styles.hint}>{NO_STRUCTURE}</p>}
            <About id={id} ev={ev} open={status.lifecycle === 'open'} />
            <h3>Research</h3>
            <ResearchPanel
              api={api}
              project={project}
              id={id}
              research={research}
              ev={ev}
              recommended={shown.recommendedOptionId}
              reason={reason}
              against={counterArguments(shown.decision)}
              open={status.lifecycle === 'open'}
              needed={needed}
              notice={notice}
              onRequested={(next) => {
                setNotice(next);
                setRequests((n) => n + 1);
              }}
            />
            <h3>Answer</h3>
            {status.lifecycle !== 'open' && (
              <p className={styles.hint} data-testid={`closed-${id}`}>
                {closedText(shown.decision)}
              </p>
            )}
            {status.lifecycle !== 'open' && !str(status.answeredOptionId) ? null : (
              <AnswerForm
                api={api}
                project={project}
                id={id}
                // Stand-in options are not offered: they choose nothing.
                options={(needed ? [] : shown.options).map((o, i) => ({
                  id: str(rec(o).id) ?? String(i),
                  description: str(rec(o).description) ?? '',
                }))}
                needsResearch={needed}
                recommendedId={needed ? undefined : shown.recommendedOptionId}
                recommendationReason={reason}
                evidence={ev}
                research={research}
                proposal={proposal}
                onProposalChanged={() => setRequests((n) => n + 1)}
                answered={
                  status.lifecycle !== 'open' && str(status.answeredOptionId)
                    ? {
                        optionId: str(status.answeredOptionId)!,
                        at: str(status.answeredAt),
                        by: str(status.answeredBy),
                      }
                    : null
                }
                tried={tried}
                onTry={onTry}
              />
            )}
            {structure && <Links id={id} links={structure.links} />}
          </div>
        );
      }}
    </LoadedBody>
  );
}

type Item = CallResponse<'decisions.list'>['items'][number];

/** The largest page the service serves; the open decisions are read whole, in pages of this size. */
const OPEN_PAGE_SIZE = 100;

const CLOSED_LIFECYCLES: readonly string[] = ['answered', 'superseded', 'archived', 'withdrawn'];
const isClosed = (d: Item) => CLOSED_LIFECYCLES.includes(d.status.lifecycle);

/**
 * Every page of the open decisions. A service older than contract 1.11.0 ignores `state` and
 * answers with every decision, so the closed ones it sent are recognised by the caller.
 */
async function readOpen({ api, project }: ViewProps) {
  const byId = new Map<string, Item>();
  let cursor: string | undefined;
  let total: number;
  do {
    const r = await api.call(
      'decisions.list',
      { state: 'open', cursor, limit: OPEN_PAGE_SIZE },
      project,
    );
    for (const d of r.items) byId.set(d.metadata.id, d);
    total = r.total;
    cursor = r.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return { items: [...byId.values()], next: null, total };
}

/**
 * The two groups of the list. The open one is complete. The closed one is only counted (one
 * item is asked for) until it is first expanded, and is then read in pages.
 */
function useDecisionGroups({ api, project }: ViewProps, version: number, wanted: boolean) {
  const all = usePaged(() => readOpen({ api, project }), [api, project], version);
  // Set when the count request came back with an open decision: the service ignores `state`.
  const [probedOpen, setProbedOpen] = useState(false);
  // The closed decisions the open read carried; none unless the service ignores `state`.
  const strays = all.items.filter(isClosed);
  const ignored = probedOpen || strays.length > 0;
  const paging = wanted && !ignored;
  const closed = usePaged(
    async (cursor) => {
      const r = await api.call(
        'decisions.list',
        { state: 'closed', cursor, limit: paging ? PAGE_SIZE : 1 },
        project,
      );
      if (r.items.some((d) => !isClosed(d))) setProbedOpen(true);
      return {
        items: paging ? r.items : [],
        next: paging ? r.nextCursor : null,
        total: r.total,
      };
    },
    [api, project, paging],
    version,
  );
  // Without the filter the closed decisions are already here; they are only revealed in pages.
  const [revealed, setRevealed] = useState(PAGE_SIZE);
  const open = all.items.filter((d) => !isClosed(d));
  const closedGroup: ClosedList = ignored
    ? {
        items: strays.slice(0, revealed),
        total: strays.length,
        hasMore: strays.length > revealed,
        loadingMore: false,
        error: null,
        loadMore: () => setRevealed((n) => n + PAGE_SIZE),
      }
    : { ...closed, items: closed.items.filter(isClosed) };
  return {
    status: all.status === 'ready' && closed.status === 'loading' ? 'loading' : all.status,
    error: all.error,
    open,
    openTotal: ignored ? open.length : (all.total ?? open.length),
    closed: closedGroup,
  };
}

type ClosedList = Pick<
  Paged<Item>,
  'items' | 'total' | 'hasMore' | 'loadingMore' | 'error' | 'loadMore'
>;

/** Where the choice to show the map is kept. */
const MAP_KEY = 'ai-sdlc.decisions.map';

/** The map is shown unless it was switched off; a blocked store only costs the memory. */
function useMapSwitch(): [boolean, () => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(MAP_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  return [
    on,
    () => {
      try {
        localStorage.setItem(MAP_KEY, on ? 'off' : 'on');
      } catch {
        // The choice then lasts only while the screen is open.
      }
      setOn(!on);
    },
  ];
}

/** Where the choice between open decisions only and everything is kept. */
const SCOPE_KEY = 'ai-sdlc.decisions.map.scope';

/** Everything is drawn unless "Open only" was chosen. */
function useMapScope(): [boolean, (everything: boolean) => void] {
  const [everything, setEverything] = useState(() => {
    try {
      return localStorage.getItem(SCOPE_KEY) !== 'open';
    } catch {
      return true;
    }
  });
  return [
    everything,
    (next) => {
      try {
        localStorage.setItem(SCOPE_KEY, next ? 'everything' : 'open');
      } catch {
        // The choice then lasts only while the screen is open.
      }
      setEverything(next);
    },
  ];
}

/**
 * The open decisions in the order the service computed. One it does not name, and all of them when
 * the order cannot be read, keep the order of the list.
 */
function inOrder(items: Item[], graph: DecisionGraph | null): Item[] {
  if (!graph) return items;
  const rank = new Map(graph.order.map((id, i) => [id, i]));
  const at = (d: Item) => rank.get(d.metadata.id) ?? graph.order.length;
  return [...items].sort((a, b) => at(a) - at(b));
}

type Selection = ViewProps & {
  selected: string | null;
  onOpen: (id: string) => void;
  version: number;
  marks: (id: string) => string[];
  /** The line saying why an open decision stands where it does, when the order is known. */
  why?: (id: string) => string | null;
};

/** The research state of an open row; a closed row never asks for it. */
function RowResearch({
  api,
  project,
  id,
  version,
  needed,
}: ViewProps & { id: string; version: number; needed: boolean }) {
  const research = useResearch({ api, project, id, version });
  return <ResearchState research={research} needed={needed} />;
}

function DecisionRow({
  api,
  project,
  d,
  selected,
  onOpen,
  version,
  marks,
  why,
  alarm,
}: Selection & { d: Item; alarm?: boolean }) {
  const id = d.metadata.id;
  const reason = why?.(id) ?? null;
  const reasonId = useId();
  const age = rowAge(d);
  const tried = marks(id);
  return (
    <li data-lifecycle={d.status.lifecycle}>
      <button
        type="button"
        className={styles.row}
        data-nav
        aria-current={selected === id ? 'true' : undefined}
        aria-label={[`${id} ${str(rec(d.spec).summary) ?? '(no summary)'}`, ...tried].join(', ')}
        aria-describedby={reason ? reasonId : undefined}
        onClick={() => onOpen(id)}
      >
        <span className={styles.meta}>
          <StateBadge word={d.status.lifecycle} />
          <span className={styles.mono}>{id}</span>
          {!isClosed(d) && !alarm && (
            <RowResearch
              api={api}
              project={project}
              id={id}
              version={version}
              needed={needsResearch(d)}
            />
          )}
          {age && <RowMeta>{age}</RowMeta>}
          {tried.map((word) => (
            <StateBadge key={word} word={word} />
          ))}
        </span>
        <span className={styles.summary}>
          {str(rec(d.spec).summary) ?? '(no summary)'}
          {reason && (
            <span id={reasonId} className={styles.why}>
              {reason}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function DecisionList({
  name,
  items,
  ...row
}: Selection & { name: string; items: Item[]; alarm?: boolean }) {
  return (
    <ul className={styles.list} aria-label={`${name} decisions list`}>
      {items.map((d) => (
        <DecisionRow key={d.metadata.id} {...row} d={d} />
      ))}
    </ul>
  );
}

/** The heading of a group that expands: its name and count. */
function GroupToggle({
  name,
  count,
  expanded,
  onToggle,
}: {
  name: string;
  count: ReactNode;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.toggle}
      data-nav
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <span aria-hidden="true">{expanded ? '\u25be' : '\u25b8'}</span> {name}{' '}
      <span className={styles.count}>{count}</span>
    </button>
  );
}

/** The open decisions an automatic alarm opened (AISDLC-1829): collapsed at first. */
function AlarmGroup({ items, ...row }: Selection & { items: Item[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-label="Alarms">
      <h3 className={styles.group}>
        <GroupToggle
          name="Alarms"
          count={items.length}
          expanded={expanded}
          onToggle={() => setExpanded((v) => !v)}
        />
      </h3>
      <p className={styles.hint}>Opened automatically and handled by the dispatch session.</p>
      {expanded && <DecisionList name="Alarm" items={items} {...row} alarm />}
    </section>
  );
}

/** The closed decisions: collapsed at first. After "Load more", focus moves to the first new row. */
function ClosedGroup({
  list,
  expanded,
  onToggle,
  ...row
}: Selection & { list: ClosedList; expanded: boolean; onToggle: () => void }) {
  const wrap = useRef<HTMLElement>(null);
  const before = useRef<number | null>(null);
  const count = list.items.length;
  useEffect(() => {
    if (before.current === null || count <= before.current) return;
    wrap.current?.querySelectorAll<HTMLElement>('li [data-nav]')[before.current]?.focus();
    before.current = null;
  }, [count]);
  return (
    <section ref={wrap} aria-label="Closed decisions">
      <h3 className={styles.group}>
        {list.total === 0 ? (
          <>
            Closed <span className={styles.count}>{list.total}</span>
          </>
        ) : (
          <GroupToggle name="Closed" count={list.total} expanded={expanded} onToggle={onToggle} />
        )}
      </h3>
      {list.total === 0 && <EmptyState>None.</EmptyState>}
      {expanded && count > 0 && <DecisionList name="Closed" items={list.items} {...row} />}
      {expanded && count === 0 && list.total !== 0 && list.error === null && (
        <LoadingState>Loading closed decisions.</LoadingState>
      )}
      {list.error !== null && (
        <ErrorState>Could not load closed decisions: {list.error}</ErrorState>
      )}
      {expanded && list.hasMore && (
        <Button
          disabled={list.loadingMore}
          onClick={() => {
            before.current = count;
            list.loadMore();
          }}
        >
          {list.loadingMore ? 'Loading.' : 'Load more'}
        </Button>
      )}
    </section>
  );
}

export function DecisionsView(props: ViewProps) {
  const { api, project } = props;
  const version = useRefreshOn(api, project, ['decisions']);
  // A research request record lives on the board.
  const researchVersion = useRefreshOn(api, project, ['decisions', 'board']);
  const [open, setOpen] = useState<string | null>(props.focusId ?? null);
  // The decisions left behind by following links; "Back" returns along it.
  const [trail, setTrail] = useState<string[]>([]);
  // Counts the moves along links, so the pane takes focus after each.
  const [moves, setMoves] = useState(0);
  // What is being tried lives here only; it is never sent to the service.
  const [trying, setTrying] = useState<{ project: string; byId: Record<string, Trial> }>({
    project,
    byId: {},
  });
  const trials = trying.project === project ? trying.byId : {};
  const pane = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (moves === 0 || !pane.current) return;
    pane.current.scrollTop = 0;
    pane.current.focus();
  }, [moves]);
  const [expanded, setExpanded] = useState(false);
  // Stays set after a collapse, so the loaded closed pages are kept.
  const [wanted, setWanted] = useState(false);
  // An item opened from elsewhere (the palette, the next waiting item) takes focus when the
  // detail first appears; Enter on a row of the list does not.
  const focused = useRef(false);
  const detail = (el: HTMLElement | null) => {
    pane.current = el;
    if (el && props.focusId && !focused.current) {
      focused.current = true;
      el.focus();
    }
  };
  const split = useSplitWidth(SPLIT);
  const [mapOn, toggleMap] = useMapSwitch();
  const [everything, setEverything] = useMapScope();
  const loadedGraph = useLoaded(
    () => api.call('decisions.graph', {}, project),
    [api, project, researchVersion],
  );
  const graph = loadedGraph.kind === 'ready' ? loadedGraph.value : null;
  const groups = useDecisionGroups(props, version, wanted);
  if (groups.status === 'loading') return <LoadingState>Loading decisions.</LoadingState>;
  if (groups.status === 'failed')
    return <ErrorState role="status">Could not load decisions: {groups.error}</ErrorState>;
  if (
    open === null &&
    groups.open.length === 0 &&
    groups.closed.total === 0 &&
    groups.closed.error === null
  )
    return <EmptyState>There are no decisions.</EmptyState>;
  const { moot, changes } = affectedBy(trials);
  const marks = (id: string) => [
    ...(trials[id] ? [`trying ${trials[id].optionId}`] : []),
    ...(moot.has(id) ? ['would fall away'] : []),
    ...(changes.has(id) ? ['would change'] : []),
  ];
  const row = {
    api,
    project,
    selected: open,
    onOpen: (id: string) => {
      setTrail([]);
      setOpen(id);
    },
    version: researchVersion,
    marks,
  };
  const known = [...groups.open, ...groups.closed.items];
  // With no graph, or a service that sends no `alarm` mark, every open record stays in "Open".
  const alarmIds = new Set(graph?.nodes.filter((n) => n.alarm).map((n) => n.id));
  const ordered = inOrder(groups.open, graph);
  const toAnswer = ordered.filter((d) => !alarmIds.has(d.metadata.id));
  const alarms = ordered.filter((d) => alarmIds.has(d.metadata.id));
  // With no links or effects anywhere the order is the list's own, so nothing is claimed.
  const computed = graph?.nodes.some((n) => n.open && n.hasBlock) ?? false;
  const why = (id: string) => {
    const node = computed ? graph?.nodes.find((n) => n.id === id && n.open) : undefined;
    return node ? whyLine(node) : null;
  };
  const links = {
    summaryOf: (id: string) => str(rec(known.find((d) => d.metadata.id === id)?.spec).summary),
    onOpen: (id: string) => {
      if (id === open) return;
      setTrail((t) => (open ? [...t, open] : t));
      setOpen(id);
      setMoves((n) => n + 1);
    },
  };
  const back = trail.at(-1);
  const tryOn = (id: string) => (trial: Trial | null) => {
    const byId = { ...trials };
    if (trial) byId[id] = trial;
    else delete byId[id];
    setTrying({ project, byId });
  };
  const trialCount = Object.keys(trials).length;
  const toDraw =
    loadedGraph.kind === 'ready'
      ? { ...loadedGraph, value: shownGraph(loadedGraph.value, everything) }
      : loadedGraph;
  // With no map to show and nothing open, the list takes the whole width.
  const wide = mapOn && open === null && toDraw.kind === 'ready' && toDraw.value.links.length === 0;
  return (
    <div className={styles.split} ref={split.ref} data-wide={wide ? 'true' : undefined}>
      <section className={styles.left} aria-label="Decision list">
        {trialCount > 0 && (
          <div className={styles.request}>
            <span role="status" className={styles.hint}>
              Trying {trialCount} option{trialCount > 1 ? 's' : ''}: {moot.size} would fall away,{' '}
              {changes.size} would change. Nothing is recorded.
            </span>
            <Button onClick={() => setTrying({ project, byId: {} })}>Clear my tries</Button>
          </div>
        )}
        <section aria-label="Open decisions">
          <h3 className={styles.group}>
            Open <span className={styles.count}>{groups.openTotal - alarms.length}</span>
          </h3>
          {computed && (
            <p className={styles.hint}>
              In the best order to answer: what settles the most others comes first.
            </p>
          )}
          {toAnswer.length === 0 ? (
            <EmptyState>None.</EmptyState>
          ) : (
            <DecisionList name="Open" items={toAnswer} {...row} why={why} />
          )}
          {groups.error !== null && (
            <ErrorState>Could not reload decisions: {groups.error}</ErrorState>
          )}
        </section>
        {alarms.length > 0 && <AlarmGroup {...row} items={alarms} />}
        <ClosedGroup
          {...row}
          list={groups.closed}
          expanded={expanded}
          onToggle={() => {
            setExpanded((v) => !v);
            setWanted(true);
          }}
        />
      </section>
      <Splitter label="Width of the decision list" split={split} />
      <div className={styles.side}>
        <div className={styles.bar}>
          {/* A service older than contract 1.18.0 has no settled decisions to add. */}
          {mapOn && graph?.settled && (
            <ButtonGroup label="Decisions on the map">
              <Button aria-pressed={!everything} onClick={() => setEverything(false)}>
                Open only
              </Button>
              <Button aria-pressed={everything} onClick={() => setEverything(true)}>
                Everything
              </Button>
            </ButtonGroup>
          )}
          <Button aria-pressed={mapOn} onClick={toggleMap}>
            Map
          </Button>
        </div>
        {mapOn && (
          <div className={styles.map}>
            <DecisionMap graph={toDraw} selected={open} onOpen={row.onOpen} marks={marks} />
          </div>
        )}
        <section
          ref={detail}
          className={styles.right}
          aria-label="Decision detail"
          data-pane="detail"
          tabIndex={-1}
        >
          {open ? (
            <DecisionLinksContext.Provider value={links}>
              {back && (
                <Button
                  onClick={() => {
                    setTrail((t) => t.slice(0, -1));
                    setOpen(back);
                    setMoves((n) => n + 1);
                  }}
                >
                  Back to {back}
                </Button>
              )}
              <DecisionDetail
                key={open}
                api={api}
                project={project}
                id={open}
                version={researchVersion}
                tried={trials[open]?.optionId ?? null}
                onTry={tryOn(open)}
              />
            </DecisionLinksContext.Provider>
          ) : (
            <EmptyState>
              Select a decision. <kbd>j</kbd> <kbd>k</kbd> move, <kbd>Enter</kbd> opens.
            </EmptyState>
          )}
        </section>
      </div>
    </div>
  );
}
