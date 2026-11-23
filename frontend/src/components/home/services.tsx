import { LibraryIcon, LandmarkIcon } from "lucide-react";
import Image from "next/image";
import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { GrainTexture, Mandala, PujaThali, TempleSilhouette } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Divider } from "@/components/ui/divider";
import { Reveal, RevealStagger } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";

/** Intrinsic size of public/art/kalash.png (trimmed), so the image reserves its space. */
const KALASH = { w: 520, h: 538 } as const;

/**
 * Service categories (design.md §8.1 #4): the five launch pillars as an uneven bento, not
 * five equal tiles. Puja at home is the big indigo art card (7 cols); live video (beta)
 * carries the copper kalash image and temple chadava the temple illustration; recorded library and
 * temple booking (later) are quieter, line-icon cards.
 */
export function Services() {
  const t = useTranslations("home.services");

  return (
    <Section
      id="services"
      variant="ivory"
      noise
      aria-labelledby="services-title"
      pattern="lotus"
      patternPosition="bottom-right"
      patternOpacity={0.04}
    >
      <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
        <Reveal direction="left" className="lg:col-span-7">
          <SectionHeading
            id="services-title"
            eyebrow={t("eyebrow")}
            title={t("title")}
            lead={t("lead")}
          />
        </Reveal>
      </div>

      <RevealStagger
        direction="scale"
        className="mt-12 grid gap-6 md:grid-cols-2 lg:mt-16 lg:grid-cols-12"
      >
        {/* 1. Puja at home: the big art card */}
        <div className="surface-dark relative isolate flex min-h-[26rem] flex-col justify-between gap-8 overflow-hidden rounded-lg bg-indigo p-card pb-52 text-on-dark md:col-span-2 md:p-10 md:pb-10 lg:col-span-7 lg:min-h-[30rem]">
          <Mandala
            aria-hidden="true"
            className="pattern-spin absolute -right-24 -bottom-24 -z-10 size-[28rem] text-gold opacity-[0.07]"
          />
          <GrainTexture opacity={0.04} />
          <PujaThali className="pointer-events-none absolute right-0 bottom-0 -z-0 w-[min(20rem,86%)] translate-y-3 drop-shadow-[0_14px_24px_rgb(0_0_0/0.35)] md:right-2 md:w-[min(26rem,52%)] lg:w-[54%]" />
          <div className="relative z-10 flex max-w-sm flex-col items-start gap-4">
            <h3 className="type-h2 text-ctx-heading">{t("offline.title")}</h3>
            <p className="type-body text-ctx-body">{t("offline.body")}</p>
          </div>
          <div className="relative z-10">
            <Button asChild variant="primary" size="md" arrow>
              <Link href="/pujas">{t("offline.cta")}</Link>
            </Button>
          </div>
        </div>

        {/* 2. Live video: kalash image, Beta */}
        <Card
          variant="cream"
          className="flex flex-col gap-5 overflow-hidden md:col-span-1 lg:col-span-5 lg:p-10"
        >
          <div className="flex items-start justify-between gap-4">
            {/* the copper kalash (owner-supplied image), floating gently over a warm glow */}
            <span aria-hidden="true" className="relative -mt-2 -ml-1 shrink-0">
              <span
                className="absolute inset-[-12%] rounded-full motion-safe:animate-[halo-breathe_9s_ease-in-out_infinite]"
                style={{
                  background:
                    "radial-gradient(circle, rgba(201,168,76,0.28) 0%, transparent 68%)",
                }}
              />
              <Image
                src="/art/kalash.png"
                alt=""
                aria-hidden="true"
                width={KALASH.w}
                height={KALASH.h}
                unoptimized
                draggable={false}
                className="float-bob relative h-36 w-auto drop-shadow-[0_10px_16px_rgb(26_23_36/0.22)] lg:h-44"
                style={{ "--dur": "8s" } as CSSProperties}
              />
            </span>
            <Badge variant="saffron">{t("live.badge")}</Badge>
          </div>
          <h3 className="type-h3 text-ctx-heading">{t("live.title")}</h3>
          <p className="type-body text-ctx-body">{t("live.body")}</p>
        </Card>

        {/* 3. Temple chadava: temple silhouette */}
        <Card className="relative flex flex-col justify-between gap-6 overflow-hidden md:col-span-1 lg:col-span-5 lg:p-10">
          <TempleSilhouette className="absolute right-4 bottom-0 h-auto w-36 text-indigo opacity-[0.12] lg:w-48" />
          <div className="relative flex flex-col gap-4">
            <h3 className="type-h3 text-ctx-heading">{t("chadawa.title")}</h3>
            <p className="type-body text-ctx-body">{t("chadawa.body")}</p>
          </div>
          <Button asChild variant="link" size="sm" arrow className="relative w-fit">
            <Link href="/chadava">{t("explore")}</Link>
          </Button>
        </Card>

        {/* 4. Recorded library: a quiet, line-icon card */}
        <Card className="flex flex-col gap-4 md:col-span-1 lg:col-span-4">
          <span className="inline-flex size-12 items-center justify-center rounded-pill border border-gold-ink/30 text-gold-ink">
            <LibraryIcon aria-hidden="true" className="size-6" />
          </span>
          <h3 className="type-h3 text-ctx-heading">{t("recorded.title")}</h3>
          <p className="type-body-sm text-ctx-body">{t("recorded.body")}</p>
        </Card>

        {/* 5. Temple puja booking: coming later (dashed, muted) */}
        <div className="surface-light relative flex flex-col gap-4 rounded-lg border-[1.5px] border-dashed border-ink/25 p-card md:col-span-1 lg:col-span-3">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex size-12 items-center justify-center rounded-pill border border-ink/20 text-ink-soft">
              <LandmarkIcon aria-hidden="true" className="size-6" />
            </span>
            <Badge variant="neutral">{t("temple.badge")}</Badge>
          </div>
          <h3 className="type-h3 text-ctx-heading">
            <Link
              href="/temples"
              className="after:absolute after:inset-0 after:content-['']"
            >
              {t("temple.title")}
            </Link>
          </h3>
          <p className="type-body-sm text-ctx-body">{t("temple.body")}</p>
        </div>
      </RevealStagger>

      <Divider variant="lotus" className="mx-auto mt-16 max-w-md lg:mt-20" />
    </Section>
  );
}
