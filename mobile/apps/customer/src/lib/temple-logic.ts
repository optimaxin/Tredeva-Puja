/**
 * Pure temple / chadava rules, ported from frontend/src/lib/temples/{amount,sankalp,format}.ts and the slot helpers of
 * components/temples/temple-booking-flow.tsx. Amounts are integer paise; no floating point.
 */
import { isApiError } from "@tredeva/shared";
import { istDateKey } from "./time";
import type { ChadawaQuote, Offering, TempleSlot, TempleSummary } from "./types-discover";

// ---- money --------------------------------------------------------------------------------------------------------
/** Backend cap of a manual amount, in paise (lib/bookings/money.ts MAX_MANUAL_REFUND_PAISE). */
export const MAX_MANUAL_AMOUNT_PAISE = 100_000_000;

/** Rupees typed ("500", "499.50", "1,200") to integer paise, or null when not a positive amount with at most two decimals. */
export function parseRupeesToPaise(text: string, maxPaise: number = MAX_MANUAL_AMOUNT_PAISE): number | null {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/,/g, ""));
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return paise >= 1 && paise <= maxPaise ? paise : null;
}

export type AmountProblem = "empty" | "format" | "below" | "above";
export type AmountCheck = { ok: true; paise: number } | { ok: false; problem: AmountProblem };

/** A custom offering amount typed in rupees, checked against the offering's own min and max (inclusive). */
export function checkCustomAmount(text: string, offering: Pick<Offering, "minPaise" | "maxPaise">): AmountCheck {
  if (text.trim() === "") return { ok: false, problem: "empty" };
  const paise = parseRupeesToPaise(text, MAX_MANUAL_AMOUNT_PAISE);
  if (paise === null) return { ok: false, problem: "format" };
  if (paise < offering.minPaise) return { ok: false, problem: "below" };
  if (paise > offering.maxPaise) return { ok: false, problem: "above" };
  return { ok: true, paise };
}

/** The amount to send for an offering, or null while a custom amount is not valid yet. */
export function offeringAmount(offering: Offering, customText: string): number | null {
  if (offering.amountPaise !== null) return offering.amountPaise;
  const check = checkCustomAmount(customText, offering);
  return check.ok ? check.paise : null;
}

/** total = offering + fee, all whole non-negative paise. A quote that does not add up is never offered for payment. */
export function isConsistentQuote(quote: Pick<ChadawaQuote, "offeringPaise" | "feePaise" | "totalPaise">): boolean {
  const { offeringPaise, feePaise, totalPaise } = quote;
  return (
    [offeringPaise, feePaise, totalPaise].every((n) => Number.isInteger(n) && n >= 0) &&
    offeringPaise > 0 &&
    offeringPaise + feePaise === totalPaise
  );
}

/** Payable right now: adds up and has not expired. */
export function isPayable(quote: ChadawaQuote, nowMs: number): boolean {
  return isConsistentQuote(quote) && new Date(quote.expiresAt).getTime() - nowMs > 0;
}

/** `details.quote` of a 409 QUOTE_EXPIRED from `pay`: the fresh quote the API already made, or null. */
export function quoteFromError(error: unknown): ChadawaQuote | null {
  if (!isApiError(error) || error.code !== "QUOTE_EXPIRED") return null;
  const quote = (error.details as { quote?: unknown } | undefined)?.quote;
  if (!quote || typeof quote !== "object") return null;
  const q = quote as Partial<ChadawaQuote>;
  return typeof q.quoteId === "string" &&
    typeof q.offeringPaise === "number" &&
    typeof q.feePaise === "number" &&
    typeof q.totalPaise === "number" &&
    typeof q.expiresAt === "string"
    ? ({ feeGstPaise: 0, currency: "INR", ...q } as ChadawaQuote)
    : null;
}

// ---- sankalp names ------------------------------------------------------------------------------------------------
export const MAX_SANKALP_TEXT_LENGTH = 300;
export const MAX_SANKALP_NAMES = 10;
export const MAX_SANKALP_NAME_LENGTH = 80;

