"use client";

import { useCallback, useEffect, useState } from "react";

type Settled<T> =
  | { key: string; attempt: number; ok: true; data: T }
  | { key: string; attempt: number; ok: false; error: unknown };

export type KeyedState<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: unknown };

/**
 * Loads a value for a `key` (a filter set, say) and reloads when the key changes. The state is
 * "loading" whenever the settled result belongs to another key, so nothing calls setState
 * synchronously inside the effect. `reload()` retries the same key. `load` may change identity
 * every render; only `key` decides when to fetch.
 */
export function useKeyedResource<T>(key: string, load: () => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<Settled<T> | null>(null);

  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => !cancelled && setSettled({ key, attempt, ok: true, data }),
      (error) => !cancelled && setSettled({ key, attempt, ok: false, error }),
    );
    return () => {
      cancelled = true;
    };
    // `load` is intentionally not a dependency: the key stands for everything it closes over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const current =
    settled && settled.key === key && settled.attempt === attempt ? settled : null;
  const state: KeyedState<T> = !current
    ? { status: "loading" }
    : current.ok
      ? { status: "ready", data: current.data }
      : { status: "error", error: current.error };
  return { state, reload };
}
