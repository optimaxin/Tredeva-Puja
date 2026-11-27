import { expect, test, type Page } from "@playwright/test";

/**
 * Identity UX (Phase 2). No real Firebase project or login is involved: these cover what a
 * signed-out visitor sees. They run against any build:
 *  - Firebase env missing  -> sign-in shows the "not available in this environment" state.
 *  - Firebase env present  -> sign-in shows the phone/Google form (the disabled-state tests skip).
 * Gated pages redirect to /sign-in either way.
 */

async function authDisabled(page: Page): Promise<boolean> {
  await page.goto("/en/sign-in");
  const unavailable = page.getByTestId("sign-in-unavailable");
  const form = page.getByLabel(/mobile number/i);
  await expect(unavailable.or(form)).toBeVisible();
  return unavailable.isVisible();
}

test.describe("gated routes redirect signed-out visitors to sign-in", () => {
  const cases: [string, RegExp][] = [
    ["/en/account", /\/en\/sign-in\?next=%2Faccount$/],
    ["/en/account/addresses", /\/en\/sign-in\?next=%2Faccount%2Faddresses$/],
    ["/hi/account/family", /\/hi\/sign-in\?next=%2Faccount%2Ffamily$/],
    ["/en/account/bookings", /\/en\/sign-in\?next=%2Faccount%2Fbookings$/],
    ["/en/admin", /\/en\/sign-in\?next=%2Fadmin$/],
    ["/en/pandit", /\/en\/pandit\/sign-in\?next=%2Fpandit$/],
    ["/en/pandit/apply", /\/en\/pandit\/sign-in\?next=%2Fpandit%2Fapply$/],
    ["/hi/pandit/training", /\/hi\/pandit\/sign-in\?next=%2Fpandit%2Ftraining$/],
    ["/en/pandit/availability", /\/en\/pandit\/sign-in\?next=%2Fpandit%2Favailability$/],
    ["/en/admin/pandits", /\/en\/sign-in\?next=%2Fadmin%2Fpandits$/],
    ["/en/admin/staff", /\/en\/sign-in\?next=%2Fadmin%2Fstaff$/],
    ["/en/admin/training", /\/en\/sign-in\?next=%2Fadmin%2Ftraining$/],
    ["/hi/admin/policies", /\/hi\/sign-in\?next=%2Fadmin%2Fpolicies$/],
    ["/en/admin/users", /\/en\/sign-in\?next=%2Fadmin%2Fusers$/],
    [
      "/en/admin/pandits/00000000-0000-4000-8000-000000000000",
      /\/en\/sign-in\?next=%2Fadmin%2Fpandits%2F00000000-0000-4000-8000-000000000000$/,
    ],
  ];
  for (const [path, target] of cases) {
    test(`${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(target);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });
  }

  test("the protected page content is never shown while redirecting", async ({
    page,
  }) => {
    await page.goto("/en/account/addresses");
    await expect(page).toHaveURL(/sign-in/);
    await expect(page.getByRole("button", { name: "Add address" })).toHaveCount(0);
    await expect(page.getByLabel("Display name")).toHaveCount(0);
  });
});

test.describe("sign-in page", () => {
  test("is noindex and has a single h1", async ({ page }) => {
    await page.goto("/en/sign-in");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  });

  test("shows the not-available state when Firebase is not configured", async ({
    page,
  }) => {
    test.skip(!(await authDisabled(page)), "Firebase is configured for this server");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "isn’t available in this environment",
    );
    await expect(page.getByLabel(/mobile number/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /google/i })).toHaveCount(0);
    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/\/en$/);
  });

  test("is localised in Hindi", async ({ page }) => {
    await page.goto("/hi/sign-in");
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("shows phone and Google sign-in when Firebase is configured", async ({ page }) => {
    test.skip(await authDisabled(page), "Firebase is not configured for this server");
    await expect(page.getByLabel(/mobile number/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Send code" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    // An invalid number is caught on the page, before any network call.
    await page.getByLabel(/mobile number/i).fill("12345");
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByRole("alert")).toContainText("doesn’t look right");
  });

  test("an off-site next parameter is ignored: the visitor stays on this site", async ({
    page,
  }) => {
    await page.goto("/en/sign-in?next=https%3A%2F%2Fevil.test%2F");
    await expect(page).toHaveURL(/localhost|127\.0\.0\.1/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});

test.describe("header", () => {
  test("signed-out visitors get a sign-in link that returns them to the page", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop header; the mobile bar is covered in smoke.spec.ts");
    await page.goto("/en/about");
    const link = page.getByRole("banner").getByRole("link", { name: "Sign in" });
    await expect(link).toHaveAttribute("href", "/en/sign-in?next=%2Fabout");
  });
});

test.describe("pandit portal PWA files", () => {
  for (const locale of ["en", "hi"]) {
    test(`manifest for ${locale} is scoped to /${locale}/pandit/`, async ({
      request,
    }) => {
      const res = await request.get(`/pandit-${locale}.webmanifest`);
      expect(res.status()).toBe(200);
      const manifest = await res.json();
      expect(manifest.scope).toBe(`/${locale}/pandit/`);
      expect(manifest.start_url.startsWith(manifest.scope.slice(0, -1))).toBe(true);
      expect(manifest.display).toBe("standalone");
      // Installable on Android: 192 + 512 PNG, and a maskable one.
      const icons = manifest.icons as { src: string; sizes: string; purpose: string }[];
      expect(icons.some((i) => i.sizes === "192x192" && i.src.endsWith(".png"))).toBe(
        true,
      );
      expect(icons.some((i) => i.sizes === "512x512" && i.purpose === "any")).toBe(true);
      expect(icons.some((i) => i.purpose === "maskable")).toBe(true);
      for (const icon of icons) {
        expect((await request.get(icon.src)).status()).toBe(200);
      }
    });
  }

  test("the service worker caches build assets only, never the API", async ({
    request,
  }) => {
    const res = await request.get("/sw-pandit.js");
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("no-cache");
    const source = await res.text();
    expect(source).toContain('startsWith("/_next/static/")');
    expect(source).not.toMatch(/\/api\//);
  });
});
