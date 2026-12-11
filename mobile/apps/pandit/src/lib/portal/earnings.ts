/** Display rules from frontend/src/components/payouts/earnings-view.tsx. */
export type Tone = "ok" | "warn" | "error" | "info";

export const EARNING_TONE: Record<string, Tone> = { held: "warn", payable: "warn", batched: "warn", paid: "ok", failed: "error", cancelled: "info" };
export const PAYOUT_TONE: Record<string, Tone> = {
  scheduled: "warn",
  sending: "warn",
  queued: "warn",
  processing: "warn",
  processed: "ok",
  failed: "error",
  reversed: "error",
  cancelled: "info",
};
export const earningTone = (s: string): Tone => EARNING_TONE[s] ?? "info";
export const payoutTone = (s: string): Tone => PAYOUT_TONE[s] ?? "info";

/** Title of one earning row: a bonus is "Bonus"; else "puja · code", else the generic word. */
export function earningTitle(e: { kind: string; pujaName: string | null; bookingCode: string | null }): "bonus" | "earning" | string {
  if (e.kind === "bonus") return "bonus";
  return [e.pujaName, e.bookingCode].filter(Boolean).join(" · ") || "earning";
}

/** A held earning shows when it becomes payable; others show their creation time. */
export const earningDateField = (status: string): "payableAt" | "createdAt" => (status === "held" ? "payableAt" : "createdAt");
