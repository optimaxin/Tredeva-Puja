/**
 * The "GST & tax" part of the chadawa config (`chadawa_config.data`): `gstOnFeeBps`, `receiptTaxNote` and `taxNotes`.
 * Older versions have no `receiptTaxNote` or `taxNotes`; every reader here copes with that. Blank text is never
 * sent: the key is left out, so the receipt falls back to its default wording.
 */
import { bpsToPercentText, percentTextToBps } from "@/lib/admin/config-form";

/** The keys the dedicated section owns (the generic fee editor leaves them out). */
export const TAX_KEYS = ["gstOnFeeBps", "receiptTaxNote", "taxNotes"] as const;

export const RECEIPT_TAX_NOTE_MAX = 600;
export const TAX_NOTES_MAX = 1000;
/** The API caps GST on the fee at 5000 bps (50 %). */
export const MAX_GST_BPS = 5000;

/** Is the optional text within its limit once trimmed (blank is fine: it is left out)? */
export const textWithinLimit = (text: string, max: number): boolean =>
  text.trim().length <= max;

/** "18" -> 1800; null when it is not a percentage from 0 to 50 with at most two decimals. */
export function gstPercentToBps(text: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim())) return null;
  const bps = percentTextToBps(text);
  return bps !== null && bps <= MAX_GST_BPS ? bps : null;
}

/** 1800 -> "18", 0 -> "0". A missing or odd value shows as "0". */
export function gstBpsToPercent(bps: unknown): string {
  return typeof bps === "number" && Number.isFinite(bps) ? bpsToPercentText(bps) : "0";
}

/** The three fields as the form shows them, from any version (missing ones are empty). */
export function readTaxFields(data: Record<string, unknown>) {
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    gstPercent: gstBpsToPercent(data["gstOnFeeBps"]),
    receiptTaxNote: text(data["receiptTaxNote"]),
    taxNotes: text(data["taxNotes"]),
  };
}

/** A copy of `data` with an optional text key set to the trimmed text, or REMOVED when it is blank. */
export function withOptionalText(
  data: Record<string, unknown>,
  key: "receiptTaxNote" | "taxNotes",
  text: string,
): Record<string, unknown> {
  const { [key]: _removed, ...rest } = data;
  void _removed;
  const trimmed = text.trim();
  return trimmed === "" ? rest : { ...rest, [key]: trimmed };
}
