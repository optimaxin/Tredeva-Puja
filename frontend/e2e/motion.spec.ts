import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Motion layer (starfield, chakra, hero entrance, site-wide ambient motion).
 * Contexts are created per test with explicit viewports and motion preferences, so the same
 * tests run once (the mobile-chrome project is skipped to avoid duplicate work).
 */
test.beforeEach(({ browserName }, testInfo) => {
  void browserName;
  test.skip(
    testInfo.project.name !== "chromium",
    "viewports are set explicitly per test",
  );
});

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function open(
  browser: Browser,
  viewport: { width: number; height: number },
  opts: { reduced?: boolean; locale?: string } = {},
) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: opts.reduced ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`/${opts.locale ?? "en"}`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.waitForLoadState("load");
  return { context, page, errors };
}

/** Rotation in degrees of the first RENDERED element matching `selector` (the chakra exists twice: below and above 1024px). */
const angle = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = Array.from(document.querySelectorAll(sel)).find(
      (e) => e.getClientRects().length > 0,
    );
    if (!el) throw new Error(`no rendered ${sel}`);
    const t = getComputedStyle(el).transform;
    if (!t || t === "none") return 0;
    const m = new DOMMatrixReadOnly(t);
    return (Math.atan2(m.b, m.a) * 180) / Math.PI;
  }, selector);

const transformOf = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = Array.from(document.querySelectorAll(sel)).find(
      (e) => e.getClientRects().length > 0,
    );
    if (!el) throw new Error(`no rendered ${sel}`);
    return getComputedStyle(el).transform;
  }, selector);

