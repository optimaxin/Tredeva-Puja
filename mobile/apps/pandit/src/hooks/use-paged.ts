import { useCallback, useEffect, useRef, useState } from "react";

/** Cursor-paged list: first page on mount, `more` appends the next. `head` keeps the first response (totals etc.). */
export function usePaged<P extends { items: unknown[]; nextCursor: string | null }>(fetchPage: (cursor: string | null) => Promise<P>) {
  type I = P["items"][number];
  const [items, setItems] = useState<I[]>([]);
  const [head, setHead] = useState<P | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [moreBusy, setMoreBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const p = await fetchPage(null);
      if (!alive.current) return;
      setHead(p);
      setItems(p.items);
      setCursor(p.nextCursor);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const more = useCallback(async () => {
    if (!cursor || moreBusy) return;
    setMoreBusy(true);
    try {
      const p = await fetchPage(cursor);
      if (!alive.current) return;
      setItems((cur) => [...cur, ...p.items]);
      setCursor(p.nextCursor);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      if (alive.current) setMoreBusy(false);
    }
  }, [cursor, moreBusy, fetchPage]);

  return { items, head, loading, error, hasMore: cursor !== null, more, moreBusy, reload };
}
