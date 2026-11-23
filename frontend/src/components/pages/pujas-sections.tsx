import { useTranslations } from "next-intl";
import { DiyaFlame, GrainTexture, Lotus, Mandala, Particles } from "@/components/art";
import { Badge, Pill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Reveal, RevealStagger } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";
import { IllusDoor, IllusRecorded, IllusVideo, TempleSilhouette } from "./illustrations";
import { PujaCatalogue } from "./puja-catalogue";
import type { CatalogueItem } from "./puja-types";
import { SampleNote, SampleTag } from "./sample-tag";

/** Compact dark band that closes the page with two honest next steps. */
function ClosingBand({ line }: { line: string }) {
  const tc = useTranslations("pages.common");
  return (
    <>
      <Section
        variant="indigo"
        noise={false}
        size="compact"
        pattern="lotus"
        patternPosition="bottom-right"
        innerClassName="flex flex-col items-start justify-between gap-6 md:flex-row md:items-center"
      >
        <p className="max-w-[28ch] type-h3 text-ctx-heading">{line}</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button asChild variant="secondary">
            <Link href="/chadava">{tc("howChadava")}</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link href="/about">{tc("ourPrinciples")}</Link>
          </Button>
        </div>
      </Section>
    </>
  );
}

/** Sample mode: compact dark hero, filterable grid, closing band. */
export function PujasCatalogueView({ items }: { items: CatalogueItem[] }) {
  const t = useTranslations("pages.pujas");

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
        background={<Particles count={16} seed={21} />}
        innerClassName="grid items-end gap-10 pb-6 lg:grid-cols-12 lg:gap-8"
      >
        <div className="enter flex flex-col gap-5 lg:col-span-7">
          <div className="flex flex-wrap items-center gap-3">
            <SampleTag />
          </div>
          <SectionHeading
            as="h1"
            size="h1"
            eyebrow={t("hero.eyebrow")}
            title={t("hero.title")}
            lead={t("hero.lead")}
          />
        </div>
        <aside
          aria-labelledby="pujas-panel-title"
          className="surface-dark rounded-lg border border-dark-border bg-dark-surface-elevated p-6 backdrop-blur-[16px] lg:col-span-4 lg:col-start-9 lg:mb-2 lg:translate-y-4"
        >
          <p id="pujas-panel-title" className="type-eyebrow text-ctx-eyebrow">
            {t("hero.panelTitle")}
          </p>
          <ul className="mt-4 flex flex-col gap-3">
            {(["panel1", "panel2", "panel3"] as const).map((k) => (
              <li
                key={k}
                className="flex items-start gap-3 type-body-sm text-ctx-heading"
              >
                <Lotus
                  aria-hidden="true"
                  className="mt-1 h-auto w-6 shrink-0 text-gold"
                />
                {t(`hero.${k}`)}
              </li>
            ))}
          </ul>
        </aside>
      </Section>
      <Section
        variant="ivory"
        size="expansive"
        waveTo="indigo"
        waveShape={1}
        waveFlip
        className="!justify-start pb-36"
      >
        <SampleNote className="mb-6" />
        <PujaCatalogue items={items} />
      </Section>
      <ClosingBand line={t("closing")} />
    </>
  );
}

const ways = [
  { key: "door", Art: IllusDoor },
  { key: "video", Art: IllusVideo },
  { key: "recorded", Art: IllusRecorded },
  { key: "temple", Art: TempleSilhouette },
] as const;

