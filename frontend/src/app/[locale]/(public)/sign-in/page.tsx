import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SignInView } from "@/components/auth/sign-in-view";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/sign-in">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.signIn" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/sign-in">) {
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
      <SignInView />
    </Suspense>
  );
}
