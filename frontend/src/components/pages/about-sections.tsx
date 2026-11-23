import { useTranslations } from "next-intl";
import { Lotus, Particles } from "@/components/art";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import {
  HandStrike,
  HandUnderline,
  IllusNiche,
  IllusSeal,
  IllusSplit,
} from "./illustrations";

export function AboutHero() {
  const t = useTranslations("pages.about.hero");
  return (
    <Section
      variant="dark"
      gradient
      pattern="om"
      patternPosition="right"
      patternOpacity={0.06}
      glow="bottom-left"
      size="hero"
      waveTo="ivory"
      waveShape={2}
      background={<Particles count={18} seed={55} />}
      innerClassName="grid items-center gap-12 lg:grid-cols-12 lg:gap-6"
    >
      <div className="enter flex flex-col items-start gap-6 lg:col-span-8">
        <SectionHeading
          as="h1"
          size="display"
          eyebrow={t("eyebrow")}
          title={t("title")}
          lead={t("lead")}
        />
      </div>
      <div className="enter lg:col-span-3 lg:col-start-10 lg:translate-y-16">
        <Card variant="plain" tilt="right" className="flex flex-col gap-3 p-7 shadow-lg">
          <p className="type-eyebrow text-ctx-eyebrow">{t("noteLabel")}</p>
          <p className="type-h3 text-ctx-heading">{t("note")}</p>
          <Lotus aria-hidden="true" className="mt-1 h-auto w-12 text-gold-ink" />
        </Card>
      </div>
    </Section>
  );
}

export function AboutStory() {
  const t = useTranslations("pages.about.story");
  return (
    <>
      <Section
        variant="ivory"
        pattern="lotus"
        patternPosition="bottom-right"
        waveTo="indigo"
        waveShape={1}
        waveFlip
        className="pb-36"
        innerClassName="grid gap-12 lg:grid-cols-12 lg:gap-10"
      >
        <Reveal className="flex flex-col gap-6 lg:col-span-5">
          <p className="type-eyebrow text-ctx-eyebrow">{t("eyebrow")}</p>
          <p className="type-h2 text-ctx-heading">
            <span className="relative inline-block">
              {t("quote")}
              <HandUnderline className="text-gold-ink/70" />
            </span>
          </p>
        </Reveal>
        <Reveal
          delay={140}
          className="flex flex-col gap-6 lg:col-span-6 lg:col-start-7 lg:pt-28"
        >
          <p className="type-lead text-ctx-heading measure">{t("p1")}</p>
          <p className="type-body text-ctx-body measure">{t("p2")}</p>
          <p className="type-body text-ctx-body measure">{t("p3")}</p>
        </Reveal>
      </Section>
    </>
  );
}

const principles = [
  { key: "p1", Art: IllusNiche, n: "01" },
  { key: "p2", Art: IllusSeal, n: "02" },
  { key: "p3", Art: IllusSplit, n: "03" },
] as const;

export function AboutPrinciples() {
  const t = useTranslations("pages.about.principles");
  return (
    <>
      <Section
        variant="indigo"
        noise={false}
        size="expansive"
        waveTo="cream"
        waveShape={3}
        className="pb-36"
        pattern="mandala"
        patternPosition="left"
        glow="top-right"
        innerClassName="flex flex-col gap-12"
      >
        <Reveal>
          <SectionHeading eyebrow={t("eyebrow")} title={t("title")} />
        </Reveal>
        <div className="grid gap-6 lg:grid-cols-12 lg:gap-8">
          {principles.map(({ key, Art, n }, i) => (
            <Reveal
              key={key}
              delay={i * 110}
              className={cn(
                i === 0 && "lg:col-span-7 lg:row-span-2",
                i === 1 && "lg:col-span-5",
                i === 2 && "lg:col-span-5 lg:translate-x-6",
              )}
            >
              <Card
                variant="dark"
                className={cn(
                  "relative flex h-full overflow-hidden",
                  i === 0
                    ? "flex-col justify-between gap-10 bg-indigo-deep/60"
                    : "items-start gap-5",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute type-numeral text-gold opacity-[0.12]",
                    i === 0 ? "top-3 right-6 text-[8rem]" : "right-5 bottom-1 text-6xl",
                  )}
                >
                  {n}
                </span>
                <Art
                  className={cn(
                    "shrink-0 text-gold",
                    i === 0 ? "h-56 w-56 lg:h-64 lg:w-64" : "h-20 w-20",
                  )}
                />
                <div className="relative flex flex-col gap-3">
                  <h3
                    className={cn(
                      "type-h3 text-ctx-heading",
                      i === 0 && "md:text-[2.25rem] md:leading-[1.1]",
                    )}
                  >
                    {t(`${key}Title`)}
                  </h3>
                  <p
                    className={cn(
                      "text-ctx-body",
                      i === 0 ? "type-body measure" : "type-body-sm",
                    )}
                  >
                    {t(`${key}Body`)}
                  </p>
                </div>
              </Card>
            </Reveal>
          ))}
        </div>
      </Section>
    </>
  );
}

const nevers = ["i1", "i2", "i3", "i4"] as const;

export function AboutNever() {
  const t = useTranslations("pages.about.never");
  const tc = useTranslations("pages.common");
  return (
    <>
      <Section
        variant="cream"
        size="compact"
        innerClassName="grid gap-10 lg:grid-cols-12 lg:items-center"
      >
        <Reveal className="lg:col-span-4">
          <SectionHeading eyebrow={t("eyebrow")} title={t("title")} />
        </Reveal>
        <Reveal delay={120} className="flex flex-col gap-8 lg:col-span-7 lg:col-start-6">
          <ul className="flex flex-col gap-3">
            {nevers.map((k, i) => (
              <li key={k} className={cn(i % 2 === 1 && "lg:ml-10")}>
                <span className="relative inline-block type-h3 text-ctx-heading">
                  {t(k)}
                  <HandStrike className="text-saffron-ink/70" />
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col items-start gap-5">
            <p className="flex items-center gap-3 type-body-sm text-ctx-body">
              <Lotus aria-hidden="true" className="h-auto w-9 shrink-0 text-gold-ink" />
              {t("closing")}
            </p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button asChild variant="primary-light">
                <Link href="/pujas">{tc("explorePujas")}</Link>
              </Button>
              <Button asChild variant="secondary-light">
                <Link href="/chadava">{tc("howChadava")}</Link>
              </Button>
            </div>
          </div>
        </Reveal>
      </Section>
    </>
  );
}
