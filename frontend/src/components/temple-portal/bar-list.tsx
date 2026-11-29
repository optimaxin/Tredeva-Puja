"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface BarItem {
  id: string;
  label: string;
  /** The measure the bar length shows (>= 0). */
  value: number;
  /** The text at the tip of the bar (the formatted value). */
  valueText: string;
  /** Extra lines for the hover/focus readout. */
  detail?: ReactNode;
  /** Muted: an inactive (paused) item. */
  muted?: boolean;
}

const BAR_MAX = 18; // px: bars are thin (never fill the row)

/**
 * Horizontal bars, one measure, sorted by the caller. The value sits at the tip of each bar
 * (not coloured: it wears the text token), bars are <= 18px thick with a 4px rounded data end and a square base,
 * and a row shows its details on hover or focus. Every number is also in the table view.
 */
export function BarList({ items, ariaLabel }: { items: BarItem[]; ariaLabel: string }) {
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul aria-label={ariaLabel} className="flex flex-col gap-4" data-testid="bar-list">
      {items.map((item) => {
        const pct = Math.max(item.value > 0 ? 1 : 0, (item.value / max) * 100);
        const panel = `${id}-${item.id}`;
        return (
          <li key={item.id} className="relative">
            <button
              type="button"
              aria-describedby={item.detail ? panel : undefined}
              onPointerEnter={() => setOpen(item.id)}
              onPointerLeave={() => setOpen(null)}
              onFocus={() => setOpen(item.id)}
              onBlur={() => setOpen(null)}
              className="flex min-h-11 w-full cursor-default flex-col justify-center gap-1 text-left"
            >
              <span
                className={cn(
                  "type-body-sm [overflow-wrap:anywhere]",
                  item.muted ? "text-ctx-muted" : "text-ctx-heading",
                )}
              >
                {item.label}
              </span>
              <span className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="block min-w-0 flex-1"
                  style={{ height: BAR_MAX }}
                >
                  <span
                    className="block rounded-r-[4px]"
                    style={{
                      width: `${pct}%`,
                      height: BAR_MAX,
                      background: "var(--color-indigo)",
                      opacity: item.muted ? 0.45 : 1,
                    }}
                  />
                </span>
                <span className="shrink-0 type-body-sm font-semibold text-ctx-heading tabular-nums">
                  {item.valueText}
                </span>
              </span>
            </button>
            {item.detail && open === item.id ? (
              <div
                id={panel}
                role="tooltip"
                className="absolute top-full left-0 z-10 mt-1 max-w-full rounded-md border border-ctx-line bg-warm-white px-3 py-2 type-body-sm text-ink shadow-card"
              >
                {item.detail}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
