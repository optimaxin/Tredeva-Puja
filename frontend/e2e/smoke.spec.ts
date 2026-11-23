import { expect, test } from "@playwright/test";

test.describe("smoke", () => {
  test("health endpoint is ok", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  test("home loads in English", async ({ page }) => {
    await page.goto("/en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your home is a temple",
    );
    await expect(page.getByText("Tredeva").first()).toBeVisible();
  });

  test("home loads in Hindi", async ({ page }) => {
    await page.goto("/hi");
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("पूजा, आपके द्वार");
  });

  test("language pill switches between English and Hindi", async ({ page }) => {
    await page.goto("/en");
    await page.getByTestId("language-hi").first().click();
    await expect(page).toHaveURL(/\/hi$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("पूजा, आपके द्वार");

    await page.getByTestId("language-en").first().click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your home is a temple",
    );
  });

  test("every nav destination exists (no 404s)", async ({ page }) => {
    for (const path of [
      "/en/pujas",
      "/en/chadava",
      "/en/temples",
      "/en/about",
      "/hi/pujas",
      "/hi/chadava",
      "/hi/temples",
      "/en/account/bookings",
    ]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  });

  test("unknown path renders the in-layout 404", async ({ page }) => {
    const res = await page.goto("/en/definitely-not-here");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("couldn’t find");
  });

  test("portal placeholders are noindex", async ({ page }) => {
    for (const path of ["/en/admin", "/en/pandit", "/en/temple-portal", "/en/account"]) {
      await page.goto(path);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
        "content",
        /noindex/,
      );
    }
  });

  test("skip link is the first focusable element and targets main", async ({ page }) => {
    await page.goto("/en");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await expect(skip).toHaveAttribute("href", "#main-content");
  });

  test("design gallery renders (dev) and is noindex", async ({ page }) => {
    const res = await page.goto("/en/dev/design");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Design system gallery",
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });

  test("no horizontal overflow on home or gallery", async ({ page }) => {
    for (const path of ["/en", "/hi", "/en/dev/design"]) {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });

  test("desktop nav links and Book Now are visible, and the current route is marked", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop only");
    await page.goto("/en/chadava");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    for (const name of ["Home", "Pujas", "Chadava", "Temple Pujas", "About"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: "Book Now" }).first()).toBeVisible();
    await expect(nav.getByRole("link", { name: "Chadava" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.locator("[aria-current=page]")).toHaveCount(1);
    await page.goto("/en/temples");
    await expect(nav.getByRole("link", { name: "Temple Pujas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Chadava" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  for (const locale of ["en", "hi"]) {
    for (const width of [768, 820, 1024, 1280]) {
      test(`nav does not clip or wrap at ${width}px (${locale})`, async ({
        page,
        isMobile,
      }) => {
        test.skip(isMobile, "desktop only");
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/${locale}/chadava`);
        const nav = page.getByRole("navigation").first();
        await expect(nav.getByRole("link").first()).toBeVisible();
        const result = await page.evaluate(() => {
          const row = document.querySelector("header .container-page") as HTMLElement;
          const r = row.getBoundingClientRect();
          const items = [...row.querySelectorAll("a, button, [role=group]")]
            .filter((e) => (e as HTMLElement).offsetParent !== null)
            .map((e) => e.getBoundingClientRect());
          const links = [...document.querySelectorAll("header nav a")]
            .filter((e) => (e as HTMLElement).offsetParent !== null)
            .map((e) => e.getBoundingClientRect());
          return {
            outside: items.filter((b) => b.right > r.right + 0.5 || b.left < r.left - 0.5)
              .length,
            wrapped: links.filter((b) => b.height > 60).length,
            visible: links.length,
            hOverflow:
              document.documentElement.scrollWidth - document.documentElement.clientWidth,
            overlap: links.some((a, i) =>
              links.some(
                (b, j) => i !== j && a.left < b.right - 0.5 && a.right > b.left + 0.5,
              ),
            ),
          };
        });
        expect(result.outside).toBe(0);
        expect(result.wrapped).toBe(0);
        expect(result.visible).toBeGreaterThanOrEqual(4);
        expect(result.hOverflow).toBeLessThanOrEqual(0);
        expect(result.overlap).toBe(false);
      });
    }
  }

  test("every header and footer link resolves (no 404)", async ({
    page,
    request,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop only");
    for (const locale of ["en", "hi"]) {
      await page.goto(`/${locale}/about`);
      const hrefs = await page
        .locator("header nav a, footer a")
        .evaluateAll((as) =>
          [
            ...new Set(as.map((a) => (a as HTMLAnchorElement).getAttribute("href"))),
          ].filter((h): h is string => !!h && h.startsWith("/")),
        );
      expect(hrefs.length).toBeGreaterThanOrEqual(5);
      for (const href of hrefs) {
        const res = await request.get(href);
        expect(res.status(), href).toBe(200);
      }
    }
  });

  test("mobile: hamburger opens a full-screen menu with every destination, Esc closes it", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "mobile only");
    await page.goto("/en");
    await expect(page.getByRole("navigation", { name: "Quick navigation" })).toHaveCount(
      0,
    );

    await page.getByRole("button", { name: "Open menu" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    for (const name of ["Home", "Pujas", "Chadava", "Temple Pujas", "About"]) {
      await expect(dialog.getByRole("link", { name, exact: true })).toBeVisible();
    }
    // Signed out: the account links give way to a sign-in link (they appear once signed in).
    await expect(
      dialog.getByRole("link", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(dialog.getByRole("link", { name: "My account" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
  });

  test("mobile: the bottom bar shows on /pujas, /chadava and /temples, with five links that resolve", async ({
    page,
    request,
    isMobile,
  }) => {
    test.skip(!isMobile, "mobile only");
    for (const [path, name] of [
      ["/en/pujas", "Pujas"],
      ["/en/chadava", "Chadava"],
      ["/en/temples", "Temple Pujas"],
    ] as const) {
      await page.goto(path);
      const bar = page.getByRole("navigation", { name: "Quick navigation" });
      await expect(bar, path).toBeVisible();
      await expect(bar.getByRole("link")).toHaveCount(5);
      await expect(bar.getByRole("link", { name, exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(bar.locator("[aria-current=page]")).toHaveCount(1);
      // Signed out, the last slot is "Sign in" (account pages redirect to /sign-in: see auth.spec.ts).
      await expect(
        bar.getByRole("link", { name: "Sign in", exact: true }),
      ).toHaveAttribute("href", "/en/sign-in");
    }
    const hrefs = await page
      .getByRole("navigation", { name: "Quick navigation" })
      .getByRole("link")
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href")));
    for (const href of hrefs) {
      expect((await request.get(href!)).status(), String(href)).toBe(200);
    }
    // The cinematic home page keeps it hidden.
    await page.goto("/en");
    await expect(page.getByRole("navigation", { name: "Quick navigation" })).toHaveCount(
      0,
    );
  });
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("hero particles are removed", async ({ page }) => {
    await page.goto("/en");
    await expect(page.locator(".particles").first()).toBeHidden();
  });
});
