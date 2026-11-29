"use client";

import { VideoIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { templesApi as defaultApi, type TemplesApi } from "@/lib/api/temples";
import { formatMoney } from "@/lib/bookings/money";
import { pickName } from "@/lib/temples/format";
import type { TemplePuja } from "@/lib/temples/types";

/**
 * Upcoming temple pujas (7b). Renders only when the endpoint answers with at least one puja; on any
 * error (the endpoint is not there yet, the network, an empty list) it renders nothing at all, so the
 * rest of the temple page is never affected and no error is shown for an optional section.
 */
export function TemplePujasSection({
  slug,
  api = defaultApi,
}: {
  slug: string;
  api?: Pick<TemplesApi, "pujas">;
}) {
  const t = useTranslations("temples.pujas");
  const tm = useTranslations("temples.modes");
  const locale = useLocale();
  const [pujas, setPujas] = useState<TemplePuja[]>([]);

  useEffect(() => {
    let cancelled = false;
    api.pujas(slug).then(
      (r) => !cancelled && setPujas(Array.isArray(r?.items) ? r.items : []),
      () => !cancelled && setPujas([]),
    );
    return () => {
      cancelled = true;
    };
  }, [api, slug]);

  if (pujas.length === 0) return null;
  return (
    <section
      aria-labelledby="pujas-heading"
      className="flex flex-col gap-4"
      data-testid="temple-pujas"
    >
      <div className="flex items-center gap-3">
        <VideoIcon aria-hidden="true" className="size-6 text-gold-ink" />
        <h2 id="pujas-heading" className="type-h2 text-ctx-heading">
          {t("title")}
        </h2>
      </div>
      <p className="max-w-2xl type-body-sm text-ctx-muted">{t("lead")}</p>
      <ul className="grid gap-4 md:grid-cols-2">
        {pujas.map((p) => (
          <li key={p.id}>
            <Card className="flex h-full flex-col gap-3" data-testid={`puja-${p.id}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                  {pickName(p.name, p.nameHi, locale)}
                </h3>
                <p className="type-numeral text-2xl text-ctx-accent">
                  {formatMoney(p.pricePaise)}
                </p>
              </div>
              {p.description ? (
                <p className="type-body-sm text-ctx-body">
                  {pickName(p.description, p.descriptionHi, locale)}
                </p>
              ) : null}
              <ul aria-label={t("modes")} className="flex flex-wrap gap-1.5">
                {p.viewingModes.map((m) => (
                  <li key={m}>
                    <Badge variant="neutral" className="px-2.5 py-0.5">
                      {tm(m)}
                    </Badge>
                  </li>
                ))}
              </ul>
              <Button
                asChild
                variant="primary-light"
                size="sm"
                className="mt-auto self-start"
              >
                <Link href={`/temples/${slug}/book/${p.id}`}>{t("choose")}</Link>
              </Button>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
