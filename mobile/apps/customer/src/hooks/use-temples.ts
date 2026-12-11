import { useMemo } from "react";
import { useApi, useQuery } from "./use-customer";
import type { TempleSummary } from "../lib/types-discover";

/** Every bookable temple, following the cursor (the web reads up to 20 pages; a few dozen rows at launch). */
export function useAllTemples() {
  const api = useApi();
  return useQuery(async () => {
    const items: TempleSummary[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const r: { items: TempleSummary[]; nextCursor: string | null } = await api.discover.temples.list({ cursor });
      items.push(...r.items);
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    return items;
  }, [api]);
}

/** slug -> localised name of every deity in the catalog. */
export function useDeityNames(locale: string): ReadonlyMap<string, string> {
  const api = useApi();
  const q = useQuery(() => api.discover.catalog.deities(), [api]);
  return useMemo(() => new Map((q.data ?? []).map((d) => [d.slug, locale === "hi" && d.nameHi ? d.nameHi : d.nameEn])), [q.data, locale]);
}
