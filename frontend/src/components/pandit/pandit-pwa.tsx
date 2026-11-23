"use client";

import { useLocale } from "next-intl";
import { useEffect } from "react";

/**
 * Registers the pandit service worker (production only, so dev hot reload is never cached).
 * The worker file lives at the site root so it may control /<locale>/pandit/, and is registered
 * with that narrow scope: it cannot see any other part of the site.
 */
export function PanditPwa() {
  const locale = useLocale();
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw-pandit.js", { scope: `/${locale}/pandit/` })
      .catch(() => undefined); // installability is a bonus; the portal works without it
  }, [locale]);
  return null;
}
