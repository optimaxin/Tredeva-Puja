import { useCallback, useEffect, useRef, useState } from "react";

export type ResourceState<T> = { status: "loading" } | { status: "error"; error: unknown } | { status: "ready"; data: T };

/** Loads once on mount (and when `load` changes). `reload` shows the spinner; `refresh` keeps current data on screen. */
export function useResource<T>(load: () => Promise<T>) {
  const [state, setState] = useState<ResourceState<T>>({ status: "loading" });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback(
    async (silent: boolean) => {
      if (!silent) setState({ status: "loading" });
      try {
        const data = await load();
        if (alive.current) setState({ status: "ready", data });
      } catch (error) {
        // A failed silent refresh keeps what is on screen.
        if (alive.current) setState((s) => (silent && s.status === "ready" ? s : { status: "error", error }));
      }
    },
    [load],
  );
  useEffect(() => {
    void run(false);
  }, [run]);
  const reload = useCallback(() => void run(false), [run]);
  const refresh = useCallback(() => run(true), [run]);
  const set = useCallback((data: T) => setState({ status: "ready", data }), []);
  return { state, reload, refresh, set };
}
