import { ClockIcon, PackageCheckIcon, StarIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Lotus, Mandala, Particles } from "@/components/art";
import { Badge, Pill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Divider } from "@/components/ui/divider";
import { Reveal, RevealStagger } from "@/components/ui/reveal";
import { Container, Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { TrustBar } from "@/components/ui/trust";
import {
  getSamplePuja,
  samplePandits,
  sampleReviews,
  similarPujas,
  type SamplePandit,
  type SamplePuja,
  type SampleReview,
} from "@/content/sample/pages";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { formatCount, formatRating, formatRupees, pick } from "./format";
import { HandUnderline, IllusSeal, WobblyLine } from "./illustrations";
import { PujaCard } from "./puja-card";
import { PujaScene } from "./puja-scene";
import { toCatalogueItem } from "./sample-data";
import { SampleTag } from "./sample-tag";

type Props = { puja: SamplePuja; locale: string };

export function bookHref(puja: SamplePuja) {
  return `/pujas/${puja.slug}/book`;
}

/** Full-bleed hero: drawn scene + scrim, name, native name, meta, price and Book CTA. */
export function PujaHero({ puja, locale }: Props) {
  const t = useTranslations("pages.pujaDetail");
  const tb = useTranslations("pages.breadcrumb");
  const tc = useTranslations("pages.common");
  const tp = useTranslations("pages.pujas");
  const name = pick(puja.name, locale);
  const native = locale === "hi" ? puja.name.en : puja.name.hi;
  const price = formatRupees(puja.price, locale);
  const rating = formatRating(puja.rating, locale);

  return (
    <Section
      variant="dark"
      size="hero"
      glow="top-left"
      className="max-md:pb-36"
      background={
        <>
          <div aria-hidden="true" className="absolute inset-0 bg-grad-hero" />
          <Mandala
            aria-hidden="true"
            className="absolute top-1/2 -right-[18%] size-[min(130vw,1000px)] -translate-y-1/2 text-gold opacity-[0.07]"
          />
          <PujaScene
            motif={puja.motif}
            className="absolute top-[54%] -right-[14%] w-[min(120vw,760px)] -translate-y-1/2 text-gold opacity-25 md:right-[2%] md:w-[min(52vw,740px)] md:opacity-90"
          />
          {/* Scrim: protects the text, fades the scene into the ground (design.md §13 #7). */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-indigo-deep via-indigo-deep/80 to-transparent md:via-indigo-deep/55"
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-indigo-deep/80 to-transparent"
          />
          <Particles count={16} seed={13} />
        </>
      }
      innerClassName="flex flex-col gap-8"
    >
      <nav aria-label={tb("label")} className="enter type-body-sm text-ctx-muted">
        <ol className="flex flex-wrap items-center gap-2">
          <li>
            <Link href="/" className="hover:text-gold">
              {tb("home")}
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li>
            <Link href="/pujas" className="hover:text-gold">
              {tb("pujas")}
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="text-ctx-heading">
            {name}
          </li>
        </ol>
      </nav>

      <div className="enter flex max-w-2xl flex-col items-start gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="gold">{tp(`filters.${puja.category}`)}</Badge>
          <SampleTag />
        </div>
        <h1 className="type-display text-ctx-heading">{name}</h1>
        <p className="type-body-sm text-ctx-muted" lang={locale === "hi" ? "en" : "hi"}>
          <span className="sr-only">{t("native")}: </span>
          {native}
        </p>
        <p className="type-lead text-ctx-body measure">{pick(puja.tagline, locale)}</p>

        <div className="mt-2 hidden items-center gap-8 md:flex">
          <div>
            <p className="type-numeral text-5xl text-ctx-accent">{price}</p>
            <p className="type-body-sm text-ctx-muted">
              {tc("inclSamagri")} · {t("hero.samplePrice")}
            </p>
          </div>
          <Button asChild size="lg" arrow>
            <Link href={bookHref(puja)}>{tc("bookNow")}</Link>
          </Button>
        </div>
      </div>

      <TrustBar
        className="enter max-w-3xl"
        items={[
          {
            icon: <ClockIcon />,
            label: pick(puja.duration, locale),
            detail: t("hero.duration"),
          },
          {
            icon: <PackageCheckIcon />,
            label: tc("inclSamagri"),
          },
          {
            icon: <StarIcon />,
            label: tc("ratingValue", { rating }),
            detail: t("hero.ratingMeta", {
              rating,
              count: formatCount(puja.reviewCount, locale),
            }),
          },
        ]}
      />
    </Section>
  );
}

/** Overview: what it is, its meaning, and what families value (a tilted pinned card). */
export function PujaOverview({ puja, locale }: Props) {
  const t = useTranslations("pages.pujaDetail.overview");
  return (
    <Section
      variant="ivory"
      pattern="lotus"
      patternPosition="bottom-right"
      innerClassName="grid gap-14 lg:grid-cols-12 lg:gap-10"
    >
      <Reveal className="flex flex-col gap-8 lg:col-span-7">
        <div className="flex flex-col items-start gap-4">
          <SampleTag />
          <SectionHeading eyebrow={t("eyebrow")} title={t("title")} />
        </div>
        <div className="flex flex-col gap-5">
          {puja.overview.map((p) => (
            <p key={p.en} className="type-body text-ctx-body measure">
              {pick(p, locale)}
            </p>
          ))}
        </div>
        <div className="max-w-xl border-l-2 border-gold-ink/60 pl-6">
          <p className="type-eyebrow text-ctx-eyebrow">{t("significance")}</p>
          <p className="relative mt-3 inline-block type-h3 text-ctx-heading">
            {pick(puja.significance, locale)}
            <HandUnderline className="text-gold-ink/70" />
          </p>
        </div>
      </Reveal>
      <Reveal delay={140} className="lg:col-span-5 lg:pt-24">
        <Card variant="cream" tilt="right" className="flex flex-col gap-5 p-7 md:p-9">
          <h3 className="type-h3 text-ctx-heading">{t("benefits")}</h3>
          <ul className="flex flex-col gap-4">
            {puja.benefits.map((b) => (
              <li
                key={b.en}
                className="flex items-start gap-3 type-body-sm text-ctx-heading"
              >
                <Lotus
                  aria-hidden="true"
                  className="mt-1 h-auto w-6 shrink-0 text-gold-ink"
                />
                {pick(b, locale)}
              </li>
            ))}
          </ul>
          <p className="type-body-sm text-ctx-muted">{t("benefitsNote")}</p>
        </Card>
      </Reveal>
    </Section>
  );
}

/** What is included: a tall samagri card beside two smaller ones. */
export function PujaIncluded({ puja, locale }: Props) {
  const t = useTranslations("pages.pujaDetail.included");
  return (
    <Section
      variant="indigo"
      pattern="yantra"
      patternPosition="left"
      size="default"
      innerClassName="flex flex-col gap-12"
    >
      <Reveal className="flex flex-col items-start gap-4">
        <SampleTag />
        <SectionHeading eyebrow={t("eyebrow")} title={t("title")} />
      </Reveal>
      <div className="grid gap-6 lg:grid-cols-12 lg:gap-8">
        <Reveal className="lg:col-span-7 lg:row-span-2">
          <Card variant="dark" className="flex h-full flex-col gap-6">
            <div className="flex flex-col gap-2">
              <h3 className="type-h3 text-ctx-heading">{t("samagriTitle")}</h3>
              <p className="type-body-sm text-ctx-body measure">{t("samagriLead")}</p>
            </div>
            <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {puja.samagri.map((item) => (
                <li
                  key={item.en}
                  className="flex items-start gap-3 border-b border-ctx-line pb-3 type-body-sm text-ctx-heading"
                >
                  <span
                    aria-hidden="true"
                    className="mt-2 size-1.5 shrink-0 rotate-45 bg-gold"
                  />
                  {pick(item, locale)}
                </li>
              ))}
            </ul>
          </Card>
        </Reveal>
        <Reveal delay={100} className="lg:col-span-5">
          <Card variant="dark" className="flex h-full items-start gap-5">
            <IllusSeal className="size-20 shrink-0 text-gold" />
            <div className="flex flex-col gap-2">
              <h3 className="type-h3 text-ctx-heading">{t("panditTitle")}</h3>
              <p className="type-body-sm text-ctx-body">{pick(puja.pandit, locale)}</p>
            </div>
          </Card>
        </Reveal>
        <Reveal delay={200} className="lg:col-span-5">
          <Card variant="dark" className="flex h-full flex-col gap-2 bg-gold/[0.09]">
            <p className="type-eyebrow text-ctx-eyebrow">{t("durationTitle")}</p>
            <p className="type-numeral text-4xl text-ctx-accent md:text-5xl">
              {pick(puja.duration, locale)}
            </p>
          </Card>
        </Reveal>
      </div>
    </Section>
  );
}

const steps = ["s1", "s2", "s3", "s4"] as const;

/** How it works: four steps joined by a hand-drawn wandering line. Compact. */
export function PujaHow() {
  const t = useTranslations("pages.pujaDetail.how");
  return (
    <Section variant="ivory" size="compact" innerClassName="flex flex-col gap-10">
      <Reveal>
        <SectionHeading eyebrow={t("eyebrow")} title={t("title")} />
      </Reveal>
      <RevealStagger as="ol" className="relative grid gap-8 md:grid-cols-4 md:gap-6">
        <span
          aria-hidden="true"
          className="absolute top-6 right-0 left-0 hidden h-px border-t border-dashed border-gold-ink/50 md:block"
        />
        <span
          aria-hidden="true"
          className="absolute top-0 bottom-0 left-6 -z-0 block w-6 -translate-x-1/2 md:hidden"
        >
          <WobblyLine className="text-gold-ink/60" />
        </span>
        {steps.map((k, i) => (
          <li
            key={k}
            className={cn(
              "relative flex gap-5 md:flex-col md:gap-4",
              i % 2 === 1 && "md:mt-8",
            )}
          >
            <span className="relative z-10 flex size-12 shrink-0 items-center justify-center rounded-full border border-gold-ink/60 bg-ivory type-numeral text-2xl text-ctx-accent">
              {i + 1}
            </span>
            <div className="flex flex-col gap-1.5">
              <h3 className="type-h3 text-ctx-heading">{t(`${k}Title`)}</h3>
              <p className="type-body-sm text-ctx-body">{t(`${k}Body`)}</p>
            </div>
          </li>
        ))}
      </RevealStagger>
      <p className="type-body-sm text-ctx-muted">{t("note")}</p>
    </Section>
  );
}

const blobs = [
  "rounded-full",
  "rounded-[1.1rem]",
  "rounded-[42%_58%_55%_45%/50%_45%_55%_50%]",
] as const;

function initialOf(name: string) {
  const parts = name.trim().split(/\s+/);
  const word = parts.length > 1 ? parts[1] : parts[0];
  return Array.from(word)[0] ?? "";
}

function PanditCard({
  pandit,
  index,
  locale,
}: {
  pandit: SamplePandit;
  index: number;
  locale: string;
}) {
  const t = useTranslations("pages.pujaDetail.pandits");
  const tc = useTranslations("pages.common");
  const tp = useTranslations("pages.pujas.filters");
  const name = pick(pandit.name, locale);
  return (
    <Card variant="dark" className="flex h-full flex-col gap-5">
      <div className="flex items-center gap-4">
        <span
          aria-hidden="true"
          className={cn(
            "relative flex size-16 shrink-0 items-center justify-center border border-gold/50 bg-indigo type-numeral text-3xl text-gold",
            blobs[index % blobs.length],
            index % 3 === 1 &&
              "after:absolute after:inset-[-5px] after:rounded-[1.4rem] after:border after:border-gold/25",
          )}
        >
          <span className="font-display" style={{ fontWeight: 600 }}>
            {initialOf(name)}
          </span>
        </span>
        <div className="flex flex-col items-start gap-1.5">
          <h3 className="type-h3 text-ctx-heading">{name}</h3>
          <Badge variant="gold">{t("verified")}</Badge>
        </div>
      </div>
      <p className="type-body-sm text-ctx-body">
        {tp(pandit.city)} · {tc("years", { count: pandit.years })} ·{" "}
        {tc("pujasDone", { count: formatCount(pandit.pujasDone, locale) })}
      </p>
      <dl className="flex flex-col gap-3 type-body-sm">
        <div>
          <dt className="type-label text-ctx-muted">{t("speaks")}</dt>
          <dd className="text-ctx-heading">{pick(pandit.languages, locale)}</dd>
        </div>
        <div>
          <dt className="mb-2 type-label text-ctx-muted">{t("specialises")}</dt>
          <dd className="flex flex-wrap gap-2">
            {pandit.specialties
              .map((slug) => getSamplePuja(slug))
              .filter((p): p is SamplePuja => Boolean(p))
              .slice(0, 4)
              .map((p) => (
                <Pill key={p.slug} static>
                  {pick(p.name, locale)}
                </Pill>
              ))}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

/** Pandits for this puja (initial avatars with mixed frames, since there are no photos). */
export function PujaPandits({ puja, locale }: Props) {
  const t = useTranslations("pages.pujaDetail.pandits");
  const pandits = puja.panditIds
    .map((id) => samplePandits.find((p) => p.id === id))
    .filter((p): p is SamplePandit => Boolean(p));
  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="right"
      glow="bottom-right"
      innerClassName="flex flex-col gap-12"
    >
      <Reveal className="flex flex-col items-start gap-4">
        <SampleTag />
        <SectionHeading eyebrow={t("eyebrow")} title={t("title")} lead={t("lead")} />
      </Reveal>
      <RevealStagger
        as="ul"
        className={cn(
          "grid gap-6 md:grid-cols-2 lg:gap-8",
          pandits.length > 2 && "lg:grid-cols-[1.25fr_1fr_1fr]",
        )}
      >
        {pandits.map((p, i) => (
          <li key={p.id}>
            <PanditCard pandit={p} index={i} locale={locale} />
          </li>
        ))}
      </RevealStagger>
    </Section>
  );
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <StarIcon
          key={i}
          className={cn(
            "size-5",
            i < Math.round(rating) ? "fill-gold-ink text-gold-ink" : "text-ink-muted/50",
          )}
        />
      ))}
    </span>
  );
}

