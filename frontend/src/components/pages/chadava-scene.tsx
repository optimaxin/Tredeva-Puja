import { useTranslations } from "next-intl";
import { GrainTexture, Mandala, PujaThali } from "@/components/art";
import { TempleSilhouette } from "./illustrations";

/**
 * Hero art for /chadava: a thali of offerings in the foreground, a dotted path rising to a
 * temple, and a small tilted receipt slip pinned beside it. It draws the idea only (an
 * offering travelling to a temple); it shows no temple name, amount or listing.
 */
export function OfferingJourney() {
  const t = useTranslations("pages.chadava.hero");
  return (
    <figure className="m-0">
      <div className="relative isolate aspect-[6/5] w-full overflow-hidden rounded-lg border border-gold/25 bg-indigo/70">
        <Mandala
          aria-hidden="true"
          className="absolute top-[42%] left-[30%] -z-10 size-[110%] -translate-x-1/2 -translate-y-1/2 text-gold opacity-[0.08]"
        />
        <GrainTexture opacity={0.05} />

        {/* the temple, far away and high */}
        <TempleSilhouette
          aria-hidden="true"
          className="absolute top-[6%] right-[-4%] h-auto w-[62%] text-gold"
        />
        <span className="absolute top-[7%] left-[44%] rounded-pill border border-gold/40 bg-indigo-deep/80 px-3 py-1 type-label text-ctx-heading">
          {t("sceneTemple")}
        </span>

        {/* the dotted path from the thali up to the temple door */}
        <svg
          aria-hidden="true"
          viewBox="0 0 100 83"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 size-full text-gold"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
        >
          <path
            d="M34 56C34 30 54 40 64 30C70 24 70 21 70 21"
            strokeWidth={2}
            strokeDasharray="1 7"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          aria-hidden="true"
          className="absolute top-[24%] left-[68%] size-2.5 rounded-full bg-gold shadow-[0_0_14px_3px_rgb(201_168_76/0.6)]"
        />

        {/* the thali */}
        <PujaThali className="absolute bottom-[11%] left-[3%] w-[58%] drop-shadow-[0_12px_22px_rgb(0_0_0/0.35)]" />
        <span className="absolute bottom-[3%] left-[6%] rounded-pill border border-gold/40 bg-indigo-deep/80 px-3 py-1 type-label text-ctx-heading">
          {t("sceneYou")}
        </span>

        {/* a receipt slip, slightly crooked, with a round stamp: a craft touch */}
        <div
          aria-hidden="true"
          className="surface-light absolute right-[6%] bottom-[8%] w-[30%] rotate-[5deg] rounded-sm bg-ivory p-3 shadow-[0_8px_24px_rgb(0_0_0/0.35)]"
        >
          <span className="block h-1.5 w-3/5 rounded-full bg-ink/70" />
          <span className="mt-2 block h-1 w-full rounded-full bg-ink/25" />
          <span className="mt-1.5 block h-1 w-4/5 rounded-full bg-ink/25" />
          <span className="mt-1.5 block h-1 w-2/3 rounded-full bg-ink/25" />
          <span className="mt-3 flex size-8 items-center justify-center rounded-full border-2 border-dashed border-gold-ink/70">
            <span className="size-3 rounded-full bg-gold-ink/50" />
          </span>
        </div>
      </div>
      <figcaption className="mt-3 type-body-sm text-ctx-muted">
        {t("sceneCaption")}
      </figcaption>
    </figure>
  );
}
