"use client";

import { MapPinIcon, MapPinOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useTrackingSender, type SenderState } from "./use-tracking-sender";

const OK: ReadonlySet<SenderState> = new Set(["sending"]);

/**
 * Pandit side of live tracking: starts sharing the location while `active`, and says clearly what
 * is happening, in particular when the browser blocks location (with how to fix it).
 */
export function TrackingSender({
  bookingId,
  active,
}: {
  bookingId: string;
  active: boolean;
}) {
  const t = useTranslations("jobs.tracking");
  const sender = useTrackingSender(bookingId, active);
  if (!active) return null;
  const problem =
    !OK.has(sender.state) && sender.state !== "starting" && sender.state !== "off";

  return (
    <Card variant="cream" className="flex flex-col gap-3" data-testid="tracking-sender">
      <h2 className="flex items-center gap-2 type-h3 text-ctx-heading">
        {problem ? (
          <MapPinOffIcon aria-hidden="true" className="size-6 text-ctx-accent" />
        ) : (
          <MapPinIcon aria-hidden="true" className="size-6 text-ctx-accent" />
        )}
        {t("title")}
      </h2>
      <p
        role={problem ? "alert" : "status"}
        aria-live="polite"
        className="type-body text-ctx-body"
        data-testid="tracking-sender-state"
        data-state={sender.state}
      >
        {t(`states.${sender.state}`)}
      </p>
      {sender.state === "denied" ? (
        <div className="flex flex-col gap-3">
          <p className="type-body-sm text-ctx-body">{t("deniedHelp")}</p>
          <Button
            variant="secondary-light"
            size="sm"
            className="self-start"
            onClick={sender.retry}
          >
            {t("retry")}
          </Button>
        </div>
      ) : null}
      {sender.state === "unavailable" || sender.state === "weak" ? (
        <Button
          variant="secondary-light"
          size="sm"
          className="self-start"
          onClick={sender.retry}
        >
          {t("retry")}
        </Button>
      ) : null}
      <p className="type-body-sm text-ctx-muted">
        {sender.awake ? t("awake") : t("keepOpen")}
      </p>
    </Card>
  );
}