function ReviewCard({
  review,
  locale,
  big = false,
  tilt,
}: {
  review: SampleReview;
  locale: string;
  big?: boolean;
  tilt?: "left" | "right";
}) {
  const tc = useTranslations("pages.common");
  return (
    <Card
      variant={big ? "plain" : "cream"}
      tilt={tilt}
      className={cn("flex h-full flex-col gap-4", big && "p-8 md:p-10")}
    >
      <div className="flex items-center gap-3">
        <Stars rating={review.rating} />
        <span className="sr-only">{tc("ratingValue", { rating: review.rating })}</span>
      </div>
      <blockquote
        className={cn(
          "text-ctx-heading",
          big ? "type-h3 md:text-[1.75rem] md:leading-[1.3]" : "type-body",
        )}
      >
        “{pick(review.text, locale)}”
      </blockquote>
      <p className="mt-auto type-body-sm text-ctx-muted">
        {pick(review.name, locale)}, {pick(review.city, locale)}
      </p>
    </Card>
  );
}

/** Reviews plus similar pujas, closing the page on a light surface. */
export function PujaReviewsSimilar({ puja, locale }: Props) {
  const t = useTranslations("pages.pujaDetail");
  const tc = useTranslations("pages.common");
  const reviews = puja.reviewIds
    .map((id) => sampleReviews.find((r) => r.id === id))
    .filter((r): r is SampleReview => Boolean(r));
  const [first, ...rest] = reviews;
  const similar = similarPujas(puja, 3).map((p) => toCatalogueItem(p, locale));
  const tp = useTranslations("pages.pujas.filters");

  return (
    <Section variant="ivory" innerClassName="flex flex-col gap-20">
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-12">
        <Reveal className="flex flex-col gap-6 lg:col-span-4">
          <div className="flex flex-col items-start gap-4">
            <SampleTag />
            <SectionHeading eyebrow={t("reviews.eyebrow")} title={t("reviews.title")} />
          </div>
          <div>
            <p className="type-numeral text-[5.5rem] text-ctx-accent">
              {formatRating(puja.rating, locale)}
            </p>
            <Stars rating={puja.rating} />
            <p className="mt-2 type-body-sm text-ctx-muted">
              {t("reviews.basedOn", { count: formatCount(puja.reviewCount, locale) })}
            </p>
          </div>
        </Reveal>
        <div className="grid gap-6 sm:grid-cols-2 lg:col-span-8">
          {first ? (
            <Reveal className="sm:col-span-2" delay={80}>
              <ReviewCard review={first} locale={locale} big />
            </Reveal>
          ) : null}
          {rest.map((r, i) => (
            <Reveal key={r.id} delay={160 + i * 80} className={i === 1 ? "sm:mt-6" : ""}>
              <ReviewCard
                review={r}
                locale={locale}
                tilt={i === 0 ? "left" : undefined}
              />
            </Reveal>
          ))}
        </div>
      </div>

      <Divider variant="lotus" className="mx-auto w-full max-w-md" />

      <div className="flex flex-col gap-10">
        <Reveal className="flex flex-col items-start gap-4">
          <SampleTag />
          <h2 className="type-h2 text-ctx-heading">{t("similar.title")}</h2>
        </Reveal>
        <RevealStagger as="ul" className="grid gap-6 md:grid-cols-3 lg:gap-8">
          {similar.map((item, i) => (
            <li key={item.slug} className={i === 1 ? "md:mt-10" : ""}>
              <PujaCard
                item={item}
                categoryLabel={tp(item.category)}
                detailsLabel={tc("viewDetails")}
                inclLabel={tc("inclSamagri")}
              />
            </li>
          ))}
        </RevealStagger>
      </div>
    </Section>
  );
}

