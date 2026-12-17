import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ControlCallError, type EventSource } from '@ai-sdlc/control-contract';
import { Button, EmptyState, ErrorState, LoadingState, RowMeta } from '../design/index.js';
import type { ViewApi } from '../service.js';

/** A view never asks for more than this many items in one call. */
export const PAGE_SIZE = 25;
/** The largest piece of text a view asks for in one call. */
export const TEXT_BYTES = 16 * 1024;

export interface ViewProps {
  api: ViewApi;
  project: string;
  /** The row whose detail is open at first (set when a link or `n` leads here). */
  focusId?: string | null;
}

/** Events that follow one another within this many milliseconds cause one reload. */
export const COALESCE_MS = 150;

/**
 * Bumps a counter whenever a change event of the project names one of `sources`. Events within a
 * short window are coalesced into one bump.
 */
export function useRefreshOn(api: ViewApi, project: string, sources: readonly EventSource[]) {
  const [version, setVersion] = useState(0);
  const key = sources.join(',');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = api.subscribeEvents((e) => {
      if (e.project !== project || !key.split(',').includes(e.source)) return;
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        setVersion((v) => v + 1);
      }, COALESCE_MS);
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [api, project, key]);
  return version;
}

export type Loaded<T> =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string; reason?: string }
  | { kind: 'ready'; value: T };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs `load` again when `deps` change; a late answer is dropped. */
export function useLoaded<T>(load: () => Promise<T>, deps: readonly unknown[]): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ kind: 'loading' });
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let live = true;
    loadRef.current().then(
      (value) => live && setState({ kind: 'ready', value }),
      (e: unknown) =>
        live &&
        setState({
          kind: 'failed',
          message: messageOf(e),
          reason: e instanceof ControlCallError ? e.reason : undefined,
        }),
    );
    return () => {
      live = false;
    };
  }, deps);
  return state;
}

export interface Page<T> {
  items: T[];
  /** The cursor of the next page, or null at the end. */
  next: string | null;
  total?: number;
}

export interface Paged<T> {
  status: 'loading' | 'ready' | 'failed';
  items: T[];
  total: number | null;
  hasMore: boolean;
  loadingMore: boolean;
  /** Set when the first page or a later one failed. */
  error: string | null;
  loadMore: () => void;
}

/**
 * The first page, then more on demand. A change of `deps` starts again from the first page; a
 * change of `refresh` (a change event) reloads the ranges already loaded, so a person who paged
 * down keeps their place.
 */
export function usePaged<T>(
  fetchPage: (cursor: string | undefined) => Promise<Page<T>>,
  deps: readonly unknown[],
  refresh = 0,
): Paged<T> {
  const [state, setState] = useState<{
    status: Paged<T>['status'];
    items: T[];
    next: string | null;
    total: number | null;
    loadingMore: boolean;
    error: string | null;
  }>({ status: 'loading', items: [], next: null, total: null, loadingMore: false, error: null });
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const generation = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const firstRefresh = useRef(true);

  useEffect(() => {
    if (firstRefresh.current) {
      firstRefresh.current = false;
      return;
    }
    const mine = ++generation.current;
    const want = stateRef.current.items.length;
    void (async () => {
      const items: T[] = [];
      let cursor: string | undefined;
      let page: Page<T>;
      do {
        page = await fetchRef.current(cursor);
        items.push(...page.items);
        cursor = page.next ?? undefined;
      } while (page.next !== null && items.length < want);
      if (mine !== generation.current) return;
      setState((s) => ({
        ...s,
        status: 'ready',
        items,
        next: page.next,
        total: page.total ?? s.total,
        loadingMore: false,
        error: null,
      }));
    })().catch((e: unknown) => {
      if (mine !== generation.current) return;
      setState((s) => ({ ...s, loadingMore: false, error: messageOf(e) }));
    });
  }, [refresh]);

  useEffect(() => {
    const mine = ++generation.current;
    fetchRef.current(undefined).then(
      (p) => {
        if (mine !== generation.current) return;
        setState({
          status: 'ready',
          items: p.items,
          next: p.next,
          total: p.total ?? null,
          loadingMore: false,
          error: null,
        });
      },
      (e: unknown) => {
        if (mine !== generation.current) return;
        setState((s) => ({
          ...s,
          status: 'failed',
          items: [],
          next: null,
          loadingMore: false,
          error: messageOf(e),
        }));
      },
    );
    return () => {
      generation.current++;
    };
  }, deps);

  const loadMore = useCallback(() => {
    const mine = generation.current;
    setState((s) => {
      if (s.next === null || s.loadingMore) return s;
      const cursor = s.next;
      fetchRef.current(cursor).then(
        (p) => {
          if (mine !== generation.current) return;
          setState((cur) => ({
            ...cur,
            items: [...cur.items, ...p.items],
            next: p.next,
            total: p.total ?? cur.total,
            loadingMore: false,
            error: null,
          }));
        },
        (e: unknown) => {
          if (mine !== generation.current) return;
          setState((cur) => ({ ...cur, loadingMore: false, error: messageOf(e) }));
        },
      );
      return { ...s, loadingMore: true };
    });
  }, []);

  return {
    status: state.status,
    items: state.items,
    total: state.total,
    hasMore: state.next !== null,
    loadingMore: state.loadingMore,
    error: state.error,
    loadMore,
  };
}

