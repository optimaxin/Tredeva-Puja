import type { Quote, QuoteLine } from "@/lib/api/bookings";

/** The line's label in the active language (both always come from the API). */
export const quoteLineLabel = (line: QuoteLine, locale: string): string =>
  (locale === "hi" ? line.labelHi : line.labelEn) || line.labelEn || line.labelHi;

/** Contract invariant: the total is the sum of the lines. Used to flag a corrupt quote. */
export const quoteAddsUp = (quote: Quote): boolean =>
  quote.lines.reduce((sum, l) => sum + l.amountPaise, 0) === quote.totalPaise;

/** Same priced slot as before? Used to tell the customer when a re-quote changed the price. */
export const priceChanged = (before: Quote | null, after: Quote): boolean =>
  before !== null && before.totalPaise !== after.totalPaise;
