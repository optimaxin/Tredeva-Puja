"use client";

import { useCallback, useEffect, useState } from "react";

export type ResourceState<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: unknown };

/**
 * Loads a collection once on mount. `reload()` shows the loading state; `refresh()` re-reads
 * silently (used after mutations so the list never flashes). `load` must be a stable function.
 */
export function useResource<T>(load: () => Promise<T>) {
  const [state, setState] = useState<ResourceState<T>>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => {
        if (!cancelled) setState({ status: "ready", data });
      },
      (error) => {
        if (!cancelled) setState({ status: "error", error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    load().then(
      (data) => setState({ status: "ready", data }),
      (error) => setState({ status: "error", error }),
    );
  }, [load]);

  /** Returns the fresh data, or throws. State only changes on success. */
  const refresh = useCallback(async () => {
    const data = await load();
    setState({ status: "ready", data });
    return data;
  }, [load]);

  return { state, reload, refresh };
}
