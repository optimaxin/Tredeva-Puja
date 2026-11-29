import { MapPinIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { TempleSilhouette } from "@/components/pages/illustrations";
import { Link } from "@/i18n/navigation";
import { humanizeSlug, pickName, templeName } from "@/lib/temples/format";
import type { TempleSummary } from "@/lib/temples/types";

export interface DeityLabel {
  slug: string;
  nameEn: string;
  nameHi: string;
}

/** One temple in a list. The whole card is the link to /temples/<slug>. Public data only. */
export function TempleCard({
  temple,
  deities,
}: {
  temple: TempleSummary;
  deities: readonly DeityLabel[];
}) {
  const locale = useLocale();
  const t = useTranslations("temples.card");
  const description = pickName(temple.description ?? "", temple.descriptionHi, locale);
  const deityName = (slug: string) => {
    const d = deities.find((x) => x.slug === slug);
    return d ? pickName(d.nameEn, d.nameHi, locale) : humanizeSlug(slug);
  };
  return (
    <Card interactive className="flex h-full flex-col gap-4">
      <div className="flex items-start gap-4">
        <TempleSilhouette
          aria-hidden="true"
          className="hidden h-14 w-auto shrink-0 text-gold-ink sm:block"
        />
        <div className="min-w-0">
          <h3 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
            <Link
              href={`/temples/${temple.slug}`}
              className="after:absolute after:inset-0 after:content-['']"
            >
              {templeName(temple, locale)}
            </Link>
          </h3>
          <p className="mt-1 flex items-center gap-1.5 type-body-sm text-ctx-muted">
            <MapPinIcon aria-hidden="true" className="size-4 shrink-0" />
            {[temple.city, temple.state].filter(Boolean).join(", ")}
          </p>
        </div>
      </div>
      {description ? (
        <p className="line-clamp-3 type-body-sm text-ctx-body">{description}</p>
      ) : null}
      {temple.deitySlugs.length > 0 ? (
        <ul aria-label={t("deities")} className="mt-auto flex flex-wrap gap-1.5">
          {temple.deitySlugs.map((slug) => (
            <li key={slug}>
              <Badge variant="neutral" className="px-2.5 py-0.5">
                {deityName(slug)}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