test.describe("hero motion (default motion)", () => {
  test("the chakra image turns slowly, its soft copy the other way", async ({
    browser,
  }) => {
    const { context, page } = await open(browser, DESKTOP);
    const front = await transformOf(page, ".chakra-front");
    const back = await transformOf(page, ".chakra-back");
    const a0 = {
      front: await angle(page, ".chakra-front"),
      back: await angle(page, ".chakra-back"),
    };
    await page.waitForTimeout(1500);
    expect(await transformOf(page, ".chakra-front")).not.toBe(front);
    expect(await transformOf(page, ".chakra-back")).not.toBe(back);
    const df = (await angle(page, ".chakra-front")) - a0.front;
    const db = (await angle(page, ".chakra-back")) - a0.back;
    expect(df).toBeGreaterThan(0); // clockwise
    expect(db).toBeLessThan(0); // counter-clockwise
    expect(Math.abs(db)).toBeGreaterThan(Math.abs(df)); // 75s vs 110s
    // 110s per turn is about 3.3 degrees a second: slow, but really moving
    expect(df).toBeGreaterThan(3);
    expect(df).toBeLessThan(7);
    await context.close();
  });

  test("chakra image is decorative, fixed-size and not oversized", async ({
    browser,
  }) => {
    const { context, page } = await open(browser, DESKTOP);
    const info = await page.evaluate(() => {
      const img = Array.from(
        document.querySelectorAll<HTMLImageElement>(".chakra-front"),
      ).find((e) => e.getClientRects().length > 0)!;
      const box = img.closest(".chakra")!.getBoundingClientRect();
      return {
        alt: img.getAttribute("alt"),
        hidden: img.getAttribute("aria-hidden"),
        w: img.getAttribute("width"),
        h: img.getAttribute("height"),
        src: decodeURIComponent(img.currentSrc || img.src),
        box: box.width,
        loaded: img.complete && img.naturalWidth > 0,
      };
    });
    expect(info.alt).toBe("");
    expect(info.hidden).toBe("true");
    expect([info.w, info.h]).toEqual(["440", "440"]);
    expect(info.src).toContain("chakra-square");
    expect(info.loaded).toBe(true);
    expect(info.box).toBeGreaterThanOrEqual(300);
    expect(info.box).toBeLessThanOrEqual(520);
    await context.close();
  });

  test("the chakra is a complete circle that never overlaps text, the booking bar or the trust row", async ({
    browser,
  }) => {
    const viewports = [
      { width: 1440, height: 900 },
      { width: 1366, height: 768 },
      { width: 1280, height: 720 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 360, height: 740 },
    ];
    for (const vp of viewports) {
      for (const locale of ["en", "hi"]) {
        const { context, page } = await open(browser, vp, { locale });
        await page.waitForTimeout(600);
        const r = await page.evaluate(() => {
          const rect = (el: Element | null | undefined) => {
            if (!el) throw new Error("missing element");
            const b = el.getBoundingClientRect();
            return { l: b.left, t: b.top, r: b.right, b: b.bottom };
          };
          const hero = document.querySelector("section[aria-labelledby='hero-title']")!;
          const wheel = rect(
            Array.from(hero.querySelectorAll(".chakra")).find(
              (e) => e.getClientRects().length > 0,
            ),
          );
          const others = {
            headline: rect(hero.querySelector("#hero-title")),
            cta: rect(hero.querySelector("a[href$='/pujas']")),
            bar: rect(hero.querySelector(".hero-bar")),
            trust: rect(hero.querySelector(".hero-trust")),
          };
          const hit = (a: typeof wheel, b: typeof wheel) =>
            a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
          return {
            wheel,
            navBottom: rect(document.querySelector("header")).b,
            vw: window.innerWidth,
            overlaps: Object.entries(others)
              .filter(([, o]) => hit(wheel, o))
              .map(([k]) => k),
          };
        });
        const tag = `${vp.width}x${vp.height} ${locale}`;
        expect(r.wheel.l, `${tag}: left`).toBeGreaterThanOrEqual(0);
        expect(r.wheel.r, `${tag}: right`).toBeLessThanOrEqual(r.vw);
        expect(r.wheel.t, `${tag}: below the header`).toBeGreaterThanOrEqual(
          r.navBottom - 1,
        );
        expect(r.overlaps, `${tag}: overlaps`).toEqual([]);
        const size = r.wheel.r - r.wheel.l;
        expect(size, `${tag}: size`).toBeLessThanOrEqual(600);
        expect(size, `${tag}: size`).toBeGreaterThanOrEqual(150);
        await context.close();
      }
    }
  });

  test("stars drift (layer transform) and twinkle (group opacity)", async ({
    browser,
  }) => {
    const { context, page } = await open(browser, DESKTOP);
    const near = "section[aria-labelledby='hero-title'] .star-layer[data-depth='near']";
    const t0 = await transformOf(page, near);
    const opacities = async () =>
      page.evaluate(() =>
        Array.from(
          document.querySelectorAll("section[aria-labelledby='hero-title'] .star-group"),
        ).map((g) => getComputedStyle(g).opacity),
      );
    const o0 = await opacities();
    await page.waitForTimeout(1500);
    expect(await transformOf(page, near)).not.toBe(t0);
    expect(await opacities()).not.toEqual(o0);
    // the hero sky stays within the DOM budget
    const count = await page
      .locator("section[aria-labelledby='hero-title'] .star")
      .count();
    expect(count).toBeGreaterThan(40);
    expect(count).toBeLessThanOrEqual(90);
    await context.close();
  });

  test("the hero's CSS animations are all present (CSS only)", async ({ browser }) => {
    const { context, page } = await open(browser, DESKTOP);
    const names = await page.evaluate(() =>
      Array.from(
        new Set(
          document
            .getAnimations()
            .map((a) => (a as CSSAnimation).animationName)
            .filter(Boolean),
        ),
      ),
    );
    for (const n of ["chakra-turn", "flicker", "petal-sway", "marquee"]) {
      // marquee is below the fold but still a document animation
      expect(names, `animation ${n}`).toContain(n);
    }
    await context.close();
  });

  test("only transform and opacity are ever animated (plus stroke-dashoffset)", async ({
    browser,
  }) => {
    const { context, page } = await open(browser, DESKTOP);
    // scroll through the page so reveal-on-scroll animations are created too
    for (let y = 0; y < 9000; y += 700) {
      await page.evaluate((v) => window.scrollTo(0, v), y);
      await page.waitForTimeout(120);
    }
    const report = await page.evaluate(() => {
      const allowed = new Set([
        "offset",
        "easing",
        "composite",
        "computedOffset",
        "transform",
        "opacity",
        "strokeDashoffset",
      ]);
      const bad = new Set<string>();
      for (const a of document.getAnimations()) {
        const frames = (a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? [];
        for (const f of frames)
          for (const k of Object.keys(f)) if (!allowed.has(k)) bad.add(k);
      }
      return { bad: [...bad], total: document.getAnimations().length };
    });
    expect(report.bad).toEqual([]);
    console.log(`document.getAnimations() after scrolling the page: ${report.total}`);
    await context.close();
  });

  test("animation budget at the top of the page", async ({ browser }) => {
    for (const [name, vp] of [
      ["desktop", DESKTOP],
      ["phone", PHONE],
    ] as const) {
      const { context, page } = await open(browser, vp);
      await page.waitForTimeout(2500); // entrance animations finished
      const stats = await page.evaluate(() => {
        const all = document.getAnimations();
        const running = all.filter((a) => a.playState === "running");
        const infinite = running.filter(
          (a) => a.effect?.getComputedTiming().iterations === Infinity,
        );
        return { all: all.length, running: running.length, infinite: infinite.length };
      });
      console.log(`${name}: getAnimations`, JSON.stringify(stats));
      expect(stats.running).toBeLessThanOrEqual(130);
      expect(stats.infinite).toBeLessThanOrEqual(100);
      await context.close();
    }
  });

  test("ambient art pauses once the hero is off-screen", async ({ browser }) => {
    const { context, page } = await open(browser, DESKTOP);
    const hero = page.locator("section[aria-labelledby='hero-title']");
    await expect(hero).not.toHaveAttribute("data-offscreen", /.*/);
    await page.evaluate(() => window.scrollTo(0, 4200));
    await expect(hero).toHaveAttribute("data-offscreen", "");
    const states = await page.evaluate(() =>
      (
        Array.from(document.querySelectorAll(".chakra-front")).find(
          (e) => e.getClientRects().length > 0,
        ) as Element
      )
        .getAnimations()
        .map((a) => a.playState),
    );
    expect(states).toEqual(["paused"]);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(hero).not.toHaveAttribute("data-offscreen", /.*/);
    await context.close();
  });
});

test.describe("reduced motion", () => {
  test("nothing runs; stars and chakra are drawn but static", async ({ browser }) => {
    const { context, page } = await open(browser, DESKTOP, { reduced: true });
    await expect(page.locator(".chakra-front").last()).toBeVisible();
    expect(
      await page.locator("section[aria-labelledby='hero-title'] .star").count(),
    ).toBeGreaterThan(40);
    const running = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running")
        .map((a) => (a as CSSAnimation).animationName),
    );
    expect(running).toEqual([]);
    const sample = async () => ({
      inner: await transformOf(page, ".chakra-front"),
      near: await transformOf(page, ".star-layer[data-depth='near']"),
      op: await page.evaluate(
        () => getComputedStyle(document.querySelector(".star-group")!).opacity,
      ),
    });
    const a = await sample();
    await page.waitForTimeout(1500);
    expect(await sample()).toEqual(a);
    // content is simply there: no hidden words, marquee shows one static line
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(".marquee-half[data-dup]")).toBeHidden();
    await context.close();
  });
});

