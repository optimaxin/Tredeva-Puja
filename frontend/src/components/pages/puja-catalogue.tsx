"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Pill } from "@/components/ui/badge";
import { Reveal } from "@/components/ui/reveal";
import { cn } from "@/lib/utils";
import { PujaCard, type PujaCardEmphasis } from "./puja-card";
import {
  CATEGORY_KEYS,
  CITY_KEYS,
  type CatalogueItem,
  type PujaCategory,
  type PujaCity,
} from "./puja-types";

/**
 * Layout plan for the grid (desktop is 3 columns): a wide feature card first, a dark card
 * in the fourth slot, and the last card widened when it would otherwise sit alone (or beside
 * one other) on its row, so the grid never ends in a hole.
 */
function slotAt(
  index: number,
  total: number,
): { emphasis: PujaCardEmphasis; span: string } {
  if (index === 0 && total > 1) return { emphasis: "feature", span: "sm:col-span-2" };
  const last = index === total - 1 && index >= 2;
  if (last) {
    const tail = (total - 2) % 3; // items in the final row
    if (tail === 1) return { emphasis: "feature", span: "sm:col-span-2 lg:col-span-3" };
    if (tail === 2) return { emphasis: "feature", span: "sm:col-span-2 lg:col-span-2" };
  }
  if (index === 3) return { emphasis: "dark", span: "" };
  return { emphasis: "standard", span: "" };
}

/** Vertical stagger on desktop so rows do not line up like a template. */
function offsetAt(index: number, total: number): string {
  if (total < 3) return "";
  if (index === 1) return "lg:mt-10";
  if (index === 4) return "lg:mt-8";
  if (index === 5) return "lg:-mt-6";
  return "";
}

/**
 * The filterable puja grid (sample mode only). Filtering is client-side over the data the
 * server passed in; it syncs nothing to the URL. Items arrive already localised.
 */
export function PujaCatalogue({ items }: { items: CatalogueItem[] }) {
  const t = useTranslations("pages.pujas");
  const tc = useTranslations("pages.common");
  const [category, setCategory] = useState<PujaCategory | "all">("all");
  const [city, setCity] = useState<PujaCity | "all">("all");

  const categories = CATEGORY_KEYS.filter((c) => items.some((i) => i.category === c));
  const cities = CITY_KEYS.filter((c) => items.some((i) => i.cities.includes(c)));

  const filtered = useMemo(
    () =>
      items.filter(
        (i) =>
          (category === "all" || i.category === category) &&
          (city === "all" || i.cities.includes(city)),
      ),
    [items, category, city],
  );
  const filtering = category !== "all" || city !== "all";
  const reset = () => {
    setCategory("all");
    setCity("all");
  };

  return (
    <div>
      <div
        role="group"
        aria-label={t("filters.label")}
        className="flex flex-col gap-6 rounded-lg bg-cream px-5 py-5 md:flex-row md:items-end md:justify-between md:px-8 md:py-6"
      >
        <div className="flex flex-col gap-3">
          <p className="type-label text-ctx-heading" id="catalogue-category-label">
            {t("filters.category")}
          </p>
          <div
            role="group"
            aria-labelledby="catalogue-category-label"
            className="flex flex-wrap gap-2"
          >
            <Pill selected={category === "all"} onClick={() => setCategory("all")}>
              {t("filters.allCategories")}
            </Pill>
            {categories.map((c) => (
              <Pill key={c} selected={category === c} onClick={() => setCategory(c)}>
                {t(`filters.${c}`)}
              </Pill>
            ))}
          </div>
        </div>
        <Field label={t("filters.city")} className="md:w-64">
          {(p) => (
            <Select
              {...p}
              value={city}
              onChange={(e) => setCity(e.target.value as PujaCity | "all")}
            >
              <option value="all">{t("filters.allCities")}</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {t(`filters.${c}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <div className="mt-6 flex min-h-11 items-center justify-between gap-4">
        <p role="status" aria-live="polite" className="type-body-sm text-ctx-muted">
          {t("filters.count", { count: filtered.length })}
        </p>
        {filtering ? (
          <Button variant="link" onClick={reset} className="min-h-11">
            {t("filters.reset")}
          </Button>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className="mt-6 flex flex-col items-center gap-3 rounded-lg border border-dashed border-ctx-line px-6 py-16 text-center">
          <h3 className="type-h3 text-ctx-heading">{t("empty.title")}</h3>
          <p className="type-body text-ctx-body">{t("empty.body")}</p>
          <Button variant="secondary-light" onClick={reset} className="mt-2">
            {t("filters.reset")}
          </Button>
        </div>
      ) : (
        <ul
          // Re-key on the filter so the grid settles fresh and never keeps stale offsets.
          key={`${category}-${city}`}
          className="mt-6 grid gap-6 pb-10 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8"
        >
          {filtered.map((item, index) => {
            const { emphasis, span } = slotAt(index, filtered.length);
            const tail = filtered.length > 2 && index === filtered.length - 1;
            return (
              <li
                key={item.slug}
                className={cn(span, !tail && offsetAt(index, filtered.length))}
              >
                <Reveal delay={Math.min(index, 4) * 70} className="h-full">
                  <PujaCard
                    item={item}
                    emphasis={emphasis}
                    categoryLabel={t(`filters.${item.category}`)}
                    featuredLabel={
                      index === 0 && emphasis === "feature"
                        ? t("card.featured")
                        : undefined
                    }
                    detailsLabel={tc("viewDetails")}
                    inclLabel={tc("inclSamagri")}
                    headingAs="h2"
                  />
                </Reveal>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
