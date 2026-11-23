import { useTranslations } from "next-intl";
import { AmbientGate } from "@/components/art";
import { Section } from "@/components/ui/section";

/**
 * A slim band of sacred words that drifts slowly sideways (CSS only, 80s loop, one transform
 * animation). Claim-free text. Decorative, so aria-hidden; the second half is an identical
 * copy that makes the loop seamless and exists only when motion is allowed. Under reduced
 * motion the words simply sit, centred and wrapped. Paused while off-screen via <Section>.
 */
export function SacredMarquee() {
  const t = useTranslations("motion.marquee");
  // Explicit list (not a union-typed dynamic key) keeps the message-key types cheap.
  const words = [
    t("w1"),
    t("w2"),
    t("w3"),
    t("w4"),
    t("w5"),
    t("w6"),
    t("w7"),
    t("w8"),
    t("w9"),
  ];
  const half = (dup = false) => (
    <div className="marquee-half" {...(dup ? { "data-dup": "" } : {})}>
      {[0, 1].flatMap((rep) =>
        words.map((w, i) => (
          <span
            key={`${rep}-${i}`}
            className="flex items-center gap-10"
            {...(rep ? { "data-rep": "" } : {})}
          >
            <span className="font-display text-[1.4rem] leading-none text-gold/85">
              {w}
            </span>
            <span aria-hidden="true" className="marquee-sep" />
          </span>
        )),
      )}
    </div>
  );

  return (
    <Section
      variant="indigo"
      size="none"
      stars={false}
      patternMotion
      className="border-y border-gold/15 py-4"
      contained={false}
      aria-hidden="true"
    >
      <div className="marquee">
        <div className="marquee-track">
          {half()}
          {half(true)}
        </div>
      </div>
      <AmbientGate />
    </Section>
  );
}
