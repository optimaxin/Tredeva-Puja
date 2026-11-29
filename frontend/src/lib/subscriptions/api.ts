import { getApiBaseUrl } from "@/lib/api/client";
import type { Fetched } from "@/lib/catalog/api";
import type { Plan } from "./types";

/** ISR window for the public plans read. */
export const PLANS_REVALIDATE = 300;

function baseUrl(): string {
  const internal = process.env.API_URL?.trim();
  return internal ? internal.replace(/\/+$/, "") : getApiBaseUrl();
}

/** GET /subscriptions/plans on the server (ISR). Tolerates a bare array or `{ items }`. */
export async function getPlans(): Promise<Fetched<Plan[]>> {
  try {
    const res = await fetch(`${baseUrl()}/api/v1/subscriptions/plans`, {
      next: { revalidate: PLANS_REVALIDATE, tags: ["subscriptions"] },
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });
    if (res.status === 404) return { status: "notfound" };
    if (!res.ok) return { status: "unavailable" };
    const body = (await res.json()) as Plan[] | { items: Plan[] };
    return { status: "ok", data: Array.isArray(body) ? body : body.items };
  } catch {
    return { status: "unavailable" };
  }
}

/** The plan to feature: yearly when it exists, as the page's "best value". */
export function splitPlans(plans: readonly Plan[]): { monthly?: Plan; yearly?: Plan } {
  return {
    monthly: plans.find((p) => p.period === "monthly"),
    yearly: plans.find((p) => p.period === "yearly"),
  };
}
