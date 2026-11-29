import {
  CheckIcon,
  FlameIcon,
  FlowerIcon,
  HandCoinsIcon,
  ReceiptTextIcon,
  SoupIcon,
  CandyIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { GrainTexture, Lotus, Mandala, Particles } from "@/components/art";
import { ScriptNote } from "@/components/home/script-note";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Reveal, RevealStagger } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { sampleTemples, type SampleTemple } from "@/content/sample/pages";
import { TempleDirectory } from "@/components/temples/temple-directory";
import type { DeityLabel } from "@/components/temples/temple-card";
import { Link } from "@/i18n/navigation";
import type { TempleSummary } from "@/lib/temples/types";
import { cn } from "@/lib/utils";
import { OfferingJourney } from "./chadava-scene";
import { Faq, type FaqItem } from "./faq";
import { formatRupees, pick } from "./format";
import { IllusSeal, IllusSplit, TempleSilhouette } from "./illustrations";
import { SampleNote, SampleTag } from "./sample-tag";

/** Keys of the FAQ in messages `pages.chadava.faq` (q1/a1 ... q7/a7). */
export const CHADAVA_FAQ_KEYS = ["1", "2", "3", "4", "5", "6", "7"] as const;

/**
 * The 100% pass-through principle as a diagram: one payment, split at the gateway into a
 * wide stream (the offering, in full) and a narrow one (our fee, a separate line). It
 * describes the principle only, with no amounts and no claim of live partnerships.
 */
function SplitDiagram() {
  const t = useTranslations("pages.chadava.split");
  return (
    <figure className="surface-dark m-0 rounded-lg border border-dark-border bg-indigo-deep p-6 md:p-8">
      <figcaption className="type-eyebrow text-ctx-eyebrow">{t("caption")}</figcaption>
      <div className="mt-6 flex flex-col items-center">
        <div className="rounded-pill border border-gold/50 bg-gold/10 px-6 py-3 type-label text-ctx-heading">
          {t("youPay")}
        </div>
        <span aria-hidden="true" className="h-5 w-px bg-gold/50" />
        <div className="rounded-pill border border-dark-border px-5 py-2 type-body-sm text-ctx-body">
          {t("gateway")}
        </div>
        <svg
          aria-hidden="true"
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          className="h-10 w-full text-gold"
          fill="none"
          stroke="currentColor"
        >
          <path
            d="M50 0V8C50 24 32.5 20 32.5 40"
            strokeWidth={3.5}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M50 8C50 24 82.5 20 82.5 40"
            strokeWidth={1.5}
            strokeDasharray="3 4"
            opacity={0.7}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="grid w-full grid-cols-[65fr_35fr] gap-3">
          <div className="flex flex-col gap-2 rounded-md border border-gold/60 bg-gold/15 p-4">
            <TempleSilhouette className="h-10 w-auto self-start text-gold" />
            <p className="type-body-sm font-medium text-ctx-heading">{t("toTemple")}</p>
            <p className="type-body-sm text-ctx-body">{t("templeAccount")}</p>
          </div>
          <div className="flex flex-col gap-2 rounded-md border border-dashed border-dark-border p-3">
            <p className="type-body-sm font-medium text-ctx-heading">{t("toUs")}</p>
            <p className="type-body-sm text-ctx-muted">{t("feeNote")}</p>
          </div>
        </div>
      </div>
      <p className="mt-5 type-body-sm text-ctx-muted">{t("illustrative")}</p>
    </figure>
  );
}

/** A non-functional CTA: chadava takes no payments yet. Legible, dashed, clearly inactive. */
function OpensSoonButton({ label, className }: { label: string; className?: string }) {
  return (
    <Button
      variant="secondary"
      size="lg"
      disabled
      fullWidthMobile
      className={cn(
        "border-dashed text-ctx-heading disabled:opacity-100 aria-disabled:opacity-100",
        className,
      )}
    >
      {label}
    </Button>
  );
}

/** The primary call to action: the real checkout once temples are live, otherwise the inactive "opens soon" button. */
function OfferButton({
  live,
  label,
  className,
}: {
  live: boolean;
  label: string;
  className?: string;
}) {
  if (!live) return <OpensSoonButton label={label} className={className} />;
  return (
    <Button asChild size="lg" fullWidthMobile className={className}>
      <Link href="/chadava/offer">{label}</Link>
    </Button>
  );
}

