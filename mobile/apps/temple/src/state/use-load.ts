import { useCallback, useEffect, useRef, useState } from "react";

export type LoadState<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: unknown };

/**
 * Loads data and reloads whenever `load` changes identity (wrap it in useCallback with the inputs as dependencies: a
 * new range or filter means a new `load`). While a newer `load` is in flight the state reads "loading", never the
 * previous inputs' data. `reload` retries; `refresh` re-reads silently (after a mutation).
 */
export function useLoad<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<{ forLoad: () => Promise<T>; state: LoadState<T> } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => {
        if (!cancelled) setResult({ forLoad: load, state: { status: "ready", data } });
      },
      (error: unknown) => {
        if (!cancelled) setResult({ forLoad: load, state: { status: "error", error } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [load, version]);

  const reload = useCallback(() => {
    setResult(null);
    setVersion((n) => n + 1);
  }, []);

  const refresh = useCallback(async () => {
    const data = await load();
    setResult({ forLoad: load, state: { status: "ready", data } });
    return data;
  }, [load]);

  const state: LoadState<T> = result && result.forLoad === load ? result.state : { status: "loading" };
  return { state, reload, refresh };
}

export interface PagedPage<T> {
  items: T[];
  nextCursor?: string | null;
}

/** A cursor-paginated list. `fetchPage(cursor)` must change identity when the filters change; "load more" appends. */
export function usePaged<T>(fetchPage: (cursor: string | null) => Promise<PagedPage<T>>) {
  const [result, setResult] = useState<{ forFetch: typeof fetchPage; items: T[]; nextCursor: string | null; error: unknown } | null>(null);
  const [version, setVersion] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const latest = useRef(fetchPage);
  useEffect(() => {
    latest.current = fetchPage;
  }, [fetchPage]);

  useEffect(() => {
    let cancelled = false;
    fetchPage(null).then(
      (page) => {
        if (cancelled) return;
        setMoreError(null);
        setResult({ forFetch: fetchPage, items: page.items, nextCursor: page.nextCursor ?? null, error: null });
      },
      (error: unknown) => {
        if (!cancelled) setResult({ forFetch: fetchPage, items: [], nextCursor: null, error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fetchPage, version]);

  const current = result && result.forFetch === fetchPage ? result : null;

  const loadMore = useCallback(async () => {
    if (!current || !current.nextCursor) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const page = await latest.current(current.nextCursor);
      setResult({ forFetch: current.forFetch, items: [...current.items, ...page.items], nextCursor: page.nextCursor ?? null, error: null });
    } catch (error) {
      setMoreError(error);
    } finally {
      setMoreBusy(false);
    }
  }, [current]);

  const reload = useCallback(() => {
    setResult(null);
    setVersion((n) => n + 1);
  }, []);

  const refresh = useCallback(async () => {
    const page = await latest.current(null);
    setResult({ forFetch: latest.current, items: page.items, nextCursor: page.nextCursor ?? null, error: null });
  }, []);

  return {
    loading: current === null,
    error: current?.error ?? null,
    items: current?.items ?? [],
    hasMore: Boolean(current?.nextCursor),
    loadMore,
    moreBusy,
    moreError,
    reload,
    refresh,
  };
}

/** Runs an async call with busy/error state. Resolves to the value or undefined if it threw (the message is in `error`). */
export function useAction(describe: (e: unknown) => string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> => {
      setBusy(true);
      setError(null);
      try {
        return { ok: true, value: await fn() };
      } catch (e) {
        setError(describe(e));
        return { ok: false, error: e };
      } finally {
        setBusy(false);
      }
    },
    [describe],
  );
  return { busy, error, setError, run };
}
