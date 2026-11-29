import { splitLocalePath } from "@/i18n/locales";

/** Where to go after sign-in when `next` is missing or unsafe. Locale-free. */
export const DEFAULT_AFTER_SIGN_IN = "/account";

/** The sign-in page itself: never a valid destination (it would loop). */
export const SIGN_IN_PATH = "/sign-in";

/** The pandit login page (email + password, login only). Also never a valid `next` destination. */
export const PANDIT_SIGN_IN_PATH = "/pandit/sign-in";

/** The temple portal login page (email + password, login only). Also never a valid `next` destination. */
export const TEMPLE_SIGN_IN_PATH = "/temple-portal/sign-in";

const SYNTHETIC_ORIGIN = "http://redirect-check.invalid";

/**
 * Returns a same-origin, locale-free relative path that is safe to redirect to, or `fallback`.
 *
 * Accepts only strings that start with a single "/" (so "//evil.test", "/\evil.test",
 * "https://evil.test", "javascript:..." and bare "evil.test" are all rejected), contain no
 * control characters or backslashes, and still resolve to the same origin when parsed.
 * A leading locale segment ("/hi/account") is stripped because the next-intl router adds it.
 * The fragment is dropped. This is a UX safeguard against open redirects, not authorisation.
 */
export function safeNextPath(
  value: string | null | undefined,
  fallback: string = DEFAULT_AFTER_SIGN_IN,
): string {
  if (typeof value !== "string") return fallback;
  const raw = value.trim();
  if (raw === "" || raw.length > 2048) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;

  let url: URL;
  try {
    url = new URL(raw, SYNTHETIC_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== SYNTHETIC_ORIGIN) return fallback;
  // Percent-encoded slashes/backslashes in the first segment can smuggle a host past naive checks.
  if (/^\/+(%2f|%5c)/i.test(raw)) return fallback;

  const { rest } = splitLocalePath(url.pathname);
  if (rest === SIGN_IN_PATH || rest.startsWith(`${SIGN_IN_PATH}/`)) return fallback;
  if (rest === PANDIT_SIGN_IN_PATH || rest.startsWith(`${PANDIT_SIGN_IN_PATH}/`))
    return fallback;
  if (rest === TEMPLE_SIGN_IN_PATH || rest.startsWith(`${TEMPLE_SIGN_IN_PATH}/`))
    return fallback;
  return `${rest}${url.search}`;
}

/** Builds the sign-in URL (locale-free) that returns to `next` afterwards. */
export function signInHref(next?: string | null): string {
  const safe = next ? safeNextPath(next, "") : "";
  return safe ? `${SIGN_IN_PATH}?next=${encodeURIComponent(safe)}` : SIGN_IN_PATH;
}

/** Builds the pandit login URL (locale-free) that returns to `next` afterwards. */
export function panditSignInHref(next?: string | null): string {
  const safe = next ? safeNextPath(next, "") : "";
  return safe
    ? `${PANDIT_SIGN_IN_PATH}?next=${encodeURIComponent(safe)}`
    : PANDIT_SIGN_IN_PATH;
}

/** Builds the temple portal login URL (locale-free) that returns to `next` afterwards. */
export function templeSignInHref(next?: string | null): string {
  const safe = next ? safeNextPath(next, "") : "";
  return safe
    ? `${TEMPLE_SIGN_IN_PATH}?next=${encodeURIComponent(safe)}`
    : TEMPLE_SIGN_IN_PATH;
}
