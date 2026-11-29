import { describe, expect, it, vi } from "vitest";
import { createAdminTemplePortalApi, itemsOf } from "./admin-temple-portal";
import { IdentityApiError } from "./identity";
import { createTemplePortalApi } from "./temple-portal";

function setup(response: () => Response = () => Response.json({ items: [] })) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (request: Request) => {
    calls.push(request.clone());
    return response();
  });
  const opts = {
    baseUrl: "http://api.test",
    fetch: fetchMock as unknown as typeof fetch,
    getToken: async () => "tok",
    requestId: () => "rid",
  };
  return { calls, opts };
}

describe("temple portal API", () => {
  it("never sends a temple id: routes are /temple/* with only the caller's token", async () => {
    const { calls, opts } = setup();
    const api = createTemplePortalApi(opts);
    await api.me();
    await api.offerings.list();
    await api.pujas.list();
    for (const c of calls) {
      expect(c.url.startsWith("http://api.test/api/v1/temple/")).toBe(true);
      expect(c.headers.get("Authorization")).toBe("Bearer tok");
      expect(new URL(c.url).searchParams.has("templeId")).toBe(false);
    }
  });

  it("stats take the IST range, compare=true only when comparing", async () => {
    const { calls, opts } = setup();
    const api = createTemplePortalApi(opts);
    const range = { from: "2026-11-01", to: "2026-11-30" };
    await api.stats.overview(range, true);
    await api.stats.overview(range, false);
    await api.stats.timeseries(range, "chadawa_offering", "week");
    await api.stats.offerings(range);
    await api.stats.pujas(range);
    expect(calls[0]!.url).toBe(
      "http://api.test/api/v1/temple/stats/overview?from=2026-11-01&to=2026-11-30&compare=true",
    );
    expect(calls[1]!.url).toBe(
      "http://api.test/api/v1/temple/stats/overview?from=2026-11-01&to=2026-11-30",
    );
    expect(calls[2]!.url).toContain("metric=chadawa_offering&bucket=week");
    expect(calls[3]!.url).toContain("/temple/stats/offerings?from=2026-11-01");
    expect(calls[4]!.url).toContain("/temple/stats/pujas?from=2026-11-01");
  });

  it("lists send filters and cursors, skipping blanks", async () => {
    const { calls, opts } = setup();
    const api = createTemplePortalApi(opts);
    await api.chadawa.list({
      status: "paid",
      transferStatus: "",
      q: " TC-1 ",
      cursor: "c1",
    });
    await api.bookings.list({ pujaId: "p1", from: "2026-11-01" });
    await api.slots.list({ from: "2026-12-01", to: "2026-12-31", status: "open" });
    expect(calls[0]!.url).toBe(
      "http://api.test/api/v1/temple/chadawa/transactions?status=paid&q=TC-1&cursor=c1",
    );
    expect(calls[1]!.url).toBe(
      "http://api.test/api/v1/temple/bookings?pujaId=p1&from=2026-11-01",
    );
    expect(calls[2]!.url).toBe(
      "http://api.test/api/v1/temple/slots?from=2026-12-01&to=2026-12-31&status=open",
    );
  });

  it("direct decisions use PATCH/POST with JSON bodies", async () => {
    const { calls, opts } = setup(() => Response.json({}));
    const api = createTemplePortalApi(opts);
    await api.offerings.update("o1", { isActive: false });
    await api.pujas.update("p1", { isActive: true });
    await api.pujas.createSlot("p1", { startsAt: "a", endsAt: "b", capacity: 3 });
    await api.slots.update("s1", { status: "closed", streamUrl: null });
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "PATCH /api/v1/temple/offerings/o1",
      "PATCH /api/v1/temple/pujas/p1",
      "POST /api/v1/temple/pujas/p1/slots",
      "PATCH /api/v1/temple/slots/s1",
    ]);
    expect(await calls[3]!.json()).toEqual({ status: "closed", streamUrl: null });
  });

  it("requests: create, list by status, get, withdraw", async () => {
    const { calls, opts } = setup(() => Response.json({}));
    const api = createTemplePortalApi(opts);
    await api.requests.create({
      kind: "slot_cancel",
      targetId: "s1",
      payload: {},
      reason: "storm",
    });
    await api.requests.list({ status: "pending" });
    await api.requests.get("r1");
    await api.requests.withdraw("r1");
    expect(
      calls.map((c) => `${c.method} ${new URL(c.url).pathname}${new URL(c.url).search}`),
    ).toEqual([
      "POST /api/v1/temple/requests",
      "GET /api/v1/temple/requests?status=pending",
      "GET /api/v1/temple/requests/r1",
      "POST /api/v1/temple/requests/r1/withdraw",
    ]);
    expect(await calls[0]!.json()).toEqual({
      kind: "slot_cancel",
      targetId: "s1",
      payload: {},
      reason: "storm",
    });
  });

  it("exports and receipts come back as Blobs through the authed getter", async () => {
    const { calls, opts } = setup(
      () => new Response("a,b\n1,2\n", { headers: { "Content-Type": "text/csv" } }),
    );
    const api = createTemplePortalApi(opts);
    const blob = await api.exportCsv(
      "/temple/export/chadawa?from=2026-11-01&to=2026-11-30",
    );
    expect(await blob.text()).toBe("a,b\n1,2\n");
    await api.chadawa.receipt("t1");
    expect(calls[0]!.url).toBe(
      "http://api.test/api/v1/temple/export/chadawa?from=2026-11-01&to=2026-11-30",
    );
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok");
    expect(new URL(calls[1]!.url).pathname).toBe("/api/v1/temple/chadawa/receipts/t1");
  });

  it("maps the new error codes from the envelope", async () => {
    const { opts } = setup(() =>
      Response.json(
        { error: { code: "TEMPLE_SUSPENDED", message: "no", requestId: "r" } },
        { status: 409 },
      ),
    );
    const api = createTemplePortalApi(opts);
    await expect(api.pujas.update("p1", { isActive: false })).rejects.toMatchObject({
      code: "TEMPLE_SUSPENDED",
      status: 409,
    });
    const { opts: denied } = setup(() =>
      Response.json(
        { error: { code: "TEMPLE_ACCESS_DENIED", message: "x" } },
        { status: 403 },
      ),
    );
    await expect(createTemplePortalApi(denied).me()).rejects.toBeInstanceOf(
      IdentityApiError,
    );
    await expect(createTemplePortalApi(denied).me()).rejects.toMatchObject({
      code: "TEMPLE_ACCESS_DENIED",
    });
  });
});

