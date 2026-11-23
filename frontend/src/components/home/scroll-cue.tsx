"use client";

import { ChevronDownIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Gold chevron at the bottom of the hero (design.md §5.2): bobs gently, fades out once the
 * visitor scrolls. Server HTML renders it visible; only the fade needs JS.
 */
export function ScrollCue({ href, label }: { href: string; label: string }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 48);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <a
      href={href}
      aria-label={label}
      tabIndex={scrolled ? -1 : 0}
      className={cn(
        "absolute bottom-3 left-1/2 z-20 hidden size-11 -translate-x-1/2 items-center justify-center rounded-pill text-gold transition-opacity duration-500 md:flex lg:hidden",
        scrolled && "pointer-events-none opacity-0",
      )}
    >
      <ChevronDownIcon aria-hidden="true" className="size-7 motion-safe:animate-bob" />
    </a>
  );
}
