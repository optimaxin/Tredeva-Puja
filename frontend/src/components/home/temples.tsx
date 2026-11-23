import { CheckIcon } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";
import type { HomeSample } from "@/content/sample/home";
import { SampleTag } from "./sample-tag";
import { ScriptNote } from "./script-note";

/** Intrinsic size of public/art/temple.webp (trimmed), so the image reserves its space. */
const TEMPLE = { w: 760, h: 723 } as const;

const POINTS = ["documents", "bank", "receipt"] as const;

/**
 * Temple partners (design.md §8.1 #9). Production: an honest "temples, onboarding soon"
 * explainer of how chadava passes through to the temple (a policy, not a statistic).
 * Sample mode adds a typographic wall of invented temple names (no logos), tagged as sample.
 */
export function Temples({ sample }: { sample: HomeSample["partners"] | null }) {
  const t = useTranslations("home.temples");

  return (
    <Section
      id="temples"
      variant="dark"
      className="py-16 lg:py-20"
      background={
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/3 -left-32 size-[480px] rounded-full bg-gold/[0.07] blur-[120px]"
        />
      }
      pattern="yantra"
      patternPosition="right"
      patternOpacity={0.05}
      aria-labelledby="temples-title"
    >
      <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-x-12">
        <div className="flex flex-col gap-8 lg:col-span-6">
          <Reveal className="flex flex-col items-start gap-5">
            <Badge variant="gold">{t("badge")}</Badge>
            <SectionHeading
              id="temples-title"
              eyebrow={t("eyebrow")}
              title={t("title")}
              lead={t("lead")}
            />
          </Reveal>
          <ul aria-label={t("pointsLabel")} className="flex flex-col gap-3">
            {POINTS.map((k) => (
              <li key={k} className="flex items-start gap-3 type-body-sm text-ctx-body">
                <CheckIcon
                  aria-hidden="true"
                  className="mt-0.5 size-5 shrink-0 text-ctx-accent"
                  strokeWidth={2.25}
                />
                {t(`points.${k}`)}
              </li>
            ))}
          </ul>
          <Button asChild variant="secondary" size="md" arrow className="w-fit">
            <Link href="/chadava">{t("cta")}</Link>
          </Button>
        </div>

        {/* art: the marble temple on a glowing panel, with the big-number card BELOW it.
            The card never overlaps the temple (it used to be pulled up over its base). */}
        <Reveal direction="scale" className="relative flex flex-col gap-5 lg:col-span-6">
          <div
            role="img"
            aria-label={t("artLabel")}
            className="relative ml-auto aspect-[5/4] w-full max-w-md overflow-hidden rounded-[2.5rem_2.5rem_1rem_1rem] border border-dark-border bg-gradient-to-b from-indigo-light/40 to-indigo/30"
          >
            {/* warm glow behind the temple, breathing slowly */}
            <div
              aria-hidden="true"
              className="absolute inset-x-[8%] top-[14%] bottom-0 rounded-full motion-safe:animate-[halo-breathe_9s_ease-in-out_infinite]"
              style={{
                background:
                  "radial-gradient(circle at 50% 60%, rgba(232,168,46,0.30) 0%, rgba(201,168,76,0.12) 45%, transparent 72%)",
              }}
            />
            <Image
              src="/art/temple.webp"
              alt=""
              aria-hidden="true"
              width={TEMPLE.w}
              height={TEMPLE.h}
              unoptimized
              draggable={false}
              className="absolute bottom-3 left-1/2 h-[92%] w-auto -translate-x-1/2 drop-shadow-[0_6px_28px_rgba(232,168,46,0.25)]"
            />
          </div>
          <div className="relative z-10 w-full max-w-md rounded-lg border border-gold/30 bg-dark-surface p-7 shadow-lg lg:ml-auto lg:-translate-x-6">
            <p className="type-numeral text-[clamp(3.5rem,2.4rem+3.6vw,5rem)] text-ctx-accent">
              {t("bigValue")}
            </p>
            <p className="mt-2 type-body-sm text-ctx-body">{t("bigLabel")}</p>
            <ScriptNote className="mt-4 -rotate-2">{t("annotation")}</ScriptNote>
          </div>
        </Reveal>
      </div>

      {sample ? (
        <div
          data-sample="partners"
          className="mt-16 border-t border-ctx-line pt-8 lg:mt-20"
        >
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <SampleTag />
            <p className="type-body-sm text-ctx-muted">{sample.label}</p>
          </div>
          <ul className="flex flex-wrap gap-x-8 gap-y-3">
            {sample.items.map((p) => (
              <li key={p.name} className="font-display text-xl text-ctx-heading">
                {p.name}
                <span className="ml-2 type-body-sm text-ctx-muted">{p.city}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Section>
  );
}
