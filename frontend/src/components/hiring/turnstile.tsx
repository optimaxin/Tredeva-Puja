"use client";

import { useEffect, useRef } from "react";

interface TurnstileApi {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
      language?: string;
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("no-turnstile"));
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("turnstile-load-failed"));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/** The public Turnstile site key, or null when the challenge is not configured. */
export function getTurnstileSiteKey(
  value: string | undefined = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
): string | null {
  const key = value?.trim();
  return key ? key : null;
}

/**
 * Cloudflare Turnstile. Loads the script only when mounted (so only when a site key exists),
 * reports the token through `onToken` and null when it expires or fails.
 */
export function Turnstile({
  siteKey,
  language,
  onToken,
}: {
  siteKey: string;
  language?: string;
  onToken: (token: string | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  useEffect(() => {
    callback.current = onToken;
  });

  useEffect(() => {
    let widgetId: string | null = null;
    let api: TurnstileApi | null = null;
    let cancelled = false;
    loadTurnstile().then(
      (loaded) => {
        if (cancelled || !host.current) return;
        api = loaded;
        widgetId = loaded.render(host.current, {
          sitekey: siteKey,
          language,
          callback: (token) => callback.current(token),
          "expired-callback": () => callback.current(null),
          "error-callback": () => callback.current(null),
        });
      },
      () => callback.current(null),
    );
    return () => {
      cancelled = true;
      if (api && widgetId) {
        try {
          api.remove(widgetId);
        } catch {
          // The widget may already be gone.
        }
      }
    };
  }, [siteKey, language]);

  return <div ref={host} data-testid="turnstile" />;
}
