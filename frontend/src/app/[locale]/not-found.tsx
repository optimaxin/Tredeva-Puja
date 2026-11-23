import { useTranslations } from "next-intl";
import { Mandala } from "@/components/art";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";

export default function NotFound() {
  const t = useTranslations("notFound");
  const tc = useTranslations("comingSoon");
  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="center"
      size="hero"
      innerClassName="flex flex-col items-center text-center"
    >
      <div className="enter flex max-w-2xl flex-col items-center gap-6">
        <p
          className="relative type-numeral text-[clamp(5rem,12vw,9rem)] text-gold"
          aria-hidden="true"
        >
          4
          <Mandala className="mx-[-0.04em] inline-block size-[0.78em] align-[-0.04em]" />4
        </p>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="type-lead text-ctx-body">{t("body")}</p>
        <Button asChild size="lg">
          <Link href="/">{tc("backHome")}</Link>
        </Button>
      </div>
    </Section>
  );
}
