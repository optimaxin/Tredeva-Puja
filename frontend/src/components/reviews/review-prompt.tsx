"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { BookingDetail } from "@/lib/api/bookings";
import { reviewPromptFor } from "@/lib/reviews/window";

/** The nudge on a completed booking: write a review, or open the one already written. */
export function ReviewPrompt({
  booking,
}: {
  booking: Pick<BookingDetail, "id" | "status" | "events">;
}) {
  const t = useTranslations("reviews.prompt");
  // "Now" is read once per mount; the server re-checks the window.
  const [mountedAt] = useState(() => new Date());
  const kind = reviewPromptFor(booking, mountedAt);
  if (kind === "none") return null;
  const href = `/account/bookings/${encodeURIComponent(booking.id)}/review`;
  return (
    <Card className="flex flex-col gap-3" data-testid="review-prompt">
      <h2 className="type-h3 text-ctx-heading">{t(`${kind}.title`)}</h2>
      <p className="type-body text-ctx-body">{t(`${kind}.body`)}</p>
      {kind !== "closed" ? (
        <div>
          <Button
            asChild
            variant={kind === "write" ? "primary-light" : "secondary-light"}
            size="sm"
          >
            <Link href={href}>{t(`${kind}.cta`)}</Link>
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
