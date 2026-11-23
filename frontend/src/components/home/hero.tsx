import { PackageCheckIcon, ReceiptTextIcon, ShieldCheckIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, type CSSProperties } from "react";
import { Particles, ShimmerText } from "@/components/art";
import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/ui/eyebrow";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";
import type { HomeSample } from "@/content/sample/home";
import { HeroArt, HeroChakra } from "./hero-art";
import { QuickBooking } from "./quick-booking";
import { SampleTag } from "./sample-tag";
import { ScrollCue } from "./scroll-cue";

/** Hand-drawn underline beneath the headline accent (an uneven stroke, not a ruler line). */
function Squiggle({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 220 12"
      aria-hidden="true"
      focusable="false"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    >
      <path
        className="draw-on-load"
        pathLength={1}
        d="M3 8C26 2 44 11 72 6s52-5 80 1 44 2 65-3"
      />
    </svg>
  );
}

/**
 * Headline words, each in a mask so it rises into place on load (CSS only, content is in the
 * HTML and readable without JS or with reduced motion). With `accentLast` the final word is
 * gold with a slow shimmer sweep (used when the headline itself carries the accent).
 */
function Words({ text, accentLast = false }: { text: string; accentLast?: boolean }) {
  const words = text.split(" ");
  return (
    <>
      {words.map((w, i) => (
        <Fragment key={i}>
          {i > 0 ? " " : null}
          <span className="word-mask">
            <span className="word" style={{ "--w": i } as CSSProperties}>
              {accentLast && i === words.length - 1 ? (
                <ShimmerText className="text-ctx-accent">{w}</ShimmerText>
              ) : (
                w
              )}
            </span>
          </span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * Hero (design.md §5.2 + §14). Asymmetric split: the statement on the left, a floating
 * quick-booking card on the right with an offset gold frame. Hindi leads in /hi; in /en the
 * Hindi phrase is a gold accent above the English headline. Everything above the fold is
 * server-rendered HTML + CSS (the only JS is the form's validation and the chevron fade).
 * `sample` carries the invented testimonial and counter; absent in production.
 */
export function Hero({ sample }: { sample: HomeSample["hero"] | null }) {
  const t = useTranslations("home.hero");
  const locale = useLocale();
  const hi = locale === "hi";

  const accent = (
    <p
      lang="hi"
      className={
        hi
          ? "enter max-w-[22ch] type-h3 text-ctx-body"
          : "enter font-hindi text-[clamp(2rem,1.4rem+2.4vw,3.25rem)] leading-[1.3] text-gold"
      }
      style={{ "--delay": hi ? "180ms" : "60ms" } as CSSProperties}
    >
      {hi ? t("accent") : <ShimmerText>{t("accent")}</ShimmerText>}
      {hi ? null : <Squiggle className="mt-1 h-3 w-40 text-gold/70" />}
    </p>
  );

  const trust = [
    { Icon: ShieldCheckIcon, key: "pandits" },
    { Icon: PackageCheckIcon, key: "samagri" },
    { Icon: ReceiptTextIcon, key: "offerings" },
  ] as const;

  return (
    <Section
      variant="dark"
      gradient
      glow="top-right"
      stars={false}
      ambient
      size="hero"
      className="hero-section pb-16 lg:pb-8"
      aria-labelledby="hero-title"
      background={
        <>
          <Particles count={15} />
          <HeroArt />
          <ScrollCue href="#services" label={t("scrollCue")} />
        </>
      }
      innerClassName="flex flex-col gap-8 lg:gap-5"
    >
      {/* statement (left) + the chakra emblem (right, its own cell: never cropped or overlapped) */}
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-[minmax(0,1fr)_300px] md:items-start lg:grid-cols-12 lg:items-stretch lg:gap-x-12">
        <div className="flex flex-col items-start gap-4 md:order-1 md:gap-5 lg:col-span-7 lg:justify-center">
          <Eyebrow rule className="enter">
            {t("eyebrow")}
          </Eyebrow>
          {hi ? null : accent}
          <h1
            id="hero-title"
            className={
              hi
                ? "hero-h1 type-display text-ctx-heading"
                : "hero-h1 max-w-[18ch] type-h1 text-ctx-heading sm:max-w-[20ch]"
            }
          >
            <Words text={t("title")} accentLast={hi} />
          </h1>
          {hi ? accent : null}
          <p
            className="enter hero-lead max-w-[34rem] type-lead text-ctx-body"
            style={{ "--delay": "240ms" } as CSSProperties}
          >
            {t("subtitle")}
          </p>
          <div
            className="enter flex w-full flex-col items-stretch gap-3 sm:w-auto sm:flex-row sm:items-center sm:gap-6"
            style={{ "--delay": "340ms" } as CSSProperties}
          >
            <Button asChild size="lg" fullWidthMobile>
              <Link href="/pujas">{t("ctaPrimary")}</Link>
            </Button>
            <Button asChild size="md" variant="link" arrow className="hero-secondary-cta">
              <a href="#how-it-works">{t("ctaSecondary")}</a>
            </Button>
          </div>

          {sample ? (
            <figure
              data-sample="hero"
              className="enter hero-quote mt-1 max-w-[40rem] border-l-2 border-gold/60 pl-5"
              style={{ "--delay": "460ms" } as CSSProperties}
            >
              <blockquote className="font-display text-lg leading-snug text-ctx-heading italic [html:lang(hi)_&]:not-italic">
                <p>“{sample.quote}”</p>
              </blockquote>
              <figcaption className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm text-ctx-muted">
                <span>
                  — {sample.name}, {sample.city}
                </span>
                <SampleTag />
              </figcaption>
            </figure>
          ) : null}
        </div>

        <HeroChakra />
      </div>

      {/* quick-booking bar, docked under the statement */}
      <div className="enter" style={{ "--delay": "300ms" } as CSSProperties}>
        <QuickBooking
          aside={
            sample ? (
              <div
                data-sample="hero-counter"
                className="flex flex-wrap items-center gap-x-3 gap-y-1"
              >
                <span
                  aria-hidden="true"
                  className="live-glow size-2.5 shrink-0 rounded-full bg-gold"
                />
                <p className="type-body-sm text-ctx-body">
                  <span className="mr-1.5 type-numeral text-[1.25rem] text-ctx-accent">
                    {new Intl.NumberFormat(hi ? "hi-IN" : "en-IN").format(
                      sample.counterValue,
                    )}
                  </span>
                  {sample.counterText}
                </p>
                <SampleTag />
              </div>
            ) : null
          }
        />
      </div>

      {/* trust row: one slim line, three items */}
      <ul
        aria-label={t("trust.label")}
        className="enter hero-trust grid gap-3 rounded-lg border border-dark-border bg-dark-surface-elevated px-5 py-3.5 backdrop-blur-[12px] md:grid-cols-3 md:gap-0 md:px-6"
        style={{ "--delay": "420ms" } as CSSProperties}
      >
        {trust.map(({ Icon, key }, i) => (
          <li
            key={key}
            className={`flex items-center gap-3 md:px-5 md:first:pl-0 md:last:pr-0 ${i > 0 ? "md:border-l md:border-dark-border" : ""}`}
          >
            <Icon aria-hidden="true" className="size-6 shrink-0 stroke-[1.5] text-gold" />
            <span className="type-body-sm text-on-dark">
              <span className="font-medium text-ctx-heading">
                {t(`trust.${key}.title`)}
              </span>{" "}
              <span className="text-on-dark-muted">{t(`trust.${key}.detail`)}</span>
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
