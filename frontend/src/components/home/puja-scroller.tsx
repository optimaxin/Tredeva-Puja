"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { prefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";

/**
 * Horizontal scroll-snap scroller with prev/next buttons. No carousel library. Keyboard
 * accessible: the track is a focusable region (arrow keys scroll it natively), every card
 * link is reachable by Tab and scrolls into view on focus, and the buttons are real buttons.
 * Cards are server-rendered and passed as children. The track bleeds to the right edge of
 * the viewport while staying aligned with the 1200px container on its left.
 */
export function PujaScroller({
  children,
  prevLabel,
  nextLabel,
  regionLabel,
  header,
}: {
  children: ReactNode;
  prevLabel: string;
  nextLabel: string;
  regionLabel: string;
  header: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);

  function scrollByCards(dir: 1 | -1) {
    const el = track.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(280, el.clientWidth * 0.7),
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-6">
        {header}
        <div className="flex gap-3">
          <Button
            variant="secondary-light"
            size="icon"
            aria-label={prevLabel}
            onClick={() => scrollByCards(-1)}
          >
            <ChevronLeftIcon aria-hidden="true" className="size-5" />
          </Button>
          <Button
            variant="secondary-light"
            size="icon"
            aria-label={nextLabel}
            onClick={() => scrollByCards(1)}
          >
            <ChevronRightIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </div>
      <div
        ref={track}
        role="region"
        aria-label={regionLabel}
        tabIndex={0}
        className="-mx-[var(--grid-margin)] mt-10 flex snap-x snap-mandatory [scrollbar-width:none] gap-6 overflow-x-auto scroll-smooth px-[var(--grid-margin)] pb-6 motion-reduce:scroll-auto lg:mr-[calc(-1*max(var(--grid-margin),(100vw-1200px)/2))] lg:ml-0 lg:px-0 lg:pr-[max(var(--grid-margin),(100vw-1200px)/2)] [&::-webkit-scrollbar]:hidden [&>*]:snap-start"
      >
        {children}
      </div>
    </>
  );
}
