import { describe, expect, it, vi } from "vitest";
import { ApiError, createSender, createTranslator, exchangeSession, canUseApp, query, resolveLocale, lightTheme, colors } from "./index";
import type { Me } from "./index";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

const meFixture = (over: Partial<Me> = {}): Me => ({
  id: "u1", firebaseUid: "f1", displayName: null, email: null, phone: null, photoUrl: null,
  locale: "hi", roles: ["customer"], permissions: [], phoneVerified: true, mustChangePassword: false,
  phoneVerifiedAt: null, createdAt: "2026-01-01T00:00:00.000Z", ...over,
});

describe("sender (envelope, headers, errors)", () => {
  it("prefixes /api/v1, sends bearer, request id, idempotency key and returns the unwrapped body", async () => {
    const fetchMock = vi.fn(async () => json({ id: "b1" }, 201));
    const send = createSender({
      baseUrl: "https://api.example.com/", fetch: fetchMock as never, newId: () => "req-1",
      getToken: async () => "tok", getLocale: () => "hi", appName: "customer",
    });
    const out = await send<{ id: string }>("POST", "/bookings", { a: 1 }, { idempotencyKey: "idem-1" });
    expect(out).toEqual({ id: "b1" });
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    const [url, init] = calls[0]!;
    const h = init.headers as Record<string, string>;
    expect(url).toBe("https://api.example.com/api/v1/bookings");
    expect(h.Authorization).toBe("Bearer tok");
    expect(h["X-Request-Id"]).toBe("req-1");
    expect(h["Idempotency-Key"]).toBe("idem-1");
    expect(h["Accept-Language"]).toBe("hi");
    expect(h["X-Client-App"]).toBe("customer");
    expect(init.body).toBe('{"a":1}');
  });

  it("parses the error envelope into ApiError", async () => {
    const send = createSender({
      baseUrl: "http://x", fetch: (async () => json({ error: { code: "SLOT_UNAVAILABLE", message: "gone", requestId: "r9", details: { a: 1 } } }, 409)) as never,
    });
    await expect(send("GET", "/x")).rejects.toMatchObject({ name: "ApiError", status: 409, code: "SLOT_UNAVAILABLE", requestId: "r9", details: { a: 1 } });
  });

  it("derives a code from status when the body is not an envelope", async () => {
    const send = createSender({ baseUrl: "http://x", fetch: (async () => new Response("oops", { status: 429 })) as never });
    await expect(send("GET", "/x")).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429 });
  });

  it("maps a thrown fetch to NETWORK_ERROR with status 0", async () => {
    const send = createSender({ baseUrl: "http://x", fetch: (async () => { throw new Error("offline"); }) as never });
    const err = await send("GET", "/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 0, code: "NETWORK_ERROR", message: "offline" });
  });

  it("returns undefined on 204", async () => {
    const send = createSender({ baseUrl: "http://x", fetch: (async () => new Response(null, { status: 204 })) as never });
    expect(await send("DELETE", "/me/push-tokens", { token: "t" })).toBeUndefined();
  });

  it("retries once with a force-refreshed token after 401", async () => {
    const seen: boolean[] = [];
    const getToken = vi.fn(async (force: boolean) => { seen.push(force); return force ? "fresh" : "stale"; });
    const fetchMock = vi.fn(async (_u: string, init: RequestInit) =>
      (init.headers as Record<string, string>).Authorization === "Bearer fresh"
        ? json({ ok: true })
        : json({ error: { code: "UNAUTHENTICATED", message: "expired" } }, 401));
    const send = createSender({ baseUrl: "http://x", fetch: fetchMock as never, getToken });
    expect(await send("GET", "/me")).toEqual({ ok: true });
    expect(seen).toEqual([false, true]);
  });

  it("does not loop forever on a second 401", async () => {
    const fetchMock = vi.fn(async () => json({ error: { code: "UNAUTHENTICATED", message: "no" } }, 401));
    const send = createSender({ baseUrl: "http://x", fetch: fetchMock as never, getToken: async () => "t" });
    await expect(send("GET", "/me")).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("query skips empty values", () => {
    expect(query({ a: 1, b: "", c: undefined, d: "x y" })).toBe("?a=1&d=x+y");
    expect(query({})).toBe("");
  });
});

describe("auth exchange", () => {
  it("POSTs /auth/session with the bearer token and returns Me", async () => {
    const fetchMock = vi.fn(async () => json(meFixture()));
    const send = createSender({ baseUrl: "http://x", fetch: fetchMock as never, getToken: async () => "id-token" });
    const me = await exchangeSession(send);
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls[0]![0]).toBe("http://x/api/v1/auth/session");
    expect(calls[0]![1].method).toBe("POST");
    expect((calls[0]![1].headers as Record<string, string>).Authorization).toBe("Bearer id-token");
    expect(me.id).toBe("u1");
  });

  it("gates the pandit app on the pandit role", () => {
    expect(canUseApp(meFixture(), "customer")).toBe(true);
    expect(canUseApp(meFixture(), "pandit")).toBe(false);
    expect(canUseApp(meFixture({ roles: ["customer", "pandit"] }), "pandit")).toBe(true);
    expect(canUseApp(null, "customer")).toBe(false);
  });

  it("gates the temple app on the temple_admin role", () => {
    expect(canUseApp(meFixture(), "temple")).toBe(false);
    expect(canUseApp(meFixture({ roles: ["customer", "pandit"] }), "temple")).toBe(false);
    expect(canUseApp(meFixture({ roles: ["temple_admin"] }), "temple")).toBe(true);
  });
});

describe("i18n", () => {
  const cats = {
    en: { a: { hello: "Hello {name}", items: "{n, plural, one {# item} other {# items}}", onlyEn: "English only" } },
    hi: { a: { hello: "नमस्ते {name}", items: "{n, plural, one {# वस्तु} other {# वस्तुएँ}}" } },
  };
  it("interpolates, handles plurals and falls back to English then the key", () => {
    const t = createTranslator("hi", cats);
    expect(t("a.hello", { name: "राम" })).toBe("नमस्ते राम");
    expect(t("a.items", { n: 2 })).toBe("2 वस्तुएँ");
    expect(t("a.onlyEn")).toBe("English only");
    expect(t("a.missing")).toBe("a.missing");
  });
  it("resolves launch locale", () => {
    expect(resolveLocale({ saved: "en", device: "hi-IN", fallback: "hi" })).toBe("en");
    expect(resolveLocale({ saved: null, device: "hi-IN", fallback: "en" })).toBe("hi");
    expect(resolveLocale({ saved: null, device: "fr-FR", fallback: "hi" })).toBe("hi");
  });
  it("loads the synced real catalogues with equal top-level keys", async () => {
    const { catalogues } = await import("./i18n/catalogues");
    expect(Object.keys(catalogues.hi).sort()).toEqual(Object.keys(catalogues.en).sort());
    const t = createTranslator("hi", catalogues);
    expect(t("meta.siteName")).toBe("Tredeva Puja");
  });
});

describe("tokens", () => {
  it("never uses pure white or black", () => {
    for (const v of Object.values(colors)) expect(v.toLowerCase()).not.toMatch(/^#(fff|ffffff|000|000000)$/);
    expect(lightTheme.background).toBe("#faf6ee");
  });
});
