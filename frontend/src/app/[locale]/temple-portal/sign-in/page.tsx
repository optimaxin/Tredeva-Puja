import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { TempleSignInView } from "@/components/auth/temple-sign-in-view";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/temple-portal/sign-in">): Promise<Metadata> {
  return templeMetadata(params, "signIn");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/temple-portal/sign-in">) {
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
      <TempleSignInView />
    </Suspense>
  );
}
