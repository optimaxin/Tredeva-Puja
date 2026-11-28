"use client";

import { KeyRoundIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import type { BookingStatus } from "@/lib/api/bookings";

/** The only statuses in which the customer may be shown the door OTP (contract decision 6). */
export const DOOR_OTP_STATUSES: readonly BookingStatus[] = [
  "pandit_assigned",
  "pandit_en_route",
  "pandit_arrived",
];

/** True when the card should render: a code exists AND the booking is in one of the three pre-start states. */
export const showDoorOtp = (
  status: BookingStatus,
  otp: string | null | undefined,
): boolean => typeof otp === "string" && otp !== "" && DOOR_OTP_STATUSES.includes(status);

/** The 4-digit code the pandit must enter to start the puja. Never shown before assignment or after start. */
export function DoorOtpCard({ otp }: { otp: string }) {
  const t = useTranslations("live.otp");
  return (
    <Card variant="cream" className="flex flex-col gap-3" data-testid="door-otp">
      <h2 className="flex items-center gap-2 type-h3 text-ctx-heading">
        <KeyRoundIcon aria-hidden="true" className="size-6 text-ctx-accent" />
        {t("title")}
      </h2>
      <p
        aria-label={t("codeLabel", { digits: otp.split("").join(" ") })}
        className="font-mono text-4xl tracking-[0.4em] text-ctx-heading"
      >
        {otp}
      </p>
      <p className="type-body-sm text-ctx-body">{t("hint")}</p>
      <p className="type-body-sm text-ctx-muted">{t("privacy")}</p>
    </Card>
  );
}
