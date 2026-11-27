import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PanditSignInView } from "@/components/auth/pandit-sign-in-view";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pandit/sign-in">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.panditSignIn" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/pandit/sign-in">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return (
    // useSearchParams (the `next` param) needs a Suspense boundary for static rendering.
    <Suspense
      fallback={
        <Section variant="dark" gradient size="hero" aria-busy="true">
          <Skeleton tone="dark" className="mx-auto h-96 w-full max-w-md" />
        </Section>
      }
    >
      <PanditSignInView />
    </Suspense>
  );
}