export function ChadavaHero({ live = false }: { live?: boolean }) {
  const t = useTranslations("pages.chadava.hero");
  const facts = ["f1", "f2", "f3"] as const;
  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="left"
      glow="top-right"
      size="hero"
      waveTo="ivory"
      waveShape={1}
      background={<Particles count={18} seed={61} />}
      innerClassName="flex flex-col gap-12"
    >
      <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-8">
        <div className="enter flex flex-col items-start gap-6 lg:col-span-7">
          <Badge variant="gold">{live ? t("badgeLive") : t("badge")}</Badge>
          <SectionHeading
            as="h1"
            size="display"
            eyebrow={t("eyebrow")}
            title={t("title")}
            lead={live ? t("leadLive") : t("lead")}
          />
          <div className="mt-2 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <OfferButton live={live} label={live ? t("ctaLive") : t("cta")} />
            <Button asChild size="lg" variant="ghost" fullWidthMobile>
              <a href="#how">{t("how")}</a>
            </Button>
          </div>
        </div>
        <div className="enter lg:col-span-5 lg:translate-y-4 lg:rotate-1">
          <OfferingJourney />
        </div>
      </div>
      <ul className="enter grid gap-3 border-t border-dark-border pt-6 sm:grid-cols-3 sm:gap-8">
        {facts.map((k) => (
          <li key={k} className="flex items-start gap-3 type-body-sm text-ctx-body">
            <Lotus aria-hidden="true" className="mt-1 h-auto w-6 shrink-0 text-gold" />
            {t(k)}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function ChadavaWhat() {
  const t = useTranslations("pages.chadava.what");
  const tn = useTranslations("nav");
  return (
    <Section
      variant="ivory"
      pattern="lotus"
      patternPosition="bottom-right"
      waveTo="indigo"
      waveShape={2}
      className="pb-36"
      innerClassName="grid gap-12 lg:grid-cols-12 lg:gap-8"
    >
      <Reveal className="relative flex flex-col gap-6 lg:col-span-7">
        {/* a giant ghost of the word, behind the heading: the page's signature touch */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 -left-2 -z-10 font-display text-[clamp(7rem,22vw,15rem)] leading-none text-ink/[0.045] select-none lg:-top-16"
        >
          {tn("chadava")}
        </span>
        <SectionHeading eyebrow={t("eyebrow")} title={t("title")} />
        <p className="type-lead text-ctx-body measure">{t("p1")}</p>
        <p className="type-body text-ctx-body measure">{t("p2")}</p>
        <ScriptNote className="-rotate-2 self-start">{t("note")}</ScriptNote>
      </Reveal>
      <Reveal delay={150} className="lg:col-span-4 lg:col-start-9 lg:mt-24">
        <Card variant="cream" tilt="right" className="flex flex-col items-start gap-4">
          <TempleSilhouette aria-hidden="true" className="h-14 w-auto text-gold-ink" />
          <h3 className="type-h3 text-ctx-heading">{t("crossTitle")}</h3>
          <p className="type-body-sm text-ctx-body">{t("crossBody")}</p>
          <Button asChild variant="link" size="sm" arrow>
            <Link href="/temples">{t("crossCta")}</Link>
          </Button>
        </Card>
      </Reveal>
    </Section>
  );
}

const flowSteps = ["s1", "s2", "s3", "s4"] as const;
/** Staggered tops on desktop so the four steps do not sit on one line. */
const stepOffset = ["lg:mt-10", "lg:mt-3", "", "lg:mt-16"] as const;

export function ChadavaHow({ live = false }: { live?: boolean }) {
  const t = useTranslations("pages.chadava.how");
  return (
    <Section
      id="how"
      variant="indigo"
      noise={false}
      size="expansive"
      pattern="yantra"
      patternPosition="right"
      glow="bottom-left"
      waveTo="cream"
      waveShape={3}
      className="pb-36"
      innerClassName="flex flex-col gap-14"
    >
      <Reveal className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SectionHeading
            eyebrow={t("eyebrow")}
            title={t("title")}
            lead={live ? t("leadLive") : t("lead")}
          />
        </div>
      </Reveal>
      <RevealStagger
        as="ol"
        className="grid items-start gap-6 md:grid-cols-2 lg:grid-cols-12 lg:gap-6"
      >
        {flowSteps.map((k, i) => {
          const key = i === 2;
          return (
            <li
              key={k}
              className={cn(
                "relative flex flex-col gap-4 rounded-lg border p-7 md:p-8 lg:col-span-3",
                key
                  ? "border-gold/60 bg-gold/10 lg:-translate-y-5 lg:pb-12"
                  : "border-dark-border bg-dark-surface-elevated",
                stepOffset[i],
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "type-numeral leading-none text-ctx-accent",
                  key ? "text-7xl" : "text-5xl",
                )}
              >
                {i + 1}
              </span>
              {key ? (
                <Badge variant="gold" className="self-start">
                  {t("keyStep")}
                </Badge>
              ) : null}
              <h3 className="type-h3 text-ctx-heading">{t(`${k}Title`)}</h3>
              <p className="type-body-sm text-ctx-body">{t(`${k}Body`)}</p>
            </li>
          );
        })}
      </RevealStagger>
      {live ? null : (
        <p className="flex items-center gap-3 type-label text-ctx-muted">
          <Lotus aria-hidden="true" className="h-auto w-8 shrink-0 text-gold" />
          {t("status")}
        </p>
      )}
    </Section>
  );
}

const typeCards = [
  { key: "prasad", Icon: CandyIcon },
  { key: "lamp", Icon: FlameIcon },
  { key: "annadan", Icon: SoupIcon },
  { key: "cloth", Icon: FlowerIcon },
  { key: "dan", Icon: HandCoinsIcon },
] as const satisfies readonly { key: string; Icon: LucideIcon }[];

function TempleCardBig({ temple, locale }: { temple: SampleTemple; locale: string }) {
  const t = useTranslations("pages.chadava.list");
  const tf = useTranslations("pages.pujas.filters");
  return (
    <Card
      variant="plain"
      flush
      interactive
      className="flex h-full flex-col overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="relative flex aspect-[16/9] items-end justify-center overflow-hidden bg-grad-hero text-gold"
      >
        <Mandala className="absolute top-1/2 left-1/2 size-[130%] -translate-x-1/2 -translate-y-1/2 opacity-[0.15]" />
        <TempleSilhouette className="relative h-[92%] w-auto" />
        <GrainTexture opacity={0.04} />
      </div>
      <div className="flex flex-1 flex-col gap-4 p-7 md:p-9">
        <Badge variant="gold" className="self-start">
          {t("verified")}
        </Badge>
        <h3 className="type-h3 text-ctx-heading md:text-[2.25rem] md:leading-[1.1]">
          {pick(temple.name, locale)}
        </h3>
        <p className="type-body-sm text-ctx-muted">
          {tf(temple.city)} · {pick(temple.deity, locale)}
        </p>
        <p className="type-body text-ctx-body">{pick(temple.note, locale)}</p>
        <div className="mt-auto flex flex-col gap-2 border-t border-ctx-line pt-4">
          <p className="type-label text-ctx-muted">{t("offerings")}</p>
          <ul className="flex flex-col gap-2">
            {temple.offerings.map((o) => (
              <li
                key={o.name.en}
                className="flex items-baseline justify-between gap-4 type-body-sm text-ctx-heading"
              >
                <span>{pick(o.name, locale)}</span>
                <span className="type-numeral text-xl text-ctx-accent">
                  {formatRupees(o.amount, locale)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}

function TempleCardSmall({ temple, locale }: { temple: SampleTemple; locale: string }) {
  const t = useTranslations("pages.chadava.list");
  const tf = useTranslations("pages.pujas.filters");
  const from = Math.min(...temple.offerings.map((o) => o.amount));
  return (
    <Card variant="cream" interactive className="flex h-full gap-5">
      <TempleSilhouette
        aria-hidden="true"
        className="hidden h-20 w-auto shrink-0 text-gold-ink sm:block"
      />
      <div className="flex flex-col gap-2">
        <h3 className="type-h3 text-ctx-heading">{pick(temple.name, locale)}</h3>
        <p className="type-body-sm text-ctx-muted">
          {tf(temple.city)} · {pick(temple.deity, locale)}
        </p>
        <p className="type-body-sm text-ctx-heading">
          {t("offeringsFrom")}{" "}
          <span className="type-numeral text-xl text-ctx-accent">
            {formatRupees(from, locale)}
          </span>
        </p>
      </div>
    </Card>
  );
}

/**
 * What can be offered (kinds of offering, no prices) and, below it, the temples: sample
 * cards in sample mode, an honest "none listed yet, chadava opens soon" otherwise.
 */
export function ChadavaTypes({
  sample,
  locale,
  live,
}: {
  /** Invented sample temples (dev only; never once the API answered, decision 13). */
  sample: boolean;
  locale: string;
  /** Set when the API answered: the real directory, or the honest "none yet" state. */
  live?: { temples: TempleSummary[]; deities: DeityLabel[] };
}) {
  const t = useTranslations("pages.chadava.types");
  const tl = useTranslations("pages.chadava.list");
  const [big, ...small] = sampleTemples;

  return (
    <Section
      variant="cream"
      pattern="om"
      patternPosition="top-left"
      patternOpacity={0.04}
      waveTo="dark"
      waveShape={1}
      className="pb-36"
      innerClassName="flex flex-col gap-12 lg:gap-16"
    >
      <Reveal className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SectionHeading eyebrow={t("eyebrow")} title={t("title")} lead={t("lead")} />
        </div>
      </Reveal>

      <RevealStagger className="grid gap-5 md:grid-cols-2 lg:grid-cols-12 lg:gap-6">
        {/* the first kind is the biggest: flowers, the most familiar offering */}
        <div className="surface-dark relative isolate flex flex-col justify-between gap-10 overflow-hidden rounded-lg bg-indigo p-7 text-on-dark md:col-span-2 md:p-10 lg:col-span-6 lg:row-span-2">
          <Mandala
            aria-hidden="true"
            className="absolute -right-20 -bottom-20 -z-10 size-[24rem] text-gold opacity-[0.08]"
          />
          <GrainTexture opacity={0.04} />
          <FlowerIcon
            aria-hidden="true"
            className="size-16 stroke-[1.1] text-gold lg:size-20"
          />
          <div className="flex max-w-md flex-col gap-3">
            <h3 className="type-h2 text-ctx-heading">{t("flowersTitle")}</h3>
            <p className="type-body text-ctx-body">{t("flowersBody")}</p>
          </div>
        </div>
        {typeCards.map(({ key, Icon }, i) => (
          <Card
            key={key}
            variant={i % 3 === 1 ? "cream" : "plain"}
            className={cn(
              "flex flex-col gap-3",
              i === 0 && "lg:col-span-6",
              (i === 1 || i === 2) && "lg:col-span-3",
              i === 3 && "lg:col-span-5",
              i === 4 && "lg:col-span-7 lg:flex-row lg:items-center lg:gap-6",
            )}
          >
            <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-pill border border-gold-ink/30 text-gold-ink">
              <Icon aria-hidden="true" className="size-6" />
            </span>
            <div className="flex flex-col gap-1.5">
              <h3 className="type-h3 text-ctx-heading">{t(`${key}Title`)}</h3>
              <p className="type-body-sm text-ctx-body">{t(`${key}Body`)}</p>
            </div>
          </Card>
        ))}
      </RevealStagger>
      {live && live.temples.length > 0 ? null : (
        <p className="type-label text-ctx-muted">{t("note")}</p>
      )}

      {live && live.temples.length > 0 ? (
        <div className="flex flex-col gap-10" id="temples">
          <Reveal>
            <SectionHeading
              eyebrow={tl("eyebrow")}
              title={tl("liveTitle")}
              lead={tl("liveLead")}
            />
          </Reveal>
          <TempleDirectory temples={live.temples} deities={live.deities} />
        </div>
      ) : sample && !live ? (
        <div className="flex flex-col gap-10">
          <Reveal className="flex flex-col items-start gap-4">
            <SampleTag />
            <SectionHeading
              eyebrow={tl("eyebrow")}
              title={tl("sampleTitle")}
              lead={tl("sampleLead")}
            />
            <SampleNote />
          </Reveal>
          <div className="grid gap-6 lg:grid-cols-12 lg:gap-8">
            <Reveal className="lg:col-span-7 lg:row-span-3">
              <TempleCardBig temple={big} locale={locale} />
            </Reveal>
            {small.map((temple, i) => (
              <Reveal key={temple.id} delay={100 * (i + 1)} className="lg:col-span-5">
                <TempleCardSmall temple={temple} locale={locale} />
              </Reveal>
            ))}
          </div>
        </div>
      ) : (
        <Reveal className="grid items-center gap-6 border-t border-ctx-line pt-10 md:grid-cols-12 md:gap-8">
          <TempleSilhouette
            aria-hidden="true"
            className="h-24 w-auto text-gold-ink md:col-span-2"
          />
          <div className="flex flex-col gap-3 md:col-span-10">
            <h2 className="type-h2 text-ctx-heading">{tl("soonTitle")}</h2>
            <p className="type-body text-ctx-body measure">{tl("soonBody")}</p>
          </div>
        </Reveal>
      )}
    </Section>
  );
}

export function ChadavaTrust() {
  const t = useTranslations("pages.chadava.trust");
  const checks = ["c1", "c2", "c3"] as const;
  return (
    <Section
      variant="dark"
      pattern="mandala"
      patternPosition="right"
      glow="top-left"
      waveTo="ivory"
      waveShape={2}
      className="pb-36"
      innerClassName="flex flex-col gap-12"
    >
      <Reveal>
        <SectionHeading eyebrow={t("eyebrow")} title={t("title")} />
      </Reveal>
      <div className="grid gap-6 lg:grid-cols-12 lg:gap-8">
        <Reveal className="lg:col-span-7">
          <Card variant="dark" className="flex h-full flex-col gap-8 bg-indigo/60">
            <div className="grid items-center gap-8 md:grid-cols-[auto_1fr]">
              <IllusSplit className="h-36 w-full max-w-xs text-gold md:w-56" />
              <div className="flex flex-col gap-3">
                <h3 className="type-h3 text-ctx-heading md:text-[2.25rem]">
                  {t("bigTitle")}
                </h3>
                <p className="type-body text-ctx-body">{t("bigBody")}</p>
              </div>
            </div>
            <SplitDiagram />
          </Card>
        </Reveal>
        <div className="flex flex-col gap-6 lg:col-span-5 lg:gap-8">
          <Reveal delay={120}>
            <Card variant="dark" className="flex flex-col gap-4">
              <ReceiptTextIcon
                aria-hidden="true"
                className="size-10 stroke-[1.25] text-gold"
              />
              <h3 className="type-h3 text-ctx-heading">{t("receiptTitle")}</h3>
              <p className="type-body-sm text-ctx-body">{t("receiptBody")}</p>
            </Card>
          </Reveal>
          <Reveal delay={240}>
            <Card variant="dark" className="flex flex-col gap-5">
              <div className="flex items-start gap-5">
                <IllusSeal className="size-16 shrink-0 text-gold" />
                <div className="flex flex-col gap-2">
                  <h3 className="type-h3 text-ctx-heading">{t("verifyTitle")}</h3>
                  <p className="type-body-sm text-ctx-body">{t("verifyBody")}</p>
                </div>
              </div>
              <ul className="flex flex-col gap-2.5 border-t border-dark-border pt-4">
                {checks.map((c) => (
                  <li
                    key={c}
                    className="flex items-start gap-3 type-body-sm text-ctx-heading"
                  >
                    <CheckIcon
                      aria-hidden="true"
                      className="mt-0.5 size-5 shrink-0 text-gold"
                    />
                    {t(c)}
                  </li>
                ))}
              </ul>
            </Card>
          </Reveal>
        </div>
      </div>
    </Section>
  );
}

export function ChadavaFaq({
  items,
  live = false,
}: {
  items: FaqItem[];
  live?: boolean;
}) {
  const t = useTranslations("pages.chadava");
  return (
    <Section
      variant="ivory"
      pattern="yantra"
      patternPosition="left"
      innerClassName="grid gap-12 lg:grid-cols-12 lg:gap-8"
    >
      <div className="flex flex-col gap-8 lg:col-span-7">
        <Reveal>
          <SectionHeading eyebrow={t("faq.eyebrow")} title={t("faq.title")} />
        </Reveal>
        <Reveal delay={100}>
          <Faq items={items} name="chadava-faq" />
        </Reveal>
      </div>
      <Reveal delay={160} className="lg:col-span-4 lg:col-start-9 lg:mt-24">
        <aside className="surface-dark sticky top-28 flex flex-col items-start gap-5 rounded-lg bg-indigo p-7 text-on-dark md:p-9">
          <Lotus aria-hidden="true" className="h-auto w-14 text-gold" />
          <h2 className="type-h3 text-ctx-heading">
            {live ? t("cta.titleLive") : t("cta.title")}
          </h2>
          <p className="type-body-sm text-ctx-body">
            {live ? t("cta.bodyLive") : t("cta.body")}
          </p>
          <OfferButton
            live={live}
            label={live ? t("cta.buttonLive") : t("cta.button")}
            className="w-full"
          />
          <div className="flex flex-col items-start gap-1 border-t border-dark-border pt-4">
            <Button asChild variant="link" size="sm" arrow>
              <Link href="/pujas">{t("cta.pujas")}</Link>
            </Button>
            <Button asChild variant="link" size="sm" arrow>
              <Link href="/temples">{t("cta.temples")}</Link>
            </Button>
          </div>
        </aside>
      </Reveal>
    </Section>
  );
}
