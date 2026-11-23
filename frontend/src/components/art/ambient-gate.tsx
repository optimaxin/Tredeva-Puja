"use client";

import { useEffect, useRef } from "react";

/**
 * Pauses ambient CSS animation while its host is off-screen. Render it as a direct child of
 * the element that owns the ambient art (<Section> does). It observes that parent and sets
 * `data-offscreen` on it; motion CSS then applies `animation-play-state: paused` to the
 * whole subtree. Purely an optimisation: without JS everything simply keeps running.
 */
export function AmbientGate() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const host = ref.current?.parentElement;
    if (!host || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible) host.removeAttribute("data-offscreen");
        else host.setAttribute("data-offscreen", "");
      },
      { rootMargin: "160px 0px" },
    );
    io.observe(host);
    return () => {
      io.disconnect();
      host.removeAttribute("data-offscreen");
    };
  }, []);

  return <span ref={ref} hidden aria-hidden="true" />;
}
