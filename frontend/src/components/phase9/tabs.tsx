"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TabDef<K extends string> {
  key: K;
  label: string;
  render: () => ReactNode;
}

/**
 * Accessible tabs for the admin consoles: a tablist of buttons (arrow keys move between them) and
 * one mounted panel, so a tab only fetches while it is open.
 */
export function Tabs<K extends string>({
  tabs,
  label,
  initial,
}: {
  tabs: readonly TabDef<K>[];
  label: string;
  initial?: K;
}) {
  const [active, setActive] = useState<K>(initial ?? tabs[0]!.key);
  const base = useId();
  const current = tabs.find((t) => t.key === active) ?? tabs[0]!;

  function onKey(e: React.KeyboardEvent, index: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length]!;
    setActive(next.key);
    document.getElementById(`${base}-tab-${next.key}`)?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <div
        role="tablist"
        aria-label={label}
        className="-mx-1 flex min-w-0 gap-2 overflow-x-auto border-b border-ctx-line px-1"
      >
        {tabs.map((tab, i) => {
          const selected = tab.key === current.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              id={`${base}-tab-${tab.key}`}
              aria-selected={selected}
              aria-controls={`${base}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(tab.key)}
              onKeyDown={(e) => onKey(e, i)}
              className={cn(
                "-mb-px flex min-h-11 items-center border-b-2 px-4 font-ui text-base font-medium whitespace-nowrap transition-colors duration-200",
                selected
                  ? "border-ctx-accent text-ctx-heading"
                  : "border-transparent text-ctx-body hover:text-ctx-heading",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={`${base}-tab-${current.key}`}
      >
        {current.render()}
      </div>
    </div>
  );
}
