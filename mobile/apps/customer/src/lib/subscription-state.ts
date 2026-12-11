/** Ported from frontend/src/lib/subscriptions/checkout.ts and components/subscriptions/subscription-view.tsx. */
import type { MySubscription, SubscriptionStatus } from "./types-account";

/** Price per month in paise for a plan (a yearly plan shows its monthly equivalent). */
export const perMonthPaise = (period: string, amountPaise: number): number => (period === "yearly" ? Math.round(amountPaise / 12) : amountPaise);

/** Whole percent saved by the yearly plan against twelve monthly payments (0 when it is not cheaper). */
export function yearlySavingPercent(monthlyPaise: number, yearlyPaise: number): number {
  const full = monthlyPaise * 12;
  if (full <= 0 || yearlyPaise >= full) return 0;
  return Math.round(((full - yearlyPaise) / full) * 100);
}

/** Cancel at cycle end is offered only for a live subscription that has not already asked to cancel. */
export function isCancellable(sub: { status: SubscriptionStatus; cancelAtCycleEnd?: boolean } | undefined): boolean {
  return !!sub && !sub.cancelAtCycleEnd && ["active", "authenticated", "pending"].includes(sub.status);
}
/** "Ends on" instead of "Renews on" once cancelled, scheduled to cancel, or halted. */
export const endsInsteadOfRenews = (sub: { status: SubscriptionStatus; cancelAtCycleEnd?: boolean }): boolean =>
  !!sub.cancelAtCycleEnd || sub.status === "cancelled" || sub.status === "halted";

export const POLL_INTERVAL_MS = 3000;
export const POLL_TIMEOUT_MS = 90_000;

/**
 * Polls `me()` until the viewer has premium. The checkout callback is only a hint (state moves on verified webhooks), so
 * success is confirmed by polling. A failed poll is not fatal; the loop ends at the timeout.
 */
export async function pollUntilPremium(args: {
  me: () => Promise<MySubscription>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  intervalMs?: number;
  timeoutMs?: number;
  signal?: { aborted: boolean };
}): Promise<{ kind: "premium"; me: MySubscription } | { kind: "timeout" } | { kind: "aborted" }> {
  const sleep = args.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = args.now ?? Date.now;
  const interval = args.intervalMs ?? POLL_INTERVAL_MS;
  const deadline = now() + (args.timeoutMs ?? POLL_TIMEOUT_MS);
  for (;;) {
    if (args.signal?.aborted) return { kind: "aborted" };
    try {
      const me = await args.me();
      if (me.premium) return { kind: "premium", me };
    } catch {
      // Keep polling: a blip must not turn a paid checkout into an error screen.
    }
    if (now() + interval > deadline) return { kind: "timeout" };
    await sleep(interval);
  }
}
