/**
 * Where the web product lives, for the few things that cannot run natively yet (invoice / receipt PDF download,
 * LiveKit video and voice, temple streams are opened through the system browser instead). Configure with
 * EXPO_PUBLIC_WEB_URL (the same value as the web app's NEXT_PUBLIC_APP_URL); without it these links are hidden.
 */
export function webBase(): string | null {
  const raw = process.env.EXPO_PUBLIC_WEB_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** `<web>/<locale>/<path>` (the web uses localePrefix "always"), or null when no web URL is configured. */
export function webUrl(locale: string, path: string, base: string | null = webBase()): string | null {
  if (!base) return null;
  return `${base}/${locale === "hi" ? "hi" : "en"}${path.startsWith("/") ? path : `/${path}`}`;
}
