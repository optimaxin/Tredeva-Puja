import Image from "next/image";
import { cn } from "@/lib/utils";

/** Intrinsic size of public/art/thali.webp (trimmed), so the image reserves its space. */
const THALI = { w: 840, h: 629 } as const;

export interface PujaThaliProps {
  /** Sizing/positioning classes (e.g. `absolute right-0 bottom-0 w-80`). Needs a width. */
  className?: string;
  /** Accessible name. When omitted the image is decorative (aria-hidden, empty alt). */
  title?: string;
}

/**
 * The puja thali: the owner-supplied photograph of a brass thali with a lit diya, bell,
 * marigolds, a rose, rice, kumkum, turmeric, incense and a betel leaf (public/art/thali.webp,
 * a transparent cut-out, so it sits on both dark and light surfaces). A warm glow pulses over
 * the diya flame (CSS opacity/transform only, still under reduced motion).
 *
 * Renders a block box: give it a width via `className`; the height follows the aspect ratio.
 * It is `relative` unless `className` positions it otherwise (`absolute`, ...).
 */
export function PujaThali({ className, title }: PujaThaliProps) {
  return (
    <div className={cn("relative", className)}>
      <Image
        src="/art/thali.webp"
        alt={title ?? ""}
        aria-hidden={title ? undefined : true}
        width={THALI.w}
        height={THALI.h}
        unoptimized
        draggable={false}
        className="block h-auto w-full"
      />
      {/* the flame's glow: sits on the wick, pulses slowly */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[0.75%] left-[49.8%] aspect-square w-[26%] -translate-x-1/2 rounded-full mix-blend-screen motion-safe:animate-[halo-pulse_5s_ease-in-out_infinite]"
        style={{
          background:
            "radial-gradient(circle, rgba(255,214,140,0.55) 0%, rgba(255,170,70,0.22) 38%, transparent 70%)",
        }}
      />
    </div>
  );
}
