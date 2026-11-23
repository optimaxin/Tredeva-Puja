import { useTranslations } from "next-intl";
import { DiyaFlame, GrainTexture, Mandala } from "@/components/art";
import { TempleSilhouette } from "./illustrations";

/**
 * Hero art for /temples (Temple Pujas): a temple under a mandala, and a phone held in front
 * of it showing a lit diya with a "Live" tag: a puja held there, watched from here. It
 * draws the idea only; no temple name, time or listing.
 */
export function TemplePujaScene() {
  const t = useTranslations("pages.temples.hero");
  return (
    <figure className="m-0">
      <div className="relative isolate aspect-[6/5] w-full overflow-hidden rounded-t-[999px] rounded-b-lg border border-gold/25 bg-indigo/70">
        <Mandala
          aria-hidden="true"
          className="absolute top-[38%] left-1/2 -z-10 size-[130%] -translate-x-1/2 -translate-y-1/2 text-gold opacity-[0.09]"
        />
        <GrainTexture opacity={0.05} />
        <div
          aria-hidden="true"
          className="absolute inset-x-[8%] top-[8%] bottom-0 rounded-t-[999px] border border-gold/20"
        />
        <TempleSilhouette
          aria-hidden="true"
          className="absolute bottom-[4%] left-1/2 h-auto w-[92%] -translate-x-1/2 text-gold"
        />

        {/* the phone */}
        <div
          aria-hidden="true"
          className="absolute right-[7%] bottom-[8%] flex aspect-[9/16] w-[27%] rotate-[-4deg] flex-col items-center justify-center overflow-hidden rounded-[1.1rem] border-2 border-gold/60 bg-indigo-deep shadow-[0_14px_40px_rgb(0_0_0/0.45)]"
        >
          <span className="absolute top-1.5 h-1 w-1/4 rounded-full bg-gold/40" />
          <DiyaFlame className="w-[46%] drop-shadow-[0_0_18px_rgb(201_168_76/0.6)]" />
        </div>
        <span className="absolute right-[5%] bottom-[44%] flex items-center gap-1.5 rounded-pill bg-saffron px-2.5 py-1 type-label font-semibold text-indigo-deep">
          <span className="size-2 rounded-full bg-indigo-deep" />
          {t("sceneLive")}
        </span>

        {/* a name slip: the puja is held in your name */}
        <span className="surface-light absolute bottom-[10%] left-[8%] -rotate-[4deg] rounded-sm bg-ivory px-3 py-1.5 type-label text-ink shadow-[0_6px_18px_rgb(0_0_0/0.35)]">
          {t("sceneName")}
        </span>
      </div>
      <figcaption className="mt-3 type-body-sm text-ctx-muted">
        {t("sceneCaption")}
      </figcaption>
    </figure>
  );
}
