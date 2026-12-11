import { useCallback, useEffect, useRef, useState } from "react";

export interface Paged<T> {
  items: T[];
  loading: boolean;
  loadingMore: boolean;
  error: unknown;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}

/** Cursor pagination: refetches page one when `deps` change, ignores stale answers, appends on `loadMore`. */
export function usePaged<T>(
  fetchPage: (cursor: string | null) => Promise<{ items: T[]; nextCursor: string | null }>,
  deps: readonly unknown[],
  enabled = true,
): Paged<T> {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const gen = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const mine = ++gen.current;
    setLoading(true);
    setError(null);
    fetchRef.current(null).then(
      (p) => {
        if (mine !== gen.current) return;
        setItems(p.items);
        setCursor(p.nextCursor);
        setLoading(false);
      },
      (e) => {
        if (mine !== gen.current) return;
        setError(e);
        setLoading(false);
      },
    );
    return () => {
      gen.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);

  const loadMore = useCallback(() => {
    if (!cursor || loading || loadingMore) return;
    const mine = gen.current;
    setLoadingMore(true);
    fetchRef.current(cursor).then(
      (p) => {
        if (mine !== gen.current) return;
        setItems((prev) => [...prev, ...p.items]);
        setCursor(p.nextCursor);
        setLoadingMore(false);
      },
      (e) => {
        if (mine !== gen.current) return;
        setError(e);
        setLoadingMore(false);
      },
    );
  }, [cursor, loading, loadingMore]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { items, loading, loadingMore, error, hasMore: cursor !== null, loadMore, reload };
}