describe("admin temple portal API", () => {
  it("credentials routes", async () => {
    const { calls, opts } = setup(() => Response.json({}));
    const api = createAdminTemplePortalApi(opts);
    await api.users.list("t 1");
    await api.users.issue("t1", {
      loginEmail: "a@b.co",
      displayName: "A",
      portalRole: "viewer",
    });
    await api.users.resetPassword("t1", "u1");
    await api.users.disable("t1", "u1");
    await api.users.enable("t1", "u1");
    await api.users.update("t1", "u1", { portalRole: "owner" });
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "GET /api/v1/admin/temples/t%201/portal-users",
      "POST /api/v1/admin/temples/t1/portal-users",
      "POST /api/v1/admin/temples/t1/portal-users/u1/reset-password",
      "POST /api/v1/admin/temples/t1/portal-users/u1/disable",
      "POST /api/v1/admin/temples/t1/portal-users/u1/enable",
      "PATCH /api/v1/admin/temples/t1/portal-users/u1",
    ]);
    expect(await calls[1]!.json()).toEqual({
      loginEmail: "a@b.co",
      displayName: "A",
      portalRole: "viewer",
    });
  });
  it("request inbox routes: reject sends the note, approve a note only when given", async () => {
    const { calls, opts } = setup(() => Response.json({}));
    const api = createAdminTemplePortalApi(opts);
    await api.requests.list({ status: "pending", templeId: "t1" });
    await api.requests.approve("r1");
    await api.requests.approve("r2", "ok");
    await api.requests.reject("r3", "no because");
    expect(calls[0]!.url).toContain(
      "/admin/temple-change-requests?status=pending&templeId=t1",
    );
    expect(await calls[1]!.json()).toEqual({});
    expect(await calls[2]!.json()).toEqual({ note: "ok" });
    expect(new URL(calls[3]!.url).pathname).toBe(
      "/api/v1/admin/temple-change-requests/r3/reject",
    );
    expect(await calls[3]!.json()).toEqual({ note: "no because" });
  });
  it("itemsOf accepts a bare array or an items envelope", () => {
    expect(itemsOf([1, 2])).toEqual([1, 2]);
    expect(itemsOf({ items: [3] })).toEqual([3]);
  });
});
