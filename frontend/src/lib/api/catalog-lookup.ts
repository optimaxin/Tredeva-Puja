/**
 * Public catalog reads for admin pickers (deity, puja, festival ids on a library video). The
 * routes are the public Phase 4 ones, so no extra permission is needed.
 */
import type {
  DeitySummary,
  FestivalSummary,
  PujaSummary,
} from "@/lib/catalog/types";
import { createSender, query, type ApiOptions } from "./send";

export function createCatalogLookupApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    deities: async () =>
      (await send<{ items: DeitySummary[] }>("GET", "/catalog/deities")).items,
    festivals: async () =>
      (await send<{ items: FestivalSummary[] }>("GET", "/catalog/festivals")).items,
    /** Follows the cursor (a few hundred rows at most). */
    pujas: async (): Promise<PujaSummary[]> => {
      const out: PujaSummary[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 20; i++) {
        const page: { items: PujaSummary[]; nextCursor: string | null } = await send(
          "GET",
          `/pujas${query({ limit: 50, cursor })}`,
        );
        out.push(...page.items);
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      return out;
    },
  };
}
export type CatalogLookupApi = ReturnType<typeof createCatalogLookupApi>;
export const catalogLookupApi: CatalogLookupApi = createCatalogLookupApi();
