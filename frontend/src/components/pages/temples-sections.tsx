import { useTranslations } from "next-intl";
import { GrainTexture, Lotus, Mandala, Particles } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Reveal, RevealStagger } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import {
  sampleTemples,
  type SampleTemple,
  type TemplePujaMode,
} from "@/content/sample/pages";
import { TempleDirectory } from "@/components/temples/temple-directory";
import type { DeityLabel } from "@/components/temples/temple-card";
import { Link } from "@/i18n/navigation";
import type { TempleSummary } from "@/lib/temples/types";
import { cn } from "@/lib/utils";
import { formatRupees, pick } from "./format";
import { IllusRecorded, IllusVideo, TempleSilhouette, WobblyLine } from "./illustrations";
import { SampleNote, SampleTag } from "./sample-tag";
import { TemplePujaScene } from "./temple-puja-scene";

/**
 * Temple Pujas (route /temples): a puja that a temple's own priests perform on your behalf.
 * It is a separate product from Chadava (an offering you send, see chadava-sections.tsx).
 * Everything here is "coming later" and says so; nothing is invented in production.
 */

export function TemplesHero({ live = false }: { live?: boolean }) {
  const t = useTranslations("pages.temples.hero");
  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="right"
      glow="top-left"
      size="hero"
      waveTo="ivory"
      waveShape={2}
      background={<Particles count={16} seed={72} />}
      innerClassName="grid items-center gap-12 lg:grid-cols-12 lg:gap-8"
    >
      <div className="enter flex flex-col items-start gap-6 lg:col-span-7">
        <Badge variant="gold">{live ? t("badgeLive") : t("badge")}</Badge>
        <SectionHeading
          as="h1"
          size="display"
          eyebrow={t("eyebrow")}
          title={t("title")}
          lead={live ? t("leadLive") : t("lead")}
        />
        <Button asChild size="lg" variant="secondary" fullWidthMobile className="mt-2">
          <a href={live ? "#temples" : "#how"}>{live ? t("ctaLive") : t("cta")}</a>
        </Button>
      </div>
      <div className="enter lg:col-span-5 lg:translate-y-4 lg:-rotate-1">
        <TemplePujaScene />
      </div>
    </Section>
  );
}

/** The cross-link to Chadava, as a card. Used on the compare block and the closing strip. */
export function TemplesCompare() {
  const t = useTranslations("pages.temples.compare");
  return (
    <Section
      variant="ivory"
      pattern="lotus"
      patternPosition="bottom-right"
      waveTo="indigo"
      waveShape={3}
      className="pb-36"
      innerClassName="flex flex-col gap-12"
    >
      <Reveal className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SectionHeading eyebrow={t("eyebrow")} title={t("title")} lead={t("lead")} />
        </div>
      </Reveal>
      <div className="grid gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
        <Reveal className="lg:col-span-7">
          <div className="surface-dark relative isolate flex h-full flex-col gap-6 overflow-hidden rounded-lg bg-indigo p-7 text-on-dark md:p-10">
            <Mandala
              aria-hidden="true"
              className="absolute -right-24 -bottom-24 -z-10 size-[26rem] text-gold opacity-[0.08]"
            />
            <GrainTexture opacity={0.04} />
            <div className="flex items-start justify-between gap-4">
              <TempleSilhouette
                aria-hidden="true"
                className="h-20 w-auto text-gold md:h-24"
              />
              <Badge variant="gold">{t("pujaTag")}</Badge>
            </div>
            <h3 className="type-h2 text-ctx-heading">{t("pujaTitle")}</h3>
            <p className="type-body text-ctx-body measure">{t("pujaBody")}</p>
          </div>
        </Reveal>
        <Reveal delay={140} className="lg:col-span-5 lg:mt-12 lg:rotate-1">
          <Card variant="plain" className="flex flex-col items-start gap-4">
            <Lotus aria-hidden="true" className="h-auto w-12 text-gold-ink" />
            <h3 className="type-h3 text-ctx-heading">{t("chadavaTitle")}</h3>
            <p className="type-body-sm text-ctx-body">{t("chadavaBody")}</p>
            <Button asChild variant="link" size="sm" arrow>
              <Link href="/chadava">{t("chadavaCta")}</Link>
            </Button>
          </Card>
        </Reveal>
      </div>
    </Section>
  );
}

const flowSteps = ["s1", "s2", "s3", "s4"] as const;

