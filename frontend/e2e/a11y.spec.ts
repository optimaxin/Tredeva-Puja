import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * WCAG 2.x A/AA automated scan of the key public pages, in both languages and both themes.
 * Automated checks catch roughly a third of accessibility issues; this is a regression gate,
 * not a substitute for a manual keyboard and screen-reader pass.
 * The puja detail page is the real page in sample mode and the localised 404 otherwise.
 */
const PAGES = [
  ["home", ""],
  ["catalogue", "/pujas"],
  ["puja detail", "/pujas/satyanarayan"],
  ["sign in", "/sign-in"],
  ["kit verify", "/verify/AAAAAAAAAAAAAAAAAAAAAAAA"],
] as const;

// Every LIVE language (NEXT_PUBLIC_ENABLED_LOCALES, default en,hi) is scanned: enabling a language adds it to the gate.
// A11Y_LOCALES overrides this list (e.g. to scan only the regional ones against a build that enables them).
const LOCALES = (process.env.A11Y_LOCALES ?? process.env.NEXT_PUBLIC_ENABLED_LOCALES ?? "en,hi")
  .split(",")
  .map((l) => l.trim())
  .filter(Boolean);

for (const locale of LOCALES) {
  for (const theme of ["light", "dark"] as const) {
    for (const [name, path] of PAGES) {
      test(`a11y: ${name} (${locale}, ${theme})`, async ({ page }) => {
        await page.goto(`/${locale}${path}`);
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        await page.waitForLoadState("load");
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        const summary = results.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
        }));
        expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
      });
    }
  }
}
