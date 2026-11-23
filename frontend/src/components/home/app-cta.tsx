import { useTranslations } from "next-intl";
import { FlickerDiya, Mandala } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";

/** CSS-drawn phone: indigo screen with the brand mandala and diya. No fake store UI. */
function PhoneMock({ label }: { label: string }) {
  return (
    <div
      role="img"
      aria-label={label}
      className="relative mx-auto h-[26rem] w-[13.5rem] -rotate-6 rounded-[2.4rem] border-[0.55rem] border-indigo-deep bg-grad-hero shadow-[0_24px_60px_rgb(13_10_46/0.35)]"
    >
      <div className="absolute top-2 left-1/2 h-4 w-16 -translate-x-1/2 rounded-pill bg-indigo-deep" />
      <Mandala className="pattern-spin absolute top-1/2 left-1/2 size-[170%] -translate-x-1/2 -translate-y-1/2 text-gold opacity-25" />
      <FlickerDiya className="absolute top-[34%] left-1/2 w-[34%] -translate-x-1/2" />
      <div className="absolute inset-x-5 bottom-8 flex flex-col gap-2">
        <span className="h-2.5 w-3/4 rounded-pill bg-on-dark/25" />
        <span className="h-2.5 w-1/2 rounded-pill bg-on-dark/15" />
        <span className="mt-2 h-9 rounded-pill bg-gold/90" />
      </div>
    </div>
  );
}

/**
 * App download CTA (design.md §8.1 #10): a warm gold-to-cream gradient with grain and a
 * lotus texture (never a bare gradient), the page's compact closing section. No store
 * badges and no download links until the apps exist: it says "coming soon" honestly.
 */
export function AppCta() {
  const t = useTranslations("home.app");

  return (
    <Section
      id="app"
      variant="cream"
      noise
      pattern="lotus"
      patternPosition="center"
      patternOpacity={0.06}
      size="none"
      className="py-12 lg:py-12"
      aria-labelledby="app-title"
      background={
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-cream via-cream to-gold-pale/80"
        />
      }
      innerClassName="grid items-center gap-8 md:grid-cols-12 md:gap-x-10"
    >
      <Reveal className="flex flex-col items-start gap-3 md:col-span-6 lg:col-span-5">
        <Badge variant="gold">{t("badge")}</Badge>
        <h2 id="app-title" className="type-h2 text-ctx-heading">
          {t("title")}
        </h2>
      </Reveal>
      <Reveal
        delay={120}
        className="flex flex-col items-start gap-5 md:col-span-6 lg:col-span-4"
      >
        <p className="type-body text-ctx-body">{t("body")}</p>
        <Button asChild variant="primary-light" size="md" arrow>
          <Link href="/pujas">{t("cta")}</Link>
        </Button>
      </Reveal>
      <div className="relative hidden h-36 lg:col-span-3 lg:block">
        <div className="float-bob absolute top-0 left-1/2 w-full -translate-x-1/2">
          <PhoneMock label={t("phoneLabel")} />
        </div>
      </div>
    </Section>
  );
}
