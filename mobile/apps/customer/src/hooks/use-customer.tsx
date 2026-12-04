import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth, useI18n } from "@tredeva/app-kit";
import { isApiError, type Locale, type Translate } from "@tredeva/shared";
import { createCustomerApi, type CustomerApi } from "../lib/api";
import { makeT } from "../lib/strings";

const ApiContext = createContext<CustomerApi | null>(null);

export function CustomerApiProvider({ children }: { children: ReactNode }) {
  const { send } = useAuth();
  const api = useMemo(() => createCustomerApi(send), [send]);
  return <ApiContext.Provider value={api}>{children}</ApiContext.Provider>;
}

export function useApi(): CustomerApi {
  const v = useContext(ApiContext);
  if (!v) throw new Error("useApi outside CustomerApiProvider");
  return v;
}

/** Translator with the mobile-only `m.*` keys on top of the shared catalogues. */
export function useT(): { t: Translate; locale: Locale } {
  const { t: shared, locale } = useI18n();
  return useMemo(() => ({ t: makeT(locale, shared), locale }), [shared, locale]);
}

/** User-facing message for any thrown error, through the shared identityErrors.* copy. */
export function errorMessage(t: Translate, error: unknown): string {
  const code = isApiError(error) ? error.code : "UNKNOWN";
  const key = `identityErrors.${code}`;
  const out = t(key);
  return out === key ? t("identityErrors.UNKNOWN") : out;
}

export interface Query<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  reload: () => void;
}

/** Minimal fetch-on-mount hook: re-runs when `deps` change, ignores stale results. `enabled=false` skips the fetch. */
export function useQuery<T>(fn: () => Promise<T>, deps: readonly unknown[], enabled = true): Query<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setLoading(true);
    fnRef.current().then(
      (d) => {
        if (!live) return;
        setData(d);
        setError(null);
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setError(e);
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, loading, error, reload };
}