/** Trimmed, non-empty, de-duplicated (case-insensitive), capped. */
export function cleanNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim().replace(/\s+/g, " ").slice(0, MAX_SANKALP_NAME_LENGTH);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length === MAX_SANKALP_NAMES) break;
  }
  return out;
}

/** The chadawa request field: names joined with ", ", cut at 300 characters; omitted when there are none. */
export function serializeNames(names: readonly string[]): string | undefined {
  const kept: string[] = [];
  let length = 0;
  for (const name of cleanNames(names)) {
    const next = length + (kept.length > 0 ? 2 : 0) + name.length;
    if (next > MAX_SANKALP_TEXT_LENGTH) break;
    kept.push(name);
    length = next;
  }
  return kept.length > 0 ? kept.join(", ") : undefined;
}

/** The temple puja booking request field (an array): omitted when there are no names. */
export function serializeNameList(names: readonly string[]): string[] | undefined {
  const clean = cleanNames(names);
  return clean.length > 0 ? clean : undefined;
}

// ---- directory ----------------------------------------------------------------------------------------------------
export const pickName = (en: string, hi: string | null | undefined, locale: string) => (locale === "hi" && hi ? hi : en);
export const templeName = (t: Pick<TempleSummary, "name" | "nameHi">, locale: string) => pickName(t.name, t.nameHi, locale);

export interface TempleFilter {
  city: string;
  deity: string;
  q: string;
}

/** Client-side filter over the full list: city, deity slug and a name/city/description search. */
export function filterTemples<T extends TempleSummary>(items: readonly T[], f: TempleFilter): T[] {
  const q = f.q.trim().toLocaleLowerCase();
  return items.filter((t) => {
    if (f.city && t.city !== f.city) return false;
    if (f.deity && !t.deitySlugs.includes(f.deity)) return false;
    if (!q) return true;
    return [t.name, t.nameHi ?? "", t.city, t.state ?? "", t.description ?? ""].join(" ").toLocaleLowerCase().includes(q);
  });
}
export const distinctCities = (items: readonly TempleSummary[]): string[] =>
  [...new Set(items.map((t) => t.city))].sort((a, b) => a.localeCompare(b));
export const distinctDeities = (items: readonly TempleSummary[]): string[] =>
  [...new Set(items.flatMap((t) => t.deitySlugs))].sort();

/** The chadawa temple picker offers a search box only above this many temples (web: more than 6). */
export const TEMPLE_SEARCH_THRESHOLD = 6;
/** Chadawa temple picker filter: name, Hindi name or city. */
export function filterTempleChoices(items: readonly TempleSummary[], text: string): TempleSummary[] {
  const q = text.trim().toLocaleLowerCase();
  return q ? items.filter((x) => `${x.name} ${x.nameHi ?? ""} ${x.city}`.toLocaleLowerCase().includes(q)) : [...items];
}

// ---- temple puja slots --------------------------------------------------------------------------------------------
/** How far ahead the slot picker looks. */
export const SLOT_WINDOW_DAYS = 30;

/** Slots grouped by IST calendar day, in time order. */
export function groupSlotsByDay(slots: readonly TempleSlot[]): Map<string, TempleSlot[]> {
  const days = new Map<string, TempleSlot[]>();
  for (const slot of [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const key = istDateKey(new Date(slot.startsAt));
    days.set(key, [...(days.get(key) ?? []), slot]);
  }
  return days;
}
export const isSlotBookable = (slot: TempleSlot): boolean => slot.status === "open" && slot.seatsLeft > 0;

/** "varanasi" -> "Varanasi", "kashi-vishwanath" -> "Kashi Vishwanath". Only a fallback for an unknown deity slug. */
export function humanizeSlug(slug: string): string {
  return slug.split("-").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** A temple's deity chips: the catalog's name for each slug, else the humanised slug. */
export function deityLabel(slug: string, names: ReadonlyMap<string, string>): string {
  return names.get(slug) ?? humanizeSlug(slug);
}
