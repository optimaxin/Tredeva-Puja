import { describe, expect, it, vi } from "vitest";
import { createAdminPanditsApi } from "./admin-pandits";
import { IdentityApiError } from "./identity";
import { createPanditApi, type PanditApplication } from "./pandit";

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
  const options = {
    baseUrl: "https://api.example.test",
    fetch: fetchMock as unknown as typeof fetch,
    getToken: async () => "tok-1",
    requestId: () => "req-1",
  };
  return {
    pandit: createPanditApi(options),
    admin: createAdminPanditsApi(options),
    calls,
  };
}

describe("pandit API", () => {
  it("GETs the application with auth headers and no body", async () => {
    const { pandit, calls } = setup(() => json({ id: "a1", status: "pending" }));
    await expect(pandit.getApplication()).resolves.toMatchObject({ id: "a1" });
    const req = calls[0];
    expect(req.method).toBe("GET");
    expect(req.url).toBe("https://api.example.test/api/v1/pandit/application");
    expect(req.headers.get("Authorization")).toBe("Bearer tok-1");
    expect(req.headers.get("X-Request-Id")).toBe("req-1");
    expect(req.cache).toBe("no-store");
  });

  it("PATCHes JSON and never sends anything but what it was given", async () => {
    const { pandit, calls } = setup(() => json({ id: "a1" }));
    await pandit.updateApplication({ fullName: "Ravi", panNumber: "ABCDE1234F" });
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].headers.get("Content-Type")).toBe("application/json");
    expect(await calls[0].json()).toEqual({ fullName: "Ravi", panNumber: "ABCDE1234F" });
  });

  it("uploads a document as a raw body with the file's own content type", async () => {
    const { pandit, calls } = setup(() => json({ id: "d1", kind: "photo" }, 201));
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], {
      type: "image/jpeg",
    });
    await pandit.uploadDocument("photo", file);
    const req = calls[0];
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(
      "https://api.example.test/api/v1/pandit/application/documents/photo",
    );
    expect(req.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await req.arrayBuffer())).toEqual(
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    );
  });

  it("passes ?replace= for multi-document kinds", async () => {
    const { pandit, calls } = setup(() => json({ id: "d2" }, 201));
    await pandit.uploadDocument(
      "education",
      new Blob(["x"], { type: "application/pdf" }),
      "d 1",
    );
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/pandit/application/documents/education?replace=d%201",
    );
  });

  it("deletes a document (204)", async () => {
    const { pandit, calls } = setup(() => new Response(null, { status: 204 }));
    await expect(pandit.deleteDocument("d1")).resolves.toBeUndefined();
    expect(calls[0].method).toBe("DELETE");
  });

  it("unwraps availability responses", async () => {
    const { pandit } = setup((req) => {
      if (req.url.endsWith("/weekly"))
        return json({ weekly: [{ weekday: 1, start: "06:00", end: "12:00" }] });
      if (req.url.endsWith("/blocked-dates"))
        return json({ blockedDates: [{ date: "2027-01-01", reason: null }] });
      return json({ isOnline: true });
    });
    await expect(pandit.saveWeekly([])).resolves.toHaveLength(1);
    await expect(pandit.saveBlockedDates([])).resolves.toHaveLength(1);
    await expect(pandit.setOnline(true)).resolves.toBe(true);
  });

  it("sends quiz answers and unwraps the questions", async () => {
    const { pandit, calls } = setup((req) =>
      req.method === "GET"
        ? json({ questions: [{ id: "q1", text: "?", options: ["a", "b"] }] })
        : json({ scorePercent: 100, passed: true, attempts: 1 }),
    );
    await expect(pandit.getQuiz("m1")).resolves.toEqual([
      { id: "q1", text: "?", options: ["a", "b"] },
    ]);
    await pandit.submitQuiz("m1", [{ questionId: "q1", optionIndex: 0 }]);
    expect(await calls[1].json()).toEqual({
      answers: [{ questionId: "q1", optionIndex: 0 }],
    });
    expect(calls[1].url).toBe(
      "https://api.example.test/api/v1/pandit/training/modules/m1/quiz",
    );
  });

  it("keeps the Phase 3 error code and its details", async () => {
    const { pandit } = setup(() =>
      json(
        {
          error: {
            code: "APPLICATION_INCOMPLETE",
            message: "missing",
            requestId: "srv-1",
            details: { missing: ["bank"] },
          },
        },
        409,
      ),
    );
    const error = (await pandit.submit().catch((e: unknown) => e)) as IdentityApiError;
    expect(error).toBeInstanceOf(IdentityApiError);
    expect(error).toMatchObject({
      status: 409,
      code: "APPLICATION_INCOMPLETE",
      details: { missing: ["bank"] },
    });
  });

  it("maps a network failure to NETWORK_ERROR", async () => {
    const { pandit } = setup(() => {
      throw new TypeError("offline");
    });
    await expect(pandit.getApplication()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      status: 0,
    });
  });

  it("types are usable", () => {
    const status: PanditApplication["status"] = "approved";
    expect(status).toBe("approved");
  });
});

describe("admin pandits API", () => {
  it("builds the list query and skips empty values", async () => {
    const { admin, calls } = setup(() => json({ items: [], nextCursor: null }));
    await admin.list({
      status: "documents_submitted",
      q: "  ra ",
      cursor: "c1",
      limit: 25,
    });
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/pandits?status=documents_submitted&q=ra&cursor=c1&limit=25",
    );
    await admin.list({});
    expect(calls[1].url).toBe("https://api.example.test/api/v1/admin/pandits");
  });

  it("unwraps counts", async () => {
    const { admin } = setup(() => json({ counts: { pending: 3 } }));
    await expect(admin.counts()).resolves.toEqual({ pending: 3 });
  });

  it("mints a document URL with a plain GET", async () => {
    const { admin, calls } = setup(() =>
      json({ url: "https://signed.example/x", expiresAt: "2027-01-01T00:00:00Z" }),
    );
    await admin.documentUrl("p1", "d1");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/pandits/p1/documents/d1/url",
    );
  });

  it("posts a transition and a document review", async () => {
    const { admin, calls } = setup(() => json({ id: "p1" }));
    await admin.transition("p1", { action: "reject", note: "blurry" });
    await admin.reviewDocument("p1", "d1", { review: "rejected", note: "blurry" });
    await admin.setBankStatus("p1", { status: "verified" });
    expect(calls.map((c) => [c.method, new URL(c.url).pathname])).toEqual([
      ["POST", "/api/v1/admin/pandits/p1/transitions"],
      ["PATCH", "/api/v1/admin/pandits/p1/documents/d1"],
      ["PUT", "/api/v1/admin/pandits/p1/bank/status"],
    ]);
    expect(await calls[0].json()).toEqual({ action: "reject", note: "blurry" });
  });
});
