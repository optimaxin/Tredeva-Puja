import { useLocale } from "next-intl";
import { Section } from "@/components/ui/section";
import { StatCounter } from "@/components/ui/stat-counter";
import type { HomeSample } from "@/content/sample/home";
import { SampleTag } from "./sample-tag";
import { ScriptNote } from "./script-note";

/**
 * Stats strip (design.md §8.1 #7): the page's compact (<300px) section. SAMPLE ONLY: every
 * figure is invented and the strip says so. A handwritten "and counting" sits beside the
 * first number (Caveat craft touch).
 */
export function Stats({ sample }: { sample: HomeSample["stats"] }) {
  const locale = useLocale();
  const tag = locale === "hi" ? "hi-IN" : "en-IN";

  return (
    <Section
      id="stats"
      variant="dark"
      size="compact"
      aria-label={sample.label}
      data-sample="stats"
      className="py-10 md:py-12"
    >
      <div className="grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-[1.25fr_1fr_1fr_1fr] lg:items-end">
        {sample.items.map((s, i) => (
          <div key={s.label} className="relative">
            <StatCounter
              value={s.value}
              suffix={s.suffix}
              decimals={s.decimals}
              label={s.label}
              locale={tag}
              className={i === 0 ? "gap-1" : "gap-1"}
            />
            {i === 0 ? (
              <ScriptNote className="absolute -top-6 left-[62%] hidden rotate-[-6deg] sm:inline-block lg:left-[58%]">
                {sample.annotation}
              </ScriptNote>
            ) : null}
          </div>
        ))}
      </div>
      <div className="mt-6">
        <SampleTag />
      </div>
    </Section>
  );
}
