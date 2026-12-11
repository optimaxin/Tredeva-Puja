import { webBase } from "./web-url";

/** Deployed web app, used when EXPO_PUBLIC_WEB_URL is not set (frontend/.env.production NEXT_PUBLIC_APP_URL). */
export const DEFAULT_WEB_URL = "https://tredeva-puja.lubhansh-sharma.workers.dev";

/** `<web>/<locale>/<path>` for flows that stay on the web (hiring application, library playback). Never null. */
export function webLink(locale: string, path: string, base: string | null = webBase()): string {
  const root = base ?? DEFAULT_WEB_URL;
  return `${root}/${locale === "hi" ? "hi" : "en"}${path.startsWith("/") ? path : `/${path}`}`;
}
