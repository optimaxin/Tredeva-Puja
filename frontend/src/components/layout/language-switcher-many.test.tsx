import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import { LanguageSwitcher } from "./language-switcher";

vi.mock("@/i18n/locales", () => ({
  resolveLocale: (l: string) => l,
  getLocaleOptions: (current: string) =>
    [
      ["en", "English"],
      ["hi", "हिन्दी"],
      ["te", "తెలుగు"],
      ["ta", "தமிழ்"],
    ].map(([locale, label]) => ({ locale, label, active: locale === current })),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/pujas",
  Link: ({
    href,
    locale,
    children,
    ...rest
  }: {
    href: string;
    locale: string;
    children: ReactNode;
  }) => (
    <a href={`/${locale}${href}`} {...rest}>
      {children}
    </a>
  ),
}));

describe("LanguageSwitcher with more than two live languages", () => {
  it("renders a no-JS dropdown of native names, each a real link, current one flagged", () => {
    render(
      <NextIntlClientProvider locale="te" messages={en}>
        <LanguageSwitcher />
      </NextIntlClientProvider>,
    );
    const group = screen.getByTestId("language-switch");
    expect(group.tagName).toBe("DETAILS");
    expect(screen.getByTestId("language-te")).toHaveAttribute("href", "/te/pujas");
    expect(screen.getByTestId("language-te")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("language-ta")).toHaveAttribute("lang", "ta");
    expect(screen.getByTestId("language-hi")).toHaveTextContent("हिन्दी");
    expect(screen.getByText("తెలుగు", { selector: "summary span" })).toHaveAttribute(
      "lang",
      "te",
    );
  });
});
