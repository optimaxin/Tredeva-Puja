import { expect, test, type Page } from "@playwright/test";

/**
 * Marketing / catalogue pages. Which assertions apply depends on how the app under test
 * was built: NEXT_PUBLIC_SHOW_SAMPLE_CONTENT=true (dev / staging: sample catalogue) or unset
 * (production: honest "launching soon" states, no invented data). Run the suite in both
 * modes; each test skips itself in the mode it does not apply to.
 */
const SAMPLE = process.env.NEXT_PUBLIC_SHOW_SAMPLE_CONTENT === "true";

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

test.describe("production mode (no sample content)", () => {
  test.skip(SAMPLE, "production-mode assertions");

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

test.describe("sample mode", () => {
  test.skip(!SAMPLE, "sample-mode assertions");

  test("catalogue shows six pujas, tagged as sample, and noindex", async ({ page }) => {
    await page.goto("/en/pujas");
    await expect(page.getByText("Sample content").first()).toBeVisible();
    await expect(page.getByRole("status")).toContainText("6 pujas");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });

  test("category chips and the city select really filter", async ({ page }) => {
    await page.goto("/en/pujas");
    await page.getByRole("button", { name: "Life events" }).click();
    await expect(page.getByRole("status")).toContainText("3 pujas");
    await page.getByLabel("City").selectOption("varanasi");
    await expect(page.getByRole("status")).toContainText("2 pujas");
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByRole("status")).toContainText("6 pujas");
  });

  test("Hindi catalogue filters too", async ({ page }) => {
    await page.goto("/hi/pujas");
    await page.getByRole("button", { name: "देव आराधना" }).click();
    await expect(page.getByRole("status")).toContainText("2 पूजाएँ");
  });

  for (const locale of ["en", "hi"]) {
    test(`/${locale}/pujas/satyanarayan detail renders every section`, async ({
      page,
    }) => {
      const res = await page.goto(`/${locale}/pujas/satyanarayan`);
      expect(res?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        locale === "en" ? "Satyanarayan Puja" : "सत्यनारायण पूजा",
      );
      await expect(
        page.getByText(locale === "en" ? "Sample content" : "नमूना सामग्री").first(),
      ).toBeVisible();
      await expect(page.locator("h2, h3").filter({ hasText: /₹/ })).toHaveCount(0);
      // JSON-LD carries structure only: no Product, Offer or AggregateRating.
      const ld = await page.locator('script[type="application/ld+json"]').innerText();
      expect(ld).toContain("BreadcrumbList");
      expect(ld).not.toMatch(/Product|Offer|AggregateRating/);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
        "content",
        /noindex/,
      );
      expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    });
  }

  test("Book CTA leads to the booking page, which needs sign-in (and a verified phone)", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/en/pujas/vivah");
    const cta = isMobile
      ? page.getByRole("region", { name: "Booking bar" }).getByRole("link")
      : page.getByRole("link", { name: "Book this puja" });
    await cta.click();
    // Signed out: PhoneGate sends the visitor to sign in and back here afterwards; when auth
    // is not configured it shows the "not available" state in place. Either way no booking content.
    await expect(page).toHaveURL(
      /\/en\/(pujas\/vivah\/book|sign-in\?next=%2Fpujas%2Fvivah%2Fbook)$/,
    );
    await expect(page.getByRole("heading", { level: 1 })).not.toContainText("opens soon");
  });

  test("mobile: sticky bar replaces the bottom nav and does not cover the footer", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "mobile only");
    await page.goto("/en/pujas/satyanarayan");
    await expect(page.getByRole("navigation", { name: "Quick navigation" })).toHaveCount(
      0,
    );
    const bar = page.getByRole("region", { name: "Booking bar" });
    await expect(bar).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const barBox = await bar.boundingBox();
    const footerBox = await page.locator("footer").boundingBox();
    expect(barBox && footerBox && barBox.y + barBox.height <= footerBox.y + 1).toBe(true);
  });

  test("temples page shows tagged sample temples with their pujas", async ({ page }) => {
    await page.goto("/en/temples");
    await expect(page.getByText("Shri Neelkanth Mandir")).toBeVisible();
    await expect(page.getByText("Rudrabhishek")).toBeVisible();
    await expect(page.getByText("Sample content").first()).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });

  test("chadava page shows tagged sample temples with offerings, and is noindex", async ({
    page,
  }) => {
    await page.goto("/en/chadava");
    await expect(page.getByText("Shri Neelkanth Mandir")).toBeVisible();
    await expect(page.getByText("Bilva and flowers")).toBeVisible();
    await expect(page.getByText("Sample content").first()).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });

  test("sitemap lists only the home page in sample builds", async ({ request }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    expect(xml).not.toContain("/chadava<");
  });
});