/** Production: an honest, designed "launching soon" state. No catalogue items are invented. */
export function PujasSoonView() {
  const t = useTranslations("pages.pujas");
  const tc = useTranslations("pages.common");
  const browse = [
    "browseFestival",
    "browseDeity",
    "browseLifeEvent",
    "browseEveryday",
  ] as const;

  return (
    <>
      <Section
        variant="dark"
        gradient
        pattern="mandala"
        patternPosition="center"
        patternOpacity={0.04}
        glow="top-right"
        size="hero"
        waveTo="ivory"
        waveShape={3}
        background={<Particles count={18} seed={8} />}
        innerClassName="grid items-center gap-12 lg:grid-cols-12"
      >
        <div className="enter flex flex-col items-start gap-6 lg:col-span-7">
          <Badge variant="gold">{tc("launchingSoon")}</Badge>
          <SectionHeading
            as="h1"
            size="display"
            eyebrow={t("hero.eyebrow")}
            title={t("soon.title")}
            lead={t("soon.lead")}
          />
          <div className="mt-2 flex flex-col gap-3 sm:flex-row">
            <Button asChild size="lg" fullWidthMobile>
              <Link href="/chadava">{tc("howChadava")}</Link>
            </Button>
            <Button asChild size="lg" variant="secondary" fullWidthMobile>
              <Link href="/about">{tc("ourPrinciples")}</Link>
            </Button>
          </div>
        </div>
        {/* An arched doorway with a lit diya: the page that has not opened yet. */}
        <div
          aria-hidden="true"
          className="flex justify-center lg:col-span-4 lg:col-start-9"
        >
          <div className="relative flex aspect-[3/4] w-56 items-end justify-center overflow-hidden rounded-t-[999px] border border-gold/30 bg-indigo/60 sm:w-64 lg:w-72">
            <Mandala className="absolute top-[38%] left-1/2 size-[160%] -translate-x-1/2 -translate-y-1/2 text-gold opacity-[0.12]" />
            <div className="absolute inset-x-6 top-6 bottom-0 rounded-t-[999px] border border-gold/20" />
            <div className="absolute bottom-0 h-1/2 w-full bg-gradient-to-t from-indigo-deep/80 to-transparent" />
            <DiyaFlame className="relative mb-10 w-20 drop-shadow-[0_0_24px_rgb(201_168_76/0.55)]" />
            <GrainTexture opacity={0.05} />
          </div>
        </div>
      </Section>

      <Section
        variant="ivory"
        pattern="yantra"
        patternPosition="left"
        waveTo="indigo"
        waveShape={2}
        className="pb-36"
        innerClassName="grid gap-12 lg:grid-cols-12"
      >
        <div className="lg:col-span-4">
          <div className="lg:sticky lg:top-32">
            <SectionHeading eyebrow={t("soon.waysEyebrow")} title={t("soon.waysTitle")} />
          </div>
        </div>
        <RevealStagger className="grid gap-6 sm:grid-cols-2 lg:col-span-8 lg:gap-8">
          {ways.map(({ key, Art }, i) => (
            <Card
              key={key}
              variant={i === 0 ? "plain" : i === 3 ? "cream" : "plain"}
              className={`flex flex-col gap-4 ${i % 2 === 1 ? "sm:mt-12" : ""} ${i === 0 ? "sm:row-span-1" : ""}`}
            >
              <Art className="h-28 w-full max-w-48 text-gold-ink" />
              <h2 className="type-h3 text-ctx-heading">{t(`soon.${key}Title`)}</h2>
              <p className="type-body-sm text-ctx-body">{t(`soon.${key}Body`)}</p>
            </Card>
          ))}
        </RevealStagger>
      </Section>

      <Section
        variant="indigo"
        noise={false}
        size="compact"
        pattern="om"
        patternPosition="right"
        innerClassName="grid items-center gap-8 lg:grid-cols-12"
      >
        <Reveal className="lg:col-span-5">
          <SectionHeading
            eyebrow={t("soon.browseEyebrow")}
            title={t("soon.browseTitle")}
            size="h2"
          />
        </Reveal>
        <Reveal delay={120} className="flex flex-col gap-6 lg:col-span-7">
          <p className="type-body text-ctx-body measure">{t("soon.browseBody")}</p>
          <ul className="flex flex-wrap gap-2">
            {browse.map((k) => (
              <li key={k}>
                <Pill static>{t(`soon.${k}`)}</Pill>
              </li>
            ))}
          </ul>
        </Reveal>
      </Section>
    </>
  );
}
