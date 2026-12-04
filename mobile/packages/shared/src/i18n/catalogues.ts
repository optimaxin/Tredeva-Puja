import en from "./generated/en.json";
import hi from "./generated/hi.json";
import type { Locale, Messages } from "./index";

/** Generated copies of frontend/messages/*.json (see scripts/sync-messages.mjs). */
export const catalogues: Record<Locale, Messages> = { en: en as Messages, hi: hi as Messages };
