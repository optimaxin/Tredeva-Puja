import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import hi from "../../../messages/hi.json";
import { LanguageSwitcher } from "./language-switcher";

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

function renderSwitcher(locale: "en" | "hi") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : hi}>
      <LanguageSwitcher />
    </NextIntlClientProvider>,
  );
}

describe("LanguageSwitcher", () => {
  it("renders an EN | HI pill whose halves link to the same page in each locale", () => {
    renderSwitcher("en");
    const hindi = screen.getByTestId("language-hi");
    const english = screen.getByTestId("language-en");
    expect(hindi).toHaveAttribute("href", "/hi/pujas");
    expect(english).toHaveAttribute("href", "/en/pujas");
    expect(english).toHaveAttribute("aria-current", "true");
    expect(hindi).not.toHaveAttribute("aria-current");
    expect(hindi).toHaveAccessibleName("HI हिन्दी");
    expect(english).toHaveAccessibleName("EN English");
  });

  it("flags Hindi as current on the Hindi page and uses translated labels", () => {
    renderSwitcher("hi");
    expect(screen.getByTestId("language-hi")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("language-switch")).toHaveAccessibleName("भाषा बदलें");
  });
});
