import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { VerifyView } from "@/components/samagri/verify-view";
import { Section } from "@/components/ui/section";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/verify/[code]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.verify" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

/** Public and always live: a kit's verdict can change (void), so nothing here is cached. */
export default async function Page({ params }: PageProps<"/[locale]/verify/[code]">) {
  const { locale, code } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "verify" });
  return (
    <Section
      variant="ivory"
      underNav
      size="compact"
      innerClassName="flex max-w-2xl flex-col gap-6"
    >
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-4 type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <VerifyView code={code} />
    </Section>
  );
}
