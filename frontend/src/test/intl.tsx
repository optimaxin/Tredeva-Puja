import { render, type RenderOptions } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import en from "../../messages/en.json";
import hi from "../../messages/hi.json";

/** Renders `ui` inside next-intl with the real message catalogue (en by default). */
export function renderWithIntl(
  ui: ReactElement,
  {
    locale = "en",
    ...options
  }: { locale?: "en" | "hi" } & Omit<RenderOptions, "wrapper"> = {},
) {
  return render(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : hi}>
        {children}
      </NextIntlClientProvider>
    ),
    ...options,
  });
}

export const messages = { en, hi };
