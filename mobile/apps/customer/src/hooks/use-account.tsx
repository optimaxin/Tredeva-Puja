import { Stack } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Locale, Translate } from "@tredeva/shared";
import { useApi, useT } from "./use-customer";
import { makeAccountT } from "../lib/strings-account";

/** Translator with the account-only `ma.*` keys on top of the app translator (m.* + web catalogues). */
export function useTA(): { t: Translate; locale: Locale } {
  const { t: base, locale } = useT();
  return useMemo(() => ({ t: makeAccountT(locale, base), locale }), [base, locale]);
}

/** The account-side API (`api.account`). */
export function useAccountApi() {
  return useApi().account;
}

/** Sets the native header title of the current route (the root Stack is owned elsewhere). */
export function ScreenTitle({ title }: { title: string }) {
  return <Stack.Screen options={{ title }} />;
}

export interface PagedState<T> {
  items: T[];
  head: unknown;
  loading: boolean;
  loadingMore: boolean;
  error: unknown;
  moreError: unknown;
  hasMore: boolean;
  reload: () => void;
  more: () => void;
}

/**
 * Cursor-paged list: first page on mount (and whenever `deps` change), "load more" appends. `head` keeps the whole first
 * response (e.g. the loyalty balance). Mirrors the web's usePagedList / BookingList state machine.
 */
export function usePaged<T, P extends { items: T[]; nextCursor: string | null }>(
  fetchPage: (cursor: string | null) => Promise<P>,
  deps: readonly unknown[],
  enabled = true,
): PagedState<T> & { head: P | null } {
  const [items, setItems] = useState<T[]>([]);
  const [head, setHead] = useState<P | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setLoading(true);
    setError(null);
    fetchRef.current(null).then(
      (p) => {
        if (!live) return;
        setItems(p.items);
        setHead(p);
        setCursor(p.nextCursor);
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setError(e);
        setLoading(false);
      },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);

  const more = useCallback(() => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    fetchRef.current(cursor).then(
      (p) => { setItems((cur) => [...cur, ...p.items]); setCursor(p.nextCursor); setLoadingMore(false); },
      (e) => { setMoreError(e); setLoadingMore(false); },
    );
  }, [cursor, loadingMore]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { items, head, loading, loadingMore, error, moreError, hasMore: cursor !== null, reload, more };
}

/** The translation for `key`, or `fallback` when the catalogue has none (web labelOr). */
export function labelOr(t: Translate, key: string, fallback: string): string {
  const out = t(key);
  return out === key ? fallback : out;
}
