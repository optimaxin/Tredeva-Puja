/**
 * The ONE place the brand name is spelled. design.md writes "Trideva Puja";
 * the product owner's spelling is "Tredeva Puja". To change it, edit this
 * constant, then update the user-facing strings in messages/*.json that contain
 * the old spelling (src/lib/brand.test.ts lists every mismatch).
 */
export const BRAND_NAME = "Tredeva Puja";

/** Legal owner shown in the footer copyright. */
export const COMPANY_NAME = "OptiMaxin Solutions";

/** Splits "Tredeva Puja" into ["Tredeva", "Puja"] so the wordmark can accent the last word. */
export function splitBrandName(name: string = BRAND_NAME): {
  lead: string;
  accent: string;
} {
  const i = name.lastIndexOf(" ");
  return i === -1
    ? { lead: name, accent: "" }
    : { lead: name.slice(0, i), accent: name.slice(i + 1) };
}
