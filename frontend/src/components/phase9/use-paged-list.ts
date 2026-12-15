"use client";

import { useCallback, useState } from "react";
import { useKeyedResource } from "@/components/account/use-keyed-resource";

export interface PagedData<T> {
  items: T[];
  nextCursor: string | null;
}

export type PagedState<T> =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready"; items: T[]; nextCursor: string | null };

/**
 * A cursor-paginated list that restarts when `key` (the filter set) changes. `fetchPage` receives
 * the cursor (undefined for the first page). `reload()` starts over (after a mutation); `more()`
 * appends the next page and keeps the list on a failed page so the next press retries.
 */
export function usePagedList<T, P extends PagedData<T> = PagedData<T>>(
  key: string,
  fetchPage: (cursor: string | undefined) => Promise<P>,
) {
  const [generation, setGeneration] = useState(0);
  const fullKey = `${key}#${generation}`;
  const { state: first, reload: retry } = useKeyedResource(fullKey, () =>
    fetchPage(undefined),
  );
  const [extra, setExtra] = useState<{
    key: string;
    items: T[];
    nextCursor: string | null;
  } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const added = extra && extra.key === fullKey ? extra : null;

  const state: PagedState<T> =
    first.status === "ready"
      ? {
          status: "ready",
          items: [...first.data.items, ...(added?.items ?? [])],
          nextCursor: added ? added.nextCursor : first.data.nextCursor,
        }
      : first;

  const more = useCallback(async () => {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const page = await fetchPage(state.nextCursor);
      setExtra({
        key: fullKey,
        items: [...(added?.items ?? []), ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (e) {
      setMoreError(e);
    } finally {
      setMoreBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status === "ready" ? state.nextCursor : null, fullKey, added]);

  const reload = useCallback(() => setGeneration((n) => n + 1), []);
  /** The first page as the API sent it (for fields next to the items, like a balance). */
  const head: P | null = first.status === "ready" ? first.data : null;
  return { state, head, reload, retry, more, moreBusy, moreError };
}
