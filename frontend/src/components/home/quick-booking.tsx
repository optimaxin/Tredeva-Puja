"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactNode } from "react";
import { Lotus } from "@/components/art";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { useRouter } from "@/i18n/navigation";

const OPTIONS = [
  "satyanarayan",
  "griha",
  "lakshmi",
  "ganesh",
  "vastu",
  "rudrabhishek",
  "other",
] as const;

type Errors = { date?: string; puja?: string; city?: string };

function todayIso() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * Hero quick-booking bar (design.md §14): a wide, horizontal bar on the warm-white surface, [Puja] [Date] [City] [Find my puja], visible labels above 56px controls; 2 rows on tablets, stacked on phones. `aside` sits beside the note under the bar (the sample counter). Plain HTML <form method="get"> to
 * /{locale}/pujas, so it works before hydration; with JS it validates (date required and
 * not in the past, a puja, a city of 2+ letters) and navigates client-side with
 * ?date=&type=&city=. No backend call. Booking itself opens at launch.
 */
export function QuickBooking({ aside }: { aside?: ReactNode }) {
  const t = useTranslations("home.widget");
  const locale = useLocale();
  const router = useRouter();
  const [errors, setErrors] = useState<Errors>({});
  const [min, setMin] = useState<string | undefined>(undefined);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const date = String(data.get("date") ?? "").trim();
    const type = String(data.get("type") ?? "").trim();
    const city = String(data.get("city") ?? "").trim();

    const next: Errors = {};
    if (!date) next.date = t("errors.date");
    else if (date < todayIso()) next.date = t("errors.datePast");
    if (!type) next.puja = t("errors.puja");
    if (city.length < 2) next.city = t("errors.city");
    setErrors(next);

    const firstInvalid = (["date", "type", "city"] as const).find(
      (k) => next[k === "type" ? "puja" : k],
    );
    if (firstInvalid) {
      form.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus();
      return;
    }
    const params = new URLSearchParams({ date, type, city });
    router.push(`/pujas?${params.toString()}`);
  }

  return (
    <div className="relative">
      <Card className="hero-bar rounded-xl p-5 shadow-lg md:p-6">
        {/* title row: visible on tall screens; kept for screen readers on short ones */}
        <div className="hero-booking-title mb-4 flex items-center justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 id="quick-booking-title" className="type-h3 text-ctx-heading">
              {t("title")}
            </h2>
            <p className="type-body-sm text-ctx-body">{t("lead")}</p>
          </div>
          <Lotus
            aria-hidden="true"
            className="float-bob h-auto w-11 shrink-0 text-gold-ink/70"
          />
        </div>
        <form
          action={`/${locale}/pujas`}
          method="get"
          noValidate
          onSubmit={onSubmit}
          aria-labelledby="quick-booking-title"
          className="grid gap-4 md:grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_auto] lg:items-start"
        >
          <Field label={t("puja")} error={errors.puja} required>
            {(p) => (
              <Select
                {...p}
                name="type"
                defaultValue=""
                onChange={() =>
                  errors.puja && setErrors((s) => ({ ...s, puja: undefined }))
                }
              >
                <option value="" disabled>
                  {t("pujaPlaceholder")}
                </option>
                {OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {t(`options.${k}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("date")} error={errors.date} required>
            {(p) => (
              <Input
                {...p}
                type="date"
                name="date"
                min={min}
                onFocus={() => setMin((m) => m ?? todayIso())}
                onChange={() =>
                  errors.date && setErrors((s) => ({ ...s, date: undefined }))
                }
              />
            )}
          </Field>
          <Field label={t("city")} error={errors.city} required>
            {(p) => (
              <Input
                {...p}
                name="city"
                autoComplete="address-level2"
                placeholder={t("cityPlaceholder")}
                onChange={() =>
                  errors.city && setErrors((s) => ({ ...s, city: undefined }))
                }
              />
            )}
          </Field>
          {/* the button lines up with the controls, not the labels: a spacer label keeps the row aligned */}
          <div>
            <span aria-hidden="true" className="mb-2 hidden type-label md:block">
              &nbsp;
            </span>
            <Button
              type="submit"
              size="lg"
              variant="primary-light"
              arrow
              className="w-full"
            >
              {t("submit")}
            </Button>
          </div>
        </form>
      </Card>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="type-body-sm text-ctx-muted">{t("note")}</p>
        {aside}
      </div>
    </div>
  );
}
