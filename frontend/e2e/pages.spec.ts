import { expect, test, type Page } from "@playwright/test";

/** Marketing / catalogue pages: honest "launching soon" states, no invented data. */

const noOverflow = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

test.describe("all modes", () => {
  for (const locale of ["en", "hi"]) {
    for (const path of ["pujas", "chadava", "temples", "about"]) {
      test(`/${locale}/${path} renders with one h1 and no horizontal overflow`, async ({
        page,
      }) => {
        const res = await page.goto(`/${locale}/${path}`);
        expect(res?.status()).toBe(200);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        expect(await noOverflow(page)).toBeLessThanOrEqual(0);
      });
    }
  }

  test("an unknown puja slug is a localised 404", async ({ page }) => {
    const res = await page.goto("/en/pujas/definitely-not-a-puja");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("couldn’t find");
    const hi = await page.goto("/hi/pujas/definitely-not-a-puja");
    expect(hi?.status()).toBe(404);
  });

  test("chadava page explains the pass-through principle and has an honest FAQ", async ({
    page,
  }) => {
    await page.goto("/en/chadava");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "reaches the temple",
    );
    await expect(page.getByText("Split at the payment gateway")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Chadava opens soon" }).first(),
    ).toBeDisabled();
    const faq = page.locator("details");
    expect(await faq.count()).toBeGreaterThanOrEqual(5);
    // Native accordion: opening another answer works and closes the first (exclusive group).
    await faq.nth(1).locator("summary").click();
    await expect(faq.nth(1)).toHaveAttribute("open", "");
    const ld = await page
      .locator('script[type="application/ld+json"]')
      .first()
      .innerText();
    expect(ld).toContain("BreadcrumbList");
    expect(ld).toContain("FAQPage");
    expect(ld).not.toMatch(/Product|Offer\b|AggregateRating/);
  });

  test("temples page is Temple Pujas, distinct from chadava, and cross-links to it", async ({
    page,
  }) => {
    await page.goto("/en/temples");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "A puja at the temple",
    );
    await expect(page).toHaveTitle(/Temple Pujas/);
    await page.getByRole("link", { name: "Go to Chadava" }).first().click();
    await expect(page).toHaveURL(/\/en\/chadava$/);
    await page.getByRole("link", { name: "See Temple Pujas" }).first().click();
    await expect(page).toHaveURL(/\/en\/temples$/);
    // The pass-through explainer moved to /chadava.
    await expect(page.getByText("Split at the payment gateway")).toHaveCount(0);
  });

  test("Hindi pages carry the right labels", async ({ page }) => {
    await page.goto("/hi/chadava");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("चढ़ावा");
    await page.goto("/hi/temples");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("मंदिर में पूजा");
  });

  test("about page makes no invented claims (no digits, prices or years)", async ({
    page,
  }) => {
    await page.goto("/en/about");
    const main = await page.locator("main").innerText();
    expect(main).not.toMatch(/₹|\d{3,}|★|rating/i);
    expect(main).toContain("OptiMaxin Solutions");
  });
});

test.describe("launching-soon pages", () => {
  test("/pujas is an honest launching-soon page with no prices, ratings or sample tags", async ({
    page,
  }) => {
    await page.goto("/en/pujas");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "The collection is being prepared",
    );
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/₹|★|\d\.\d|Sample content|Satyanarayan Puja/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });

  test("/pujas/satyanarayan returns 404 and leaks no price or rating", async ({
    page,
  }) => {
    const res = await page.goto("/en/pujas/satyanarayan");
    expect(res?.status()).toBe(404);
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/₹|\b4\.9\b|\(342\)|Sample content/);
    const book = await page.goto("/en/pujas/satyanarayan/book");
    expect(book?.status()).toBe(404);
  });

  test("/temples lists no temples and no sample data", async ({ page }) => {
    await page.goto("/en/temples");
    await expect(page.getByText("No temples are listed yet.")).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/₹|Neelkanth|Sample content/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });

  for (const locale of ["en", "hi"]) {
    test(`/${locale}/chadava lists no temples, prices or sample tags, and is indexable`, async ({
      page,
    }) => {
      await page.goto(`/${locale}/chadava`);
      await expect(
        page.getByText(
          locale === "en" ? "No temples are listed yet." : "अभी कोई मंदिर सूचीबद्ध नहीं है।",
        ),
      ).toBeVisible();
      const text = await page.locator("main").innerText();
      expect(text).not.toMatch(
        /₹|Neelkanth|Ganeshwar|Annapurna Mandir|Sample content|नमूना सामग्री|\d+(\.\d+)?\s?%/,
      );
      await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
    });
  }

  test("sitemap lists /about and /chadava with hreflang, never /temples or /pujas", async ({
    request,
  }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    for (const l of ["en", "hi"]) {
      expect(xml).toContain(`/${l}/about</loc>`);
      expect(xml).toContain(`/${l}/chadava</loc>`);
    }
    expect(xml).toContain('hreflang="hi"');
    expect(xml).not.toMatch(/\/(temples|pujas)</);
  });

  test("/about is indexable in production", async ({ page }) => {
    await page.goto("/en/about");
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });
});
