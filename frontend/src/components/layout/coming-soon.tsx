import { useTranslations } from "next-intl";
import { Particles } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Divider } from "@/components/ui/divider";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";

export type ComingSoonArea =
  "account" | "bookings" | "pandit" | "admin" | "temple" | "pujas" | "temples" | "about";

/**
 * Elegant placeholder for pages that are not built yet: a dark, textured, full-height
 * section with a mandala watermark. The `area` selects the copy in messages `comingSoon.*`.
 */
export function ComingSoon({ area }: { area: ComingSoonArea }) {
  const t = useTranslations("comingSoon");

  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="center"
      glow="bottom-left"
      size="hero"
      background={<Particles count={15} seed={5} />}
      innerClassName="flex flex-col items-center text-center"
    >
      <div className="enter flex max-w-2xl flex-col items-center gap-6">
        <Badge variant="gold">{t("badge")}</Badge>
        <h1 className="type-h1 text-ctx-heading">{t(`${area}.title`)}</h1>
        <p className="type-lead text-ctx-body">{t(`${area}.body`)}</p>
        <Divider variant="lotus" className="my-2 w-64" />
        <Button asChild variant="secondary" size="lg">
          <Link href="/">{t("backHome")}</Link>
        </Button>
      </div>
    </Section>
  );
}
