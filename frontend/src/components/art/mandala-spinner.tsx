import { cn } from "@/lib/utils";
import { Mandala } from "./mandala";

export interface MandalaSpinnerProps {
  /** Accessible status text, e.g. t("booking.confirming"). Required: it is a live region. */
  label: string;
  className?: string;
}

/**
 * Golden mandala spinner (design.md §7, booking confirmation): 2s rotation, only a
 * transform, static under prefers-reduced-motion. Size with `className` (default size-16).
 */
export function MandalaSpinner({ label, className }: MandalaSpinnerProps) {
  return (
    <span role="status" aria-label={label} className="inline-flex">
      <Mandala
        className={cn("size-16 text-gold motion-safe:animate-spin-slow", className)}
      />
    </span>
  );
}