/**
 * Mobile-only sticky bottom bar (design.md §9): price and Book CTA. It is the LAST child of
 * the page wrapper and uses `position: sticky`, so it pins to the viewport bottom while the
 * page scrolls and settles in flow above the footer at the end: it can never cover it. The
 * global bottom nav is hidden on this route (see bottom-nav.tsx) so the two never stack.
 */
export function PujaStickyBar({ puja, locale }: Props) {
  const t = useTranslations("pages.pujaDetail.sticky");
  const tc = useTranslations("pages.common");
  return (
    <div
      role="region"
      aria-label={t("label")}
      className="pb-safe sticky bottom-0 z-40 border-t border-ink/10 bg-warm-white shadow-[0_-8px_24px_rgb(26_23_36/0.08)] md:hidden"
    >
      <Container className="flex min-h-[72px] items-center justify-between gap-4 py-3">
        <div className="flex flex-col">
          <span className="type-numeral text-[1.75rem] text-gold-ink">
            {formatRupees(puja.price, locale)}
          </span>
          <span className="type-body-sm text-ink-soft">{tc("inclSamagri")}</span>
        </div>
        <Button asChild size="md">
          <Link href={bookHref(puja)}>{tc("bookShort")}</Link>
        </Button>
      </Container>
    </div>
  );
}
