/** Offer list helpers for the full-screen alert. Pure. */

export interface OfferLike {
  id: string;
  bookingId: string;
  status: string;
  expiresAt: string;
}

export const secondsLeft = (expiresAt: string, now: number): number =>
  Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));

/** Live offers only: still `offered` and not past their expiry (the server may lag a few seconds). */
export function liveOffers<T extends OfferLike>(items: T[], now: number): T[] {
  return items
    .filter((o) => o.status === "offered" && Date.parse(o.expiresAt) > now)
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

/** Offers not yet announced to the pandit (drives the sound + full-screen alert exactly once per offer). */
export function unseenOffers<T extends OfferLike>(items: T[], seen: ReadonlySet<string>): T[] {
  return items.filter((o) => !seen.has(o.id));
}

/** The offer to show on the alert: the one closest to expiring, since that is the one at risk of being lost. */
export function alertOffer<T extends OfferLike>(items: T[]): T | null {
  return items[0] ?? null;
}

/** "2:05" */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
