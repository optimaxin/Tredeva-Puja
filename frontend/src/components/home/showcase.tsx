import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { GrainTexture, Lotus, Mandala, PujaThali } from "@/components/art";
import { Card } from "@/components/ui/card";
import { Reveal, RevealStagger } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";

const ITEMS = ["pandit", "samagri", "language", "receipt"] as const;

/**
 * "What we bring" (design.md §8.1 #6, production version). Claim-free: it describes what
 * the product commits to, never invented numbers or reviews. Replaces the sample-gated
 * featured-pujas carousel. Asymmetric: a tall art card with offset frames, a tilted verse
 * card (the page's one tilted card in production) and a checklist.
 */
export function Showcase() {
  const t = useTranslations("home.showcase");

  return (
    <Section id="showcase" variant="ivory" noise aria-labelledby="showcase-title">
      <div className="grid gap-12 lg:grid-cols-12 lg:gap-x-16">
        {/* art column: offset frame + big art card, verse card overlapping */}
        <Reveal direction="left" className="relative lg:col-span-6">
          <div
            aria-hidden="true"
            className="frame-float absolute inset-0 translate-x-4 translate-y-4 rounded-xl border-[1.5px] border-gold-ink/40"
          />
          <div className="surface-dark relative isolate flex aspect-[4/5] flex-col justify-end overflow-hidden rounded-xl bg-indigo-deep sm:aspect-[5/5] lg:aspect-[4/5]">
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-grad-hero opacity-90"
            />
            <Mandala
              aria-hidden="true"
              className="pattern-spin absolute top-1/2 left-1/2 size-[135%] -translate-x-1/2 -translate-y-[58%] text-gold opacity-[0.1]"
            />
            <GrainTexture opacity={0.04} />
            {/* the thali floats in the free upper area; the verse card below only ever overlaps empty panel */}
            <div className="absolute inset-x-0 top-[8%] z-10 flex justify-center sm:top-[10%] lg:top-[11%]">
              <PujaThali className="float-bob w-[66%] drop-shadow-[0_18px_30px_rgb(0_0_0/0.35)] sm:w-[74%]" />
            </div>
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-indigo-deep/80 to-transparent"
            />
            <p className="absolute bottom-6 left-6 z-20 type-body-sm text-ctx-body">
              {t("artCaption")}
            </p>
          </div>

          <Card
            variant="cream"
            tilt="right"
            className="absolute -right-3 -bottom-10 z-20 w-[76%] max-w-xs shadow-lg sm:-right-8 lg:-right-10"
          >
            <Lotus aria-hidden="true" className="mb-3 h-auto w-10 text-gold-ink/70" />
            <p lang="hi" className="font-display text-xl leading-snug text-ctx-heading">
              {t("verse.text")}
            </p>
            <p className="mt-3 type-body-sm text-ctx-body">{t("verse.translation")}</p>
            <p className="mt-1 type-body-sm text-ctx-muted">{t("verse.caption")}</p>
          </Card>
        </Reveal>

        <div className="flex flex-col justify-center gap-10 pt-8 lg:col-span-6 lg:pt-0 lg:pl-4">
          <Reveal direction="right">
            <SectionHeading
              id="showcase-title"
              eyebrow={t("eyebrow")}
              title={t("title")}
              lead={t("lead")}
            />
          </Reveal>
          <RevealStagger as="ul" className="flex flex-col gap-6">
            {ITEMS.map((k) => (
              <li key={k} className="flex gap-4">
                <span
                  aria-hidden="true"
                  className="mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-pill bg-indigo text-gold"
                >
                  <CheckIcon className="size-4" strokeWidth={2.5} />
                </span>
                <div>
                  <h3 className="type-h3 text-ctx-heading">{t(`items.${k}.title`)}</h3>
                  <p className="mt-1 type-body-sm text-ctx-body">
                    {t(`items.${k}.body`)}
                  </p>
                </div>
              </li>
            ))}
          </RevealStagger>
        </div>
      </div>
      {/* room for the overlapping verse card */}
      <div aria-hidden="true" className="h-10" />
    </Section>
  );
}
