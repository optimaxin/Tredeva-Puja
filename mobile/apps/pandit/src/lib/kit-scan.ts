/** QR scanning helpers: the same code must not be submitted twice in a row while a request is in flight. */

/** Debounces repeated camera callbacks for the same payload. */
export function createScanGate(cooldownMs = 4000, now: () => number = Date.now) {
  let last: { payload: string; at: number } | null = null;
  return {
    /** True when this payload should be sent now. */
    accept(payload: string): boolean {
      const p = payload.trim();
      if (!p || p.length > 200) return false;
      const t = now();
      if (last && last.payload === p && t - last.at < cooldownMs) return false;
      last = { payload: p, at: t };
      return true;
    },
    reset() {
      last = null;
    },
  };
}
