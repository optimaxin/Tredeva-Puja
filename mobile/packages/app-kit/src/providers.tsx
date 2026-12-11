import type { ReactNode } from "react";
import type { AppKind, Locale } from "@tredeva/shared";
import { AuthProvider } from "./auth";
import { readAppConfig } from "./config";
import { I18nProvider } from "./i18n";
import { ThemeProvider } from "./theme";

const config = readAppConfig();

/** Theme + i18n + auth/API for an app. Pandit: Hindi default; customer: English default unless the app passes `defaultLocale` (the customer app is Hindi-first). */
export function AppProviders({ app, children, defaultLocale: override }: { app: AppKind; children: ReactNode; defaultLocale?: Locale }) {
  const defaultLocale: Locale = override ?? (app === "pandit" ? "hi" : "en");
  return (
    <ThemeProvider>
      <I18nProvider defaultLocale={defaultLocale}>
        <AuthProvider app={app} config={config}>
          {children}
        </AuthProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}

export const appConfig = config;