/** Cursor of an offset page: the offset of its next page, as text. */
export const offsetCursor = (next: number | null): string | null =>
  next === null ? null : String(next);
export const offsetOf = (cursor: string | undefined): number | undefined =>
  cursor === undefined ? undefined : Number(cursor);

/** "n of total", or nothing when the service gave no total. */
export function Figure({ shown, total }: { shown: number; total: number | null }) {
  if (total === null) return null;
  return (
    <RowMeta>
      <span data-testid="figure">
        {shown} of {total}
      </span>
    </RowMeta>
  );
}

/**
 * The stated appearance of a list that is loading, empty or failed, "n of total" and the "load
 * more" control. After "Load more", focus moves to the first new row.
 */
export function PagedBody<T>(props: {
  paged: Paged<T>;
  empty: string;
  what: string;
  /** Set when the view states its own count. */
  hideFigure?: boolean;
  children: (items: T[]) => ReactNode;
}) {
  const { paged } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const before = useRef<number | null>(null);
  const count = paged.items.length;
  useEffect(() => {
    if (before.current === null || count <= before.current) return;
    wrap.current?.querySelectorAll<HTMLElement>('[data-nav]')[before.current]?.focus();
    before.current = null;
  }, [count]);
  if (paged.status === 'loading') return <LoadingState>Loading {props.what}.</LoadingState>;
  if (paged.status === 'failed')
    return (
      <ErrorState role="status">
        Could not load {props.what}: {paged.error}
      </ErrorState>
    );
  if (paged.items.length === 0) return <EmptyState>{props.empty}</EmptyState>;
  return (
    <div ref={wrap}>
      {!props.hideFigure && <Figure shown={count} total={paged.total} />}
      {props.children(paged.items)}
      {paged.error !== null && (
        <ErrorState>
          Could not load more {props.what}: {paged.error}
        </ErrorState>
      )}
      {paged.hasMore && (
        <Button
          disabled={paged.loadingMore}
          onClick={() => {
            before.current = count;
            paged.loadMore();
          }}
        >
          {paged.loadingMore ? 'Loading.' : 'Load more'}
        </Button>
      )}
    </div>
  );
}

export function LoadedBody<T>(props: {
  loaded: Loaded<T>;
  what: string;
  children: (value: T) => ReactNode;
}) {
  const { loaded } = props;
  if (loaded.kind === 'loading') return <LoadingState>Loading {props.what}.</LoadingState>;
  if (loaded.kind === 'failed')
    return (
      <ErrorState role="status">
        Could not load {props.what}: {loaded.message}
      </ErrorState>
    );
  return <>{props.children(loaded.value)}</>;
}
