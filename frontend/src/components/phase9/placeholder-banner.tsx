"use client";

import { TriangleAlertIcon } from "lucide-react";

/** The yellow "these numbers are still placeholders" banner shown above an admin config. */
export function PlaceholderBanner({ title, body }: { title: string; body: string }) {
  return (
    <div
      role="status"
      data-testid="placeholder-banner"
      className="flex gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-warning-ink"
    >
      <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="type-label">{title}</p>
        <p className="type-body-sm">{body}</p>
      </div>
    </div>
  );
}
