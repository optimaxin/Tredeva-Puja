import type { Metadata, Viewport } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  Cormorant_Garamond,
  DM_Sans,
  JetBrains_Mono,
  Noto_Sans_Devanagari,
  Tiro_Devanagari_Sanskrit,
} from "next/font/google";
import { notFound } from "next/navigation";
import { BottomNav } from "@/components/layout/bottom-nav";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { RealtimeProvider } from "@/components/realtime/realtime-provider";
import { getLocaleConfig } from "@/i18n/locale-config";
import { regionalFontClass } from "@/i18n/fonts";
import { routing } from "@/i18n/routing";
import { AuthProvider } from "@/lib/firebase";
import { SessionProvider } from "@/lib/session";
import { getAppUrl, SITE_NAME } from "@/lib/site";
import "../globals.css";

/*
 * Fonts (design.md §3). Exposed as CSS variables, composed into the --font-* tokens in
 * src/styles/tokens.css. Latin faces are preloaded. The Devanagari faces are not preloaded
 * (English visitors never need them); the browser fetches them via unicode-range as soon
 * as Devanagari text is on the page.
 */
const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-cormorant",
  display: "swap",
});
const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});
// Tiro Devanagari Sanskrit only ships weight 400: never request or fake a bold.
const tiro = Tiro_Devanagari_Sanskrit({
  subsets: ["devanagari"],
  weight: "400",
  variable: "--font-tiro",
  display: "swap",
  preload: false,
});
const notoDeva = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  variable: "--font-noto-deva",
  display: "swap",
  preload: false,
});
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
  preload: false,
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0d0a2e", // --color-indigo-deep
};

export async function generateMetadata({
  params,
}: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta" });
  return {
    metadataBase: getAppUrl(),
    applicationName: SITE_NAME,
    title: { default: t("home.title"), template: `%s | ${SITE_NAME}` },
    description: t("home.description"),
    openGraph: {
      siteName: SITE_NAME,
      type: "website",
      locale: getLocaleConfig(locale).ogLocale,
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "common" });

  const fontVars = [
    cormorant.variable,
    dmSans.variable,
    tiro.variable,
    notoDeva.variable,
    jetbrains.variable,
    // Only the active locale's regional script font (empty for en/hi/mr).
    regionalFontClass(getLocaleConfig(locale).script),
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <html lang={locale} className={fontVars}>
      <body className="flex min-h-dvh flex-col bg-background text-foreground">
        <NextIntlClientProvider>
          <AuthProvider>
            <SessionProvider>
              <RealtimeProvider>
                <a
                  href="#main-content"
                  className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[1200] focus:flex focus:min-h-11 focus:items-center focus:rounded-pill focus:bg-gold focus:px-6 focus:font-ui focus:font-semibold focus:text-indigo-deep"
                >
                  {t("skipToContent")}
                </a>
                <SiteHeader />
                <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
                  {children}
                </main>
                <SiteFooter />
                <BottomNav />
              </RealtimeProvider>
            </SessionProvider>
          </AuthProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