export function TemplesHow({ live = false }: { live?: boolean }) {
  const t = useTranslations("pages.temples.how");
  const tm = useTranslations("pages.temples.modes");
  return (
    <Section
      id="how"
      variant="indigo"
      noise={false}
      pattern="yantra"
      patternPosition="left"
      glow="bottom-right"
      waveTo="cream"
      waveShape={1}
      className="pb-36"
      innerClassName="flex flex-col gap-16"
    >
      <div className="grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="lg:sticky lg:top-32">
            <SectionHeading
              eyebrow={t("eyebrow")}
              title={t("title")}
              lead={live ? t("leadLive") : t("lead")}
            />
            {live ? null : (
              <p className="mt-6 flex items-center gap-3 type-label text-ctx-muted">
                <Lotus aria-hidden="true" className="h-auto w-8 shrink-0 text-gold" />
                {t("status")}
              </p>
            )}
          </div>
        </div>
        <RevealStagger
          as="ol"
          className="relative flex flex-col gap-10 lg:col-span-6 lg:col-start-7"
        >
          <span
            aria-hidden="true"
            className="absolute top-6 bottom-6 left-6 -translate-x-1/2"
          >
            <WobblyLine className="text-gold/50" />
          </span>
          {flowSteps.map((k, i) => (
            <li key={k} className={cn("relative flex gap-6", i % 2 === 1 && "lg:ml-12")}>
              <span className="relative z-10 flex size-12 shrink-0 items-center justify-center rounded-full border border-gold/60 bg-indigo type-numeral text-2xl text-ctx-accent">
                {i + 1}
              </span>
              <div className="flex flex-col gap-2 pb-2">
                <h3 className="type-h3 text-ctx-heading">{t(`${k}Title`)}</h3>
                <p className="type-body text-ctx-body measure">{t(`${k}Body`)}</p>
              </div>
            </li>
          ))}
        </RevealStagger>
      </div>

      <div className="flex flex-col gap-8">
        <Reveal>
          <h3 className="type-h2 text-ctx-heading">{tm("title")}</h3>
        </Reveal>
        <RevealStagger className="grid gap-6 lg:grid-cols-12 lg:items-start">
          <Card variant="dark" className="flex flex-col gap-5 lg:col-span-6 lg:p-12">
            <IllusVideo className="h-36 w-auto self-start text-gold lg:h-44" />
            <h4 className="type-h3 text-ctx-heading">{tm("liveTitle")}</h4>
            <p className="type-body text-ctx-body">{tm("liveBody")}</p>
          </Card>
          <Card variant="dark" className="flex flex-col gap-4 lg:col-span-3 lg:mt-10">
            <TempleSilhouette
              aria-hidden="true"
              className="h-16 w-auto self-start text-gold"
            />
            <h4 className="type-h3 text-ctx-heading">{tm("inPersonTitle")}</h4>
            <p className="type-body-sm text-ctx-body">{tm("inPersonBody")}</p>
          </Card>
          <Card variant="dark" className="flex flex-col gap-4 lg:col-span-3 lg:mt-4">
            <IllusRecorded className="h-16 w-auto self-start text-gold" />
            <h4 className="type-h3 text-ctx-heading">{tm("recordedTitle")}</h4>
            <p className="type-body-sm text-ctx-body">{tm("recordedBody")}</p>
          </Card>
        </RevealStagger>
        <p className="type-label text-ctx-muted">{tm("note")}</p>
      </div>
    </Section>
  );
}

