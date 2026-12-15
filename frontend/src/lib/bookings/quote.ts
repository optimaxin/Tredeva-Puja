import type { Quote, QuoteLine } from "@/lib/api/bookings";

/** The line's label in the active language (both always come from the API). */
export const quoteLineLabel = (line: QuoteLine, locale: string): string =>
  (locale === "hi" ? line.labelHi : line.labelEn) || line.labelEn || line.labelHi;

/**
 * Contract invariant: the lines add up to the price before GST, and the total is that plus the GST (charged on top).
 * Used to flag a corrupt quote.
 */
export const quoteAddsUp = (quote: Quote): boolean => {
  const lines = quote.lines.reduce((sum, l) => sum + l.amountPaise, 0);
  return lines === quote.taxablePaise && lines + quote.gstPaise === quote.totalPaise;
};

/** Same priced slot as before? Used to tell the customer when a re-quote changed the price. */
export const priceChanged = (before: Quote | null, after: Quote): boolean =>
  before !== null && before.totalPaise !== after.totalPaise;
