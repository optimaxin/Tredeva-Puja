import { CalendarDaysIcon, FlameIcon, MapPinIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { OmMandala } from "@/components/art/om-mandala";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";

const STEPS = [
  { key: "book", Icon: CalendarDaysIcon },
  { key: "arrive", Icon: MapPinIcon },
  { key: "ritual", Icon: FlameIcon },
] as const;

/**
 * How it works (design.md §8.1 #5): the expansive section. The heading and an Om on a mandala
 * stay pinned (CSS `position: sticky`, no JS) while three tall step panels scroll past on
 * the right, joined by a hand-drawn gold rail. On small screens it simply stacks.
 */
export function HowItWorks() {
  const t = useTranslations("home.how");

  return (
    <Section
      id="how-it-works"
      variant="dark"
      size="expansive"
      pattern="mandala"
      patternPosition="left"
      patternOpacity={0.05}
      aria-labelledby="how-title"
      className="justify-start"
      innerClassName="grid gap-12 lg:grid-cols-12 lg:gap-x-16"
    >
      <div className="lg:sticky lg:top-[calc(var(--nav-h)+3rem)] lg:col-span-5 lg:self-start">
        <Reveal>
          <SectionHeading
            id="how-title"
            eyebrow={t("eyebrow")}
            title={t("title")}
            lead={t("lead")}
          />
        </Reveal>
        <OmMandala className="mt-12 hidden w-full max-w-sm lg:block" />
      </div>

      <ol aria-label={t("railLabel")} className="relative lg:col-span-7">
        {/* the rail */}
        <svg
          aria-hidden="true"
          viewBox="0 0 8 400"
          preserveAspectRatio="none"
          className="rail absolute top-8 left-[1.375rem] hidden h-[calc(100%-4rem)] w-2 text-gold/40 md:block"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          {/* faint full-length track: the route to all three steps is always visible */}
          <path
            pathLength={1}
            d="M4 0C8 40 0 70 4 110s4 60 0 100-6 60-2 100 4 60 2 90"
            stroke="var(--color-gold)"
            strokeOpacity={0.22}
          />
          {/* the gold line that scroll draws over the track */}
          <path
            className="draw-path"
            pathLength={1}
            d="M4 0C8 40 0 70 4 110s4 60 0 100-6 60-2 100 4 60 2 90"
            stroke="var(--color-gold)"
            strokeOpacity={0.85}
          />
        </svg>
        {STEPS.map(({ key, Icon }, i) => (
          <li
            key={key}
            className="relative flex min-h-[22rem] items-center py-6 md:pl-20 lg:min-h-[64svh]"
          >
            <span
              aria-hidden="true"
              className="absolute top-1/2 left-0 hidden size-12 -translate-y-1/2 items-center justify-center rounded-pill border border-gold/50 bg-indigo-deep text-gold md:inline-flex"
            >
              <Icon className="size-5" />
            </span>
            <Reveal
              direction={i === 1 ? "right" : "left"}
              className={
                i === 1
                  ? "relative w-full rounded-lg border border-dark-border bg-dark-surface-elevated p-8 backdrop-blur-[8px] md:p-10 lg:translate-x-6"
                  : "relative w-full rounded-lg border border-dark-border bg-dark-surface-elevated p-8 backdrop-blur-[8px] md:p-10"
              }
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-8 right-6 type-numeral text-[7rem] text-gold/[0.14] select-none lg:text-[9rem]"
              >
                0{i + 1}
              </span>
              <p className="type-eyebrow text-ctx-eyebrow">
                {t("stepWord", { n: i + 1 })} · {t(`steps.${key}.label`)}
              </p>
              <h3 className="relative mt-4 type-h2 text-ctx-heading">
                {t(`steps.${key}.title`)}
              </h3>
              <p className="relative mt-4 max-w-[34rem] type-body text-ctx-body">
                {t(`steps.${key}.body`)}
              </p>
            </Reveal>
          </li>
        ))}
      </ol>
    </Section>
  );
}
