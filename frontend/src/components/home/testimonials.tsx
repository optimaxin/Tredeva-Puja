import { Card } from "@/components/ui/card";
import { Reveal, RevealStagger } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import type { HomeSample } from "@/content/sample/home";
import { cn } from "@/lib/utils";
import { SampleTag } from "./sample-tag";

/** Initials in a frame. Each frame has a different shape and an offset outline (craft touch). */
function Monogram({
  name,
  shape,
  onDark = false,
}: {
  name: string;
  shape: "round" | "arch" | "soft";
  onDark?: boolean;
}) {
  const initials = name
    .split(/\s+/)
    .map((w) => Array.from(w)[0])
    .join("")
    .slice(0, 2);
  return (
    <span className="relative inline-flex">
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-0 translate-x-1 translate-y-1 border border-gold/60",
          shape === "round" && "rounded-full",
          shape === "arch" && "rounded-t-full rounded-b-md",
          shape === "soft" && "rounded-xl",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-flex size-14 items-center justify-center font-display text-xl text-gold",
          onDark ? "bg-indigo-deep" : "bg-indigo",
          shape === "round" && "rounded-full",
          shape === "arch" && "rounded-t-full rounded-b-md",
          shape === "soft" && "rounded-xl",
        )}
      >
        {initials}
      </span>
    </span>
  );
}

/**
 * Testimonials (design.md §8.1 #8). SAMPLE ONLY: invented quotes, tagged as sample.
 * Layout: one big quote card (7 cols) and two smaller ones, the second slightly tilted.
 */
export function Testimonials({ sample }: { sample: HomeSample["testimonials"] }) {
  const [big, a, b] = sample.items;

  return (
    <Section
      id="testimonials"
      variant="ivory"
      noise
      aria-labelledby="testimonials-title"
      data-sample="testimonials"
    >
      <Reveal className="flex max-w-2xl flex-col items-start gap-4">
        <SampleTag />
        <SectionHeading
          id="testimonials-title"
          eyebrow={sample.eyebrow}
          title={sample.title}
          lead={sample.lead}
        />
      </Reveal>

      <RevealStagger className="mt-14 grid gap-8 lg:grid-cols-12 lg:items-start">
        <figure className="surface-dark relative overflow-hidden rounded-xl bg-indigo p-8 text-on-dark md:p-12 lg:col-span-7">
          <span
            aria-hidden="true"
            className="absolute -top-4 left-6 type-numeral text-[9rem] leading-none text-gold/25 select-none"
          >
            “
          </span>
          <blockquote className="relative pt-10 font-display text-[clamp(1.5rem,1.2rem+1vw,2rem)] leading-snug text-ctx-heading">
            <p>{big.quote}</p>
          </blockquote>
          <figcaption className="relative mt-8 flex items-center gap-4">
            <Monogram name={big.name} shape="arch" onDark />
            <span className="flex flex-col">
              <span className="font-ui font-semibold text-ctx-heading">{big.name}</span>
              <span className="type-body-sm text-ctx-muted">
                {big.city} · {big.puja}
              </span>
            </span>
          </figcaption>
        </figure>

        <div className="flex flex-col gap-8 lg:col-span-5 lg:pt-10">
          {[a, b].map((item, i) => (
            <Card
              key={item.name}
              as="figure"
              variant={i === 0 ? "plain" : "cream"}
              tilt={i === 1 ? "right" : undefined}
              className={i === 1 ? "lg:ml-8" : undefined}
            >
              <blockquote className="type-body text-ctx-heading">
                <p>“{item.quote}”</p>
              </blockquote>
              <figcaption className="mt-5 flex items-center gap-3">
                <Monogram name={item.name} shape={i === 0 ? "round" : "soft"} />
                <span className="flex flex-col">
                  <span className="font-ui font-semibold text-ctx-heading">
                    {item.name}
                  </span>
                  <span className="type-body-sm text-ctx-muted">
                    {item.city} · {item.puja}
                  </span>
                </span>
              </figcaption>
            </Card>
          ))}
        </div>
      </RevealStagger>
    </Section>
  );
}
