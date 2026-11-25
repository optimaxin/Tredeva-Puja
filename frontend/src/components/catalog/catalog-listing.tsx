import { useLocale, useTranslations } from "next-intl";
import { Particles } from "@/components/art";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";
import { pujaName } from "@/lib/catalog/format";
import type { CategorySummary, DeitySummary, PujaSummary } from "@/lib/catalog/types";
import { CatalogCard } from "./catalog-card";
import { Breadcrumbs, type BreadcrumbItem } from "./breadcrumbs";
import { PujaSearch } from "./puja-search";

export interface ListingProps {
  eyebrow: string;
  title: string;
  lead?: string;
  crumbs: BreadcrumbItem[];
  items: PujaSummary[];
  /** Taxonomy chips under the hero (only on the main /pujas page). */
  categories?: CategorySummary[];
  deities?: DeitySummary[];
  showSearch?: boolean;
  /** The slug of the chip to mark as the current page. */
  activeSlug?: string;
}

/** Hero, optional search + browse chips, and the grid of published pujas (or an honest empty state). */
export function CatalogListing({
  eyebrow,
  title,
  lead,
  crumbs,
  items,
  categories = [],
  deities = [],
  showSearch = false,
  activeSlug,
}: ListingProps) {
  const t = useTranslations("catalog");
  const locale = useLocale();
  return (
    <>
      <Section
        variant="dark"
        gradient
        pattern="mandala"
        patternPosition="right"
        glow="bottom-left"
        size="compact"
        underNav
        waveTo="ivory"
        waveShape={2}
        className="pb-24 md:pb-28"
        background={<Particles count={14} seed={21} />}
        innerClassName="flex flex-col gap-8 pb-6"
      >
        <Breadcrumbs items={crumbs} />
        <div className="enter flex max-w-3xl flex-col gap-5">
          <SectionHeading as="h1" size="h1" eyebrow={eyebrow} title={title} lead={lead} />
        </div>
      </Section>

      <Section
        variant="ivory"
        size="compact"
        className="pb-24"
        innerClassName="flex flex-col gap-10"
      >
        {showSearch ? <PujaSearch className="max-w-2xl" /> : null}

        {categories.length + deities.length > 0 ? (
          <nav aria-label={t("browse.label")} className="flex flex-col gap-4">
            {categories.length > 0 ? (
              <ChipRow label={t("browse.categories")}>
                {categories.map((c) => (
                  <li key={c.id}>
                    <ChipLink
                      href={`/puja-category/${c.slug}`}
                      current={activeSlug === c.slug}
                    >
                      {pujaName(c, locale)} ({c.pujaCount})
                    </ChipLink>
                  </li>
                ))}
              </ChipRow>
            ) : null}
            {deities.length > 0 ? (
              <ChipRow label={t("browse.deities")}>
                {deities.map((d) => (
                  <li key={d.id}>
                    <ChipLink href={`/deity/${d.slug}`} current={activeSlug === d.slug}>
                      {pujaName(d, locale)} ({d.pujaCount})
                    </ChipLink>
                  </li>
                ))}
              </ChipRow>
            ) : null}
            <Link
              href="/festivals"
              className="type-label text-ctx-accent underline-offset-4 hover:underline"
            >
              {t("browse.festivals")}
            </Link>
          </nav>
        ) : null}

        <p role="status" className="type-body-sm text-ctx-muted">
          {t("list.count", { count: items.length })}
        </p>

        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-ctx-line px-6 py-16 text-center">
            <h2 className="type-h3 text-ctx-heading">{t("list.emptyTitle")}</h2>
            <p className="type-body text-ctx-body">{t("list.emptyBody")}</p>
          </div>
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8">
            {items.map((p, i) => (
              <li key={p.id}>
                <Reveal delay={Math.min(i, 4) * 70} className="h-full">
                  <CatalogCard puja={p} />
                </Reveal>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function ChipLink({
  href,
  current,
  children,
}: {
  href: string;
  current: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={`inline-flex min-h-11 items-center rounded-pill border px-4 type-label transition-colors duration-200 ${
        current
          ? "border-transparent bg-ctx-solid text-ctx-solid-fg"
          : "border-ctx-line text-ctx-heading hover:border-ctx-accent"
      }`}
    >
      {children}
    </Link>
  );
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="type-label text-ctx-heading">{label}</p>
      <ul className="flex flex-wrap gap-2">{children}</ul>
    </div>
  );
}
