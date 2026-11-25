import { describe, expect, it, vi } from "vitest";
import { createAdminCatalogApi, type PujaFields } from "./admin-catalog";
import { IdentityApiError } from "./identity";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function setup(
  respond: (request: Request) => Response | Promise<Response> = () => json({}),
) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (request: Request) => {
    calls.push(request);
    return respond(request);
  });
  const api = createAdminCatalogApi({
    baseUrl: "https://api.example.test",
    fetch: fetchMock as unknown as typeof fetch,
    getToken: async () => "tok-1",
    requestId: () => "req-1",
  });
  return { api, calls };
}

const fields: PujaFields = {
  slug: "satyanarayan-katha",
  nameEn: "Satyanarayan Katha",
  nameHi: "सत्यनारायण कथा",
  categoryId: null,
  deityId: null,
  shortDescriptionEn: null,
  shortDescriptionHi: null,
  descriptionEn: null,
  descriptionHi: null,
  benefitsEn: [],
  benefitsHi: [],
  faqs: [],
};

describe("admin catalog API: pujas", () => {
  it("lists with filters and a cursor, authenticated and uncached", async () => {
    const { api, calls } = setup(() => json({ items: [], nextCursor: "c2" }));
    await expect(
      api.pujas.list({ status: "draft", q: " ganesh ", cursor: "c1", limit: 25 }),
    ).resolves.toEqual({ items: [], nextCursor: "c2" });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe("/api/v1/admin/catalog/pujas");
    expect(url.searchParams.get("status")).toBe("draft");
    expect(url.searchParams.get("q")).toBe("ganesh");
    expect(url.searchParams.get("cursor")).toBe("c1");
    expect(url.searchParams.get("limit")).toBe("25");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok-1");
    expect(calls[0]!.cache).toBe("no-store");
  });

  it("omits empty filters", async () => {
    const { api, calls } = setup(() => json({ items: [], nextCursor: null }));
    await api.pujas.list({ q: "  " });
    expect(new URL(calls[0]!.url).search).toBe("");
  });

  it("creates and patches with JSON bodies", async () => {
    const { api, calls } = setup(() => json({ id: "p1" }, 201));
    await api.pujas.create(fields);
    await api.pujas.update("p/1", { nameEn: "New" });
    expect(calls[0]!.method).toBe("POST");
    expect(await calls[0]!.json()).toEqual(fields);
    expect(calls[1]!.method).toBe("PATCH");
    expect(new URL(calls[1]!.url).pathname).toBe("/api/v1/admin/catalog/pujas/p%2F1");
    expect(await calls[1]!.json()).toEqual({ nameEn: "New" });
  });

  it("status actions are POSTs without a body", async () => {
    const { api, calls } = setup(() => json({ id: "p1" }));
    await api.pujas.publish("p1");
    await api.pujas.unpublish("p1");
    await api.pujas.archive("p1");
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /api/v1/admin/catalog/pujas/p1/publish",
      "POST /api/v1/admin/catalog/pujas/p1/unpublish",
      "POST /api/v1/admin/catalog/pujas/p1/archive",
    ]);
  });

  it("PUTs the whole modes and aliases lists and unwraps the answer", async () => {
    const { api, calls } = setup((r) =>
      new URL(r.url).pathname.endsWith("/modes")
        ? json({ modes: [{ mode: "online", durationMinutes: 60, basePricePaise: null }] })
        : json({ aliases: ["satya narayan"] }),
    );
    const modes = [
      { mode: "online" as const, durationMinutes: 60, basePricePaise: null },
    ];
    await expect(api.pujas.setModes("p1", modes)).resolves.toEqual(modes);
    await expect(api.pujas.setAliases("p1", ["satya narayan"])).resolves.toEqual([
      "satya narayan",
    ]);
    expect(calls[0]!.method).toBe("PUT");
    expect(await calls[0]!.json()).toEqual({ modes });
    expect(await calls[1]!.json()).toEqual({ aliases: ["satya narayan"] });
  });

  it("uploads an image as a raw body with its content type", async () => {
    const { api, calls } = setup(() =>
      json({ imageKey: "k.png", imageUrl: "https://i/k.png" }),
    );
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    await expect(api.pujas.uploadImage("p1", file)).resolves.toEqual({
      imageKey: "k.png",
      imageUrl: "https://i/k.png",
    });
    expect(calls[0]!.method).toBe("PUT");
    expect(calls[0]!.headers.get("Content-Type")).toBe("image/png");
    expect(new URL(calls[0]!.url).pathname).toBe("/api/v1/admin/catalog/pujas/p1/image");
  });

  it("keeps PUBLISH_REQUIREMENTS_UNMET and its missing list", async () => {
    const { api } = setup(() =>
      json(
        {
          error: {
            code: "PUBLISH_REQUIREMENTS_UNMET",
            message: "x",
            requestId: "r",
            details: { missing: ["pricedMode"] },
          },
        },
        409,
      ),
    );
    const err = await api.pujas.publish("p1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IdentityApiError);
    expect((err as IdentityApiError).details).toEqual({ missing: ["pricedMode"] });
  });
});

describe("admin catalog API: categories, deities, festivals", () => {
  it("lists and soft-deletes categories and deities on their own paths", async () => {
    const { api, calls } = setup((r) =>
      r.method === "DELETE" ? new Response(null, { status: 204 }) : json({ items: [] }),
    );
    await expect(api.categories.list()).resolves.toEqual([]);
    await expect(api.deities.list()).resolves.toEqual([]);
    await api.deities.remove("d1");
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "GET /api/v1/admin/catalog/categories",
      "GET /api/v1/admin/catalog/deities",
      "DELETE /api/v1/admin/catalog/deities/d1",
    ]);
  });

  it("IN_USE keeps its code", async () => {
    const { api } = setup(() =>
      json({ error: { code: "IN_USE", message: "x", requestId: "r" } }, 409),
    );
    await expect(api.categories.remove("c1")).rejects.toMatchObject({ code: "IN_USE" });
  });

  it("creates and updates festivals", async () => {
    const { api, calls } = setup(() => json({ id: "f1" }, 201));
    const input = {
      slug: "diwali",
      nameEn: "Diwali",
      nameHi: "दीवाली",
      descriptionEn: null,
      descriptionHi: null,
      startsOn: "2026-11-08",
      endsOn: "2026-11-12",
      published: false,
      pujaIds: ["p1", "p2"],
    };
    await api.festivals.create(input);
    await api.festivals.update("f1", { published: true });
    expect(await calls[0]!.json()).toEqual(input);
    expect(calls[1]!.method).toBe("PATCH");
    expect(await calls[1]!.json()).toEqual({ published: true });
  });
});
