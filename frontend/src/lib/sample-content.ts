/**
 * Sample (placeholder) content gate.
 *
 * Marketing sections that need real data — statistics, testimonials, partner temples,
 * puja catalogue, prices — render SAMPLE data only when NEXT_PUBLIC_SHOW_SAMPLE_CONTENT=true
 * (local dev and staging). In production it is false, so no invented numbers, reviews or
 * prices are ever shown to the public. Sample data lives in src/content/sample/*.
 *
 * Usage: `if (!SHOW_SAMPLE_CONTENT) return null;` or render an honest "launching soon" state.
 */
export const SHOW_SAMPLE_CONTENT = process.env.NEXT_PUBLIC_SHOW_SAMPLE_CONTENT === "true";
