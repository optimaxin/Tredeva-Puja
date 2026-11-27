"use client";

import { useTranslations } from "next-intl";
import type { PanditTier } from "@/lib/api/bookings";
import type { BookablePuja } from "@/lib/bookings/bookable";
import { formatMoney } from "@/lib/bookings/money";
import type { BookingDraft } from "@/lib/bookings/stepper";
import { formatDuration } from "@/lib/catalog/format";
import { ChoiceCard } from "./choice-card";

const MODES = ["offline", "online"] as const;
const TIERS: readonly PanditTier[] = ["standard", "senior"];

/** Step 1: how the puja is performed (price from the catalog) and, for a visit, the pandit tier. */
export function StepMode({
  puja,
  draft,
  locale,
  onChange,
}: {
  puja: BookablePuja;
  draft: BookingDraft;
  locale: string;
  onChange: (patch: Partial<BookingDraft>) => void;
}) {
  const t = useTranslations("booking.flow.mode");
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 type-h2 text-ctx-heading">{t("title")}</legend>
        <p className="type-body text-ctx-body">{t("lead")}</p>
        {MODES.map((mode) => {
          const info = puja.modes.find((m) => m.mode === mode);
          return (
            <ChoiceCard
              key={mode}
              name="mode"
              value={mode}
              checked={draft.mode === mode}
              disabled={!info}
              onChange={() => onChange({ mode })}
              title={t(`${mode}.title`)}
              aside={info ? t("from", { price: formatMoney(info.basePricePaise) }) : null}
            >
              {t(`${mode}.body`)}
              {info
                ? ` ${formatDuration(info.durationMinutes, locale)}.`
                : ` ${t("unavailable")}`}
            </ChoiceCard>
          );
        })}
      </fieldset>

      {draft.mode === "offline" ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 type-h3 text-ctx-heading">{t("tierTitle")}</legend>
          {TIERS.map((tier) => (
            <ChoiceCard
              key={tier}
              name="tier"
              value={tier}
              checked={draft.tier === tier}
              onChange={() => onChange({ tier })}
              title={t(`${tier}.title`)}
            >
              {t(`${tier}.body`)}
            </ChoiceCard>
          ))}
          <p className="type-body-sm text-ctx-muted">{t("tierNote")}</p>
        </fieldset>
      ) : null}
    </div>
  );
}