function ModePills({ modes }: { modes: TemplePujaMode[] }) {
  const t = useTranslations("pages.temples.list");
  return (
    <ul className="flex flex-wrap gap-1.5">
      {modes.map((m) => (
        <li key={m}>
          <Badge variant="neutral" className="px-2.5 py-0.5">
            {t(m)}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function PujaRows({ temple, locale }: { temple: SampleTemple; locale: string }) {
  const t = useTranslations("pages.temples.list");
  return (
    <div className="mt-auto flex flex-col gap-3 border-t border-ctx-line pt-4">
      <p className="type-label text-ctx-muted">{t("pujas")}</p>
      <ul className="flex flex-col gap-4">
        {temple.pujas.map((p) => (
          <li key={p.name.en} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-4 type-body-sm text-ctx-heading">
              <span>{pick(p.name, locale)}</span>
              <span className="type-numeral text-xl text-ctx-accent">
                {formatRupees(p.amount, locale)}
              </span>
            </div>
            <ModePills modes={p.modes} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function TempleCardBig({ temple, locale }: { temple: SampleTemple; locale: string }) {
  const t = useTranslations("pages.temples.list");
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
        <PujaRows temple={temple} locale={locale} />
      </div>
    </Card>
  );
}

function TempleCardSmall({ temple, locale }: { temple: SampleTemple; locale: string }) {
  const tf = useTranslations("pages.pujas.filters");
  return (
    <Card variant="cream" interactive className="flex h-full flex-col gap-4">
      <div className="flex gap-5">
        <TempleSilhouette
          aria-hidden="true"
          className="hidden h-16 w-auto shrink-0 text-gold-ink sm:block"
        />
        <div className="flex flex-col gap-1.5">
          <h3 className="type-h3 text-ctx-heading">{pick(temple.name, locale)}</h3>
          <p className="type-body-sm text-ctx-muted">
            {tf(temple.city)} · {pick(temple.deity, locale)}
          </p>
        </div>
      </div>
      <PujaRows temple={temple} locale={locale} />
    </Card>
  );
}

/**
 * Temples and their pujas: sample cards in sample mode, an honest "none listed yet"
 * otherwise. Ends with the cross-link strip to Chadava.
 */
export function TemplesList({
  sample,
  locale,
  live,
}: {
  /** Invented sample temples (dev only; never once the API answered, decision 13). */
  sample: boolean;
  locale: string;
  /** Set when the API answered: the real directory, or an honest empty state. */
  live?: { temples: TempleSummary[]; deities: DeityLabel[] };
}) {
  const t = useTranslations("pages.temples.list");
  const tx = useTranslations("pages.temples.cross");
  const [big, ...small] = sampleTemples;

  return (
    <Section
      id="temples"
      variant="cream"
      size={sample || live ? "default" : "compact"}
      pattern={sample || (live && live.temples.length > 0) ? false : "lotus"}
      patternPosition="bottom-right"
      innerClassName="flex flex-col gap-10"
    >
      {live && live.temples.length > 0 ? (
        <>
          <Reveal className="flex flex-col items-start gap-4">
            <SectionHeading
              eyebrow={t("eyebrow")}
              title={t("liveTitle")}
              lead={t("liveLead")}
            />
          </Reveal>
          <TempleDirectory temples={live.temples} deities={live.deities} />
        </>
      ) : live ? (
        <Reveal
          className="grid items-center gap-8 md:grid-cols-12"
          data-testid="temples-empty"
        >
          <TempleSilhouette
            aria-hidden="true"
            className="h-32 w-auto text-gold-ink md:col-span-3"
          />
          <div className="flex flex-col items-start gap-4 md:col-span-9">
            <h2 className="type-h2 text-ctx-heading">{t("emptyTitle")}</h2>
            <p className="type-body text-ctx-body measure">{t("emptyBody")}</p>
          </div>
        </Reveal>
      ) : sample ? (
        <>
          <Reveal className="flex flex-col items-start gap-4">
            <SampleTag />
            <SectionHeading
              eyebrow={t("eyebrow")}
              title={t("sampleTitle")}
              lead={t("sampleLead")}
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
        </>
      ) : (
        <Reveal className="grid items-center gap-8 md:grid-cols-12">
          <TempleSilhouette
            aria-hidden="true"
            className="h-32 w-auto text-gold-ink md:col-span-3"
          />
          <div className="flex flex-col items-start gap-4 md:col-span-9">
            <h2 className="type-h2 text-ctx-heading">{t("soonTitle")}</h2>
            <p className="type-body text-ctx-body measure">{t("soonBody")}</p>
          </div>
        </Reveal>
      )}

      <Reveal>
        <div className="surface-dark relative isolate flex flex-col items-start gap-5 overflow-hidden rounded-lg bg-indigo-deep p-7 text-on-dark md:flex-row md:items-center md:justify-between md:p-9">
          <GrainTexture opacity={0.04} />
          <div className="flex items-center gap-5">
            <Lotus aria-hidden="true" className="hidden h-auto w-14 text-gold sm:block" />
            <div className="flex flex-col gap-1.5">
              <p className="type-h3 text-ctx-heading">{tx("title")}</p>
              <p className="type-body-sm text-ctx-body">{tx("body")}</p>
            </div>
          </div>
          <Button asChild variant="secondary" fullWidthMobile className="shrink-0">
            <Link href="/chadava">{tx("cta")}</Link>
          </Button>
        </div>
      </Reveal>
    </Section>
  );
}
