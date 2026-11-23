import { createHiringApi } from "@/lib/api/hiring";
import { loadStoredHiring } from "./token-store";

/** Shared public client: reads the applicant's token from this browser at call time. */
export const hiringApi = createHiringApi({
  getAccessToken: () => loadStoredHiring()?.accessToken ?? null,
});