test.describe("hero fit and robustness", () => {
  for (const [name, vp, locale] of [
    ["1440x900 en", DESKTOP, "en"],
    ["1440x900 hi", DESKTOP, "hi"],
    ["1280x720 en", { width: 1280, height: 720 }, "en"],
    ["1280x720 hi", { width: 1280, height: 720 }, "hi"],
    ["390x844 en", PHONE, "en"],
    ["390x844 hi", PHONE, "hi"],
  ] as const) {
    test(`${name}: headline and CTA above the fold, no overflow, no errors`, async ({
      browser,
    }) => {
      const { context, page, errors } = await open(browser, vp, { locale });
      await page.waitForTimeout(1800); // word reveal finished
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toBeVisible();
      const cta = page
        .locator("section[aria-labelledby='hero-title'] a[href$='/pujas']")
        .first();
      await expect(cta).toBeVisible();
      const hb = await h1.boundingBox();
      const cb = await cta.boundingBox();
      expect(hb!.y + hb!.height).toBeLessThanOrEqual(vp.height);
      expect(cb!.y + cb!.height).toBeLessThanOrEqual(vp.height);
      if (vp.width >= 1024) {
        // the whole composition fits one screen: headline, CTA, booking bar and trust row
        for (const sel of [".hero-bar", ".hero-trust"]) {
          const bb = await page.locator(sel).boundingBox();
          expect(
            bb!.y + bb!.height,
            `${name}: ${sel} above the fold`,
          ).toBeLessThanOrEqual(vp.height);
        }
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      expect(errors).toEqual([]);
      await context.close();
    });
  }

  test("no layout shift from the motion layer", async ({ browser }) => {
    const context = await browser.newContext({ viewport: DESKTOP });
    const page = await context.newPage();
    await page.addInitScript(() => {
      (window as unknown as { __cls: number }).__cls = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as {
          value: number;
          hadRecentInput: boolean;
        }[])
          if (!e.hadRecentInput)
            (window as unknown as { __cls: number }).__cls += e.value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto("/en");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.waitForTimeout(2500);
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls).toBeLessThan(0.02);
    await context.close();
  });

  test("hero content is readable without JavaScript (words are in the HTML)", async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/en");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your home is a temple. We bring the ceremony.",
    );
    // the starfield and chakra are plain markup: present without JS
    expect(await page.locator(".chakra-front").count()).toBe(1);
    expect(await page.locator(".star").count()).toBeGreaterThan(100);
    await context.close();
  });
});
