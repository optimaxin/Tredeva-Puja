import { BRAND_NAME } from "./brand";

export const SITE_NAME = BRAND_NAME;

/**
 * Public base URL of this site. The domain is not decided yet, so it always
 * comes from NEXT_PUBLIC_APP_URL (never hardcoded). Falls back to localhost for dev.
 */
export function getAppUrl(
  value: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
): URL {
  try {
    if (value?.trim()) return new URL(value.trim());
  } catch {
    // fall through to the dev default
  }
  return new URL("http://localhost:3000");
}
