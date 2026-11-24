import { describe, expect, it, vi } from "vitest";
import { createAdminHiringApi } from "./admin-hiring";
import { createHiringApi } from "./hiring";
import { IdentityApiError } from "./identity";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function setup(
  respond: (request: Request) => Response | Promise<Response> = () => json({}),
  token: string | null = "tok-abc",
) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (request: Request) => {
    calls.push(request);
    return respond(request);
  });
  const base = {
    baseUrl: "https://api.example.test",
    fetch: fetchMock as unknown as typeof fetch,
    requestId: () => "req-1",
  };
  return {
    hiring: createHiringApi({ ...base, getAccessToken: () => token }),
    admin: createAdminHiringApi({ ...base, getToken: async () => "fb-token" }),
    calls,
  };
}

describe("public hiring API", () => {
  it("never sends a Firebase Authorization header, only the applicant token", async () => {
    const { hiring, calls } = setup(() => json({ id: "a1" }));
    await hiring.getMine();
    const req = calls[0];
    expect(req.method).toBe("GET");
    expect(req.url).toBe("https://api.example.test/api/v1/hiring/applications/me");
    expect(req.headers.get("X-Hiring-Token")).toBe("tok-abc");
    expect(req.headers.get("Authorization")).toBeNull();
    expect(req.headers.get("X-Request-Id")).toBe("req-1");
    expect(req.cache).toBe("no-store");
  });

  it("omits the token header when this browser has none (creating a draft)", async () => {
    const { hiring, calls } = setup(
      () => json({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" }, 201),
      null,
    );
    await expect(
      hiring.createDraft({ turnstileToken: "cf-1", website: "" }),
    ).resolves.toMatchObject({ referenceCode: "TP-7KQ2M9" });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://api.example.test/api/v1/hiring/applications");
    expect(calls[0].headers.has("X-Hiring-Token")).toBe(false);
    expect(await calls[0].json()).toEqual({ turnstileToken: "cf-1", website: "" });
  });

  it("PATCHes only what it is given, numbers included (write-only)", async () => {
    const { hiring, calls } = setup(() => json({ id: "a1" }));
    await hiring.update({ fullName: "Ravi", panNumber: "ABCDE1234F", consent: true });
    expect(calls[0].method).toBe("PATCH");
    expect(await calls[0].json()).toEqual({
      fullName: "Ravi",
      panNumber: "ABCDE1234F",
      consent: true,
    });
  });

  it("uploads a raw body with its own content type, and replaces by id", async () => {
    const { hiring, calls } = setup(() => json({ id: "d1" }, 201));
    const file = new Blob(["abc"], { type: "image/png" });
    await hiring.uploadDocument("photo", file);
    await hiring.uploadDocument("education", file, "doc 1");
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/hiring/applications/me/documents/photo",
    );
    expect(calls[0].headers.get("Content-Type")).toBe("image/png");
    expect(await calls[0].text()).toBe("abc");
    expect(calls[1].url).toBe(
      "https://api.example.test/api/v1/hiring/applications/me/documents/education?replace=doc%201",
    );
  });

  it("deletes, submits and checks status with the right routes", async () => {
    const { hiring, calls } = setup((req) =>
      req.method === "DELETE"
        ? new Response(null, { status: 204 })
        : json({ status: "submitted", reviewNote: null, interview: null }),
    );
    await expect(hiring.deleteDocument("d1")).resolves.toBeUndefined();
    await hiring.submit();
    await hiring.status("TP-7KQ2M9", "a b");
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/hiring/applications/me/documents/d1",
    );
    expect(calls[1].method).toBe("POST");
    expect(calls[1].url).toBe(
      "https://api.example.test/api/v1/hiring/applications/me/submit",
    );
    expect(calls[2].url).toBe(
      "https://api.example.test/api/v1/hiring/status?reference=TP-7KQ2M9&token=a+b",
    );
  });

  it("turns the error envelope into a typed error with its details", async () => {
    const { hiring } = setup(() =>
      json(
        {
          error: {
            code: "APPLICATION_INCOMPLETE",
            message: "missing",
            requestId: "r9",
            details: { missing: ["photo", "consent"] },
          },
        },
        409,
      ),
    );
    const error = await hiring.submit().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IdentityApiError);
    expect(error).toMatchObject({
      status: 409,
      code: "APPLICATION_INCOMPLETE",
      details: { missing: ["photo", "consent"] },
    });
  });

  it("knows the new error codes", async () => {
    for (const code of [
      "CAPTCHA_FAILED",
      "DUPLICATE_APPLICATION",
      "APPLICATION_LOCKED",
      "EMAIL_IN_USE",
      "DOCUMENTS_NOT_ACCEPTED",
      "PASSWORD_CHANGE_REQUIRED",
      "HIRING_REQUIRED",
    ]) {
      const { hiring } = setup(() => json({ error: { code, message: "x" } }, 409));
      await expect(hiring.getMine()).rejects.toMatchObject({ code });
    }
  });
});

describe("admin hiring API", () => {
  it("lists with filters and reads counts", async () => {
    const { admin, calls } = setup((req) =>
      req.url.endsWith("/counts")
        ? json({ counts: { submitted: 3 } })
        : json({ items: [], nextCursor: null }),
    );
    await admin.list({ status: "submitted", q: " Ravi ", cursor: "c1", limit: 25 });
    await expect(admin.counts()).resolves.toEqual({ submitted: 3 });
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/hiring?status=submitted&q=Ravi&cursor=c1&limit=25",
    );
    expect(calls[0].headers.get("Authorization")).toBe("Bearer fb-token");
  });

  it("mints a document URL only on an explicit call", async () => {
    const { admin, calls } = setup(() => json({ url: "https://s", expiresAt: "x" }));
    expect(calls).toHaveLength(0);
    await admin.documentUrl("h1", "d 1");
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/hiring/h1/documents/d%201/url",
    );
  });

  it("posts transitions and reviews documents", async () => {
    const { admin, calls } = setup(() => json({}));
    await admin.transition("h1", {
      action: "schedule_interview",
      scheduledAt: "2026-12-01T10:00:00.000Z",
      meetUrl: "https://meet.google.com/x",
    });
    await admin.reviewDocument("h1", "d1", { review: "rejected", note: "blurry" });
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/hiring/h1/transitions",
    );
    expect((await calls[0].json()).action).toBe("schedule_interview");
    expect(calls[1].method).toBe("PATCH");
  });

  it("creates the account (credentials in the response) and resets passwords", async () => {
    const { admin, calls } = setup((req) =>
      req.url.endsWith("/reset-password")
        ? json({ temporaryPassword: "Newpass-1234" }, 201)
        : json(
            {
              userId: "u1",
              panditId: "p1",
              loginEmail: "a@x.in",
              temporaryPassword: "Temp-pass-9876",
              loginUrl: "https://app/en/sign-in",
            },
            201,
          ),
    );
    await expect(
      admin.createAccount("h1", { loginEmail: "a@x.in" }),
    ).resolves.toMatchObject({ temporaryPassword: "Temp-pass-9876" });
    expect(await calls[0].json()).toEqual({ loginEmail: "a@x.in" });
    await expect(admin.resetPassword("h1")).resolves.toBe("Newpass-1234");
    expect(await calls[1].json()).toEqual({});
    await admin.resetPassword("h1", "Chosen-pass-1");
    expect(await calls[2].json()).toEqual({ temporaryPassword: "Chosen-pass-1" });
  });
});
