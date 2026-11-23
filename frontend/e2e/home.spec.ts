import { expect, test } from "@playwright/test";

/**
 * Homepage behaviour. The page marks itself with data-sample-content="on|off" (set from
 * NEXT_PUBLIC_SHOW_SAMPLE_CONTENT at build time), so these tests assert the right thing for
 * whichever mode the server was built in: with sample content OFF (production) nothing
 * invented may appear in the HTML; with it ON every sample block carries a visible tag.
 */
test.describe("home", () => {
  test("renders the section structure and one h1", async ({ page }) => {
    await page.goto("/en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    for (const id of ["services", "how-it-works", "temples", "app"]) {
      await expect(page.locator(`main section#${id}`)).toHaveCount(1);
    }
    // hero + the Hindi headline accent
    await expect(page.locator('main [lang="hi"]').first()).toContainText("पूजा, आपके द्वार");
  });

  test("hero shows meaningful content without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/en");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your home is a temple",
    );
    await expect(page.getByRole("link", { name: "Book a puja" })).toBeVisible();
    await expect(page.locator('form[method="get"] select[name="type"]')).toBeVisible();
    await context.close();
  });

  test("Hindi home leads with the Hindi headline", async ({ page }) => {
    await page.goto("/hi");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("पूजा, आपके द्वार।");
  });

  test("quick booking validates, then goes to /pujas with query params", async ({
    page,
  }) => {
    await page.goto("/en");
    const form = page.locator("form[aria-labelledby='quick-booking-title']");
    await form.getByRole("button", { name: "Find my puja" }).click();
    await expect(form.getByRole("alert")).toHaveCount(3);
    await expect(page).toHaveURL(/\/en$/);

    // a past date is rejected
    await form.getByLabel("Date").fill("2020-01-01");
    await form.getByLabel("Puja").selectOption("griha");
    await form.getByLabel("City").fill("Delhi");
    await form.getByRole("button", { name: "Find my puja" }).click();
    await expect(form.getByRole("alert")).toContainText("today or a later date");

    const next = new Date();
    next.setDate(next.getDate() + 10);
    const iso = next.toISOString().slice(0, 10);
    await form.getByLabel("Date").fill(iso);
    await form.getByRole("button", { name: "Find my puja" }).click();
    await expect(page).toHaveURL(/\/en\/pujas\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get("type")).toBe("griha");
    expect(url.searchParams.get("city")).toBe("Delhi");
    expect(url.searchParams.get("date")).toBe(iso);
  });

  test("sample content is gated by SHOW_SAMPLE_CONTENT", async ({ request, page }) => {
    for (const locale of ["en", "hi"]) {
      const html = await (await request.get(`/${locale}`)).text();
      const mode = html.match(/data-sample-content="(on|off)"/)?.[1];
      expect(mode, "page must expose its sample mode").toBeTruthy();
      const tagCount = (html.match(/data-sample="tag"/g) ?? []).length;
      if (mode === "off") {
        // production: no tags, no sample blocks, none of the invented figures or names
        expect(tagCount).toBe(0);
        expect(html).not.toMatch(
          /data-sample="(hero|hero-counter|featured|stats|testimonials|partners)"/,
        );
        for (const needle of [
          "12,847",
          "Priya S.",
          "प्रिया एस.",
          "Ganga Ghat",
          "Satyanarayan Puja",
          "₹2,499",
        ]) {
          expect(html, needle).not.toContain(needle);
        }
        // the tag string exists in the i18n payload, but must not be visible anywhere
        await page.goto(`/${locale}`);
        const visible = await page.locator("body").innerText();
        expect(visible).not.toContain("Sample content");
        expect(visible).not.toContain("नमूना सामग्री");
        // and no unconditional delivery-time promise
        expect(html).not.toMatch(/2[- ]hour/i);
      } else {
        expect(tagCount).toBeGreaterThanOrEqual(5);
        for (const block of [
          "hero",
          "hero-counter",
          "featured",
          "stats",
          "testimonials",
          "partners",
        ]) {
          expect(html, block).toContain(`data-sample="${block}"`);
        }
      }
    }
  });

  test("no horizontal overflow and no console errors on mobile", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 390, height: 844 });
    for (const locale of ["en", "hi"]) {
      await page.goto(`/${locale}`);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, locale).toBeLessThanOrEqual(0);
    }
    expect(errors.filter((e) => !/CSP|Content Security Policy|favicon/i.test(e))).toEqual(
      [],
    );
  });
});
