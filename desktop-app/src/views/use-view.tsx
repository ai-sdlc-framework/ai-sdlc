import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { EventSource } from '@ai-sdlc/control-contract';
import { Button, EmptyState, ErrorState, LoadingState } from '../design/index.js';
import type { ViewApi } from '../service.js';

/** A view never asks for more than this many items in one call. */
export const PAGE_SIZE = 25;
/** The largest piece of text a view asks for in one call. */
export const TEXT_BYTES = 16 * 1024;

export interface ViewProps {
  api: ViewApi;
  project: string;
}

/** Bumps a counter whenever a change event of the project names one of `sources`. */
export function useRefreshOn(api: ViewApi, project: string, sources: readonly EventSource[]) {
  const [version, setVersion] = useState(0);
  const key = sources.join(',');
  useEffect(
    () =>
      api.subscribeEvents((e) => {
        if (e.project === project && key.split(',').includes(e.source)) setVersion((v) => v + 1);
      }),
    [api, project, key],
  );
  return version;
}

export type Loaded<T> =
  { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; value: T };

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
      (e: unknown) => live && setState({ kind: 'failed', message: messageOf(e) }),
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

/** The first page, then more on demand. A refresh starts again from the first page. */
export function usePaged<T>(
  fetchPage: (cursor: string | undefined) => Promise<Page<T>>,
  deps: readonly unknown[],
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

/** The stated appearance of a list that is loading, empty or failed, and the "load more" control. */
export function PagedBody<T>(props: {
  paged: Paged<T>;
  empty: string;
  what: string;
  children: (items: T[]) => ReactNode;
}) {
  const { paged } = props;
  if (paged.status === 'loading') return <LoadingState>Loading {props.what}.</LoadingState>;
  if (paged.status === 'failed')
    return (
      <ErrorState>
        Could not load {props.what}: {paged.error}
      </ErrorState>
    );
  if (paged.items.length === 0) return <EmptyState>{props.empty}</EmptyState>;
  return (
    <>
      {props.children(paged.items)}
      {paged.error !== null && (
        <ErrorState>
          Could not load more {props.what}: {paged.error}
        </ErrorState>
      )}
      {paged.hasMore && (
        <Button disabled={paged.loadingMore} onClick={paged.loadMore}>
          {paged.loadingMore ? 'Loading.' : 'Load more'}
        </Button>
      )}
    </>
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
      <ErrorState>
        Could not load {props.what}: {loaded.message}
      </ErrorState>
    );
  return <>{props.children(loaded.value)}</>;
}
