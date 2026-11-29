"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  distinctCities,
  distinctDeities,
  filterTemples,
  humanizeSlug,
  pickName,
} from "@/lib/temples/format";
import type { TempleSummary } from "@/lib/temples/types";
import { TempleCard, type DeityLabel } from "./temple-card";

/**
 * The temples, filterable by city, deity and a search box. The full list is fetched once on the
 * server (cached, ISR) and filtered here, so filtering never touches the API and the page stays
 * cacheable. Shows only what the API sent: no invented temples.
 */
export function TempleDirectory({
  temples,
  deities,
}: {
  temples: TempleSummary[];
  deities: DeityLabel[];
}) {
  const t = useTranslations("temples.directory");
  const locale = useLocale();
  const [city, setCity] = useState("");
  const [deity, setDeity] = useState("");
  const [q, setQ] = useState("");

  const cities = useMemo(() => distinctCities(temples), [temples]);
  const deitySlugs = useMemo(() => distinctDeities(temples), [temples]);
  const shown = useMemo(
    () => filterTemples(temples, { city, deity, q }),
    [temples, city, deity, q],
  );
  const deityName = (slug: string) => {
    const d = deities.find((x) => x.slug === slug);
    return d ? pickName(d.nameEn, d.nameHi, locale) : humanizeSlug(slug);
  };

  return (
    <div className="flex flex-col gap-8">
      <form
        role="search"
        aria-label={t("searchLabel")}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]"
        onSubmit={(e) => e.preventDefault()}
      >
        <Field label={t("search")}>
          {(p) => (
            <Input
              {...p}
              type="search"
              value={q}
              placeholder={t("searchPlaceholder")}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("city")}>
          {(p) => (
            <Select {...p} value={city} onChange={(e) => setCity(e.target.value)}>
              <option value="">{t("anyCity")}</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("deity")}>
          {(p) => (
            <Select {...p} value={deity} onChange={(e) => setDeity(e.target.value)}>
              <option value="">{t("anyDeity")}</option>
              {deitySlugs.map((s) => (
                <option key={s} value={s}>
                  {deityName(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </form>

      <p role="status" aria-live="polite" className="type-body-sm text-ctx-muted">
        {t("count", { count: shown.length })}
      </p>

      {shown.length === 0 ? (
        <Card
          variant="cream"
          className="flex flex-col gap-2"
          data-testid="temples-no-match"
        >
          <h3 className="type-h3 text-ctx-heading">{t("noMatchTitle")}</h3>
          <p className="type-body text-ctx-body">{t("noMatchBody")}</p>
        </Card>
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((temple) => (
            <li key={temple.id}>
              <TempleCard temple={temple} deities={deities} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
