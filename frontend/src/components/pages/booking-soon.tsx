import { useTranslations } from "next-intl";
import { DiyaFlame, Particles } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Divider } from "@/components/ui/divider";
import { Section } from "@/components/ui/section";
import type { SamplePuja } from "@/content/sample/pages";
import { Link } from "@/i18n/navigation";
import { pick } from "./format";
import { SampleTag } from "./sample-tag";

/**
 * "Booking opens soon" for a sample puja. The booking flow is not built, and this page says
 * so plainly. Only reachable in sample mode.
 */
export function BookingSoonView({ puja, locale }: { puja: SamplePuja; locale: string }) {
  const t = useTranslations("pages.pujaDetail.book");
  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="center"
      glow="bottom-left"
      size="hero"
      background={<Particles count={15} seed={3} />}
      innerClassName="flex flex-col items-center text-center"
    >
      <div className="enter flex max-w-2xl flex-col items-center gap-6">
        <DiyaFlame className="w-14 drop-shadow-[0_0_24px_rgb(201_168_76/0.5)]" />
        <div className="flex items-center gap-3">
          <Badge variant="gold">{t("badge")}</Badge>
          <SampleTag />
        </div>
        <h1 className="type-h1 text-ctx-heading">
          {t("title", { puja: pick(puja.name, locale) })}
        </h1>
        <p className="type-lead text-ctx-body">{t("body")}</p>
        <Divider variant="lotus" className="my-2 w-64" />
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button asChild size="lg" fullWidthMobile>
            <Link href={`/pujas/${puja.slug}`}>{t("back")}</Link>
          </Button>
          <Button asChild size="lg" variant="secondary" fullWidthMobile>
            <Link href="/pujas">{t("all")}</Link>
          </Button>
        </div>
      </div>
    </Section>
  );
}
