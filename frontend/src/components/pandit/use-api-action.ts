"use client";

import { useCallback, useState } from "react";
import { useIdentityErrorMessage } from "@/components/account/feedback";

/**
 * Runs an async API call with busy/error state. Returns the result, or undefined if it threw
 * (the translated message is in `error`).
 */
export function useApiAction() {
  const describe = useIdentityErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async <T>(
      fn: () => Promise<T>,
    ): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> => {
      setBusy(true);
      setError(null);
      try {
        const value = await fn();
        return { ok: true, value };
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
