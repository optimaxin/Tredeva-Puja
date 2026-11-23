import { describe, expect, it, vi } from "vitest";
import {
  API_ERROR_CODES,
  createIdentityApi,
  fieldErrorsFromDetails,
  IdentityApiError,
  parseErrorResponse,
  type Address,
  type Me,
} from "./identity";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const me: Me = {
  id: "11111111-1111-4111-8111-111111111111",
  firebaseUid: "uid-1",
  displayName: "Asha",
  email: "asha@example.test",
  phone: "+919876543210",
  photoUrl: null,
  locale: "hi",
  roles: ["customer"],
  permissions: [],
  phoneVerified: false,
  phoneVerifiedAt: null,
  mustChangePassword: false,
  createdAt: "2026-11-23T00:00:00.000Z",
};

function setup(respond: (request: Request) => Response | Promise<Response>) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (request: Request) => {
    calls.push(request);
    return respond(request);
  });
  const api = createIdentityApi({
    baseUrl: "https://api.example.test",
    fetch: fetchMock as unknown as typeof fetch,
    getToken: async () => "tok-123",
    requestId: () => "req-1",
  });
  return { api, calls, fetchMock };
}

describe("requests", () => {
  it("POST /auth/session sends the bearer token and request id, no body", async () => {
    const { api, calls } = setup(() => json(me));
    await expect(api.createSession()).resolves.toEqual(me);
    const req = calls[0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://api.example.test/api/v1/auth/session");
    expect(req.headers.get("Authorization")).toBe("Bearer tok-123");
    expect(req.headers.get("X-Request-Id")).toBe("req-1");
    expect(req.headers.get("Content-Type")).toBeNull();
    expect(await req.text()).toBe("");
  });

  it("GET /me and PATCH /me", async () => {
    const { api, calls } = setup(() => json(me));
    await api.getMe();
    await api.updateMe({ displayName: "Asha K", locale: "en" });
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe("https://api.example.test/api/v1/me");
    expect(calls[1].method).toBe("PATCH");
    expect(calls[1].headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(await calls[1].text())).toEqual({
      displayName: "Asha K",
      locale: "en",
    });
  });

  it("POST /me/phone/verify has no body and returns Me", async () => {
    const verified: Me = {
      ...me,
      phoneVerified: true,
      phoneVerifiedAt: "2026-11-23T01:00:00.000Z",
    };
    const { api, calls } = setup(() => json(verified));
    await expect(api.verifyPhone()).resolves.toEqual(verified);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://api.example.test/api/v1/me/phone/verify");
    expect(calls[0].headers.get("Authorization")).toBe("Bearer tok-123");
    expect(await calls[0].text()).toBe("");
  });

  it("surfaces PHONE_TOKEN_MISSING (400) and PHONE_NOT_VERIFIED (403) as typed errors", async () => {
    for (const [status, code] of [
      [400, "PHONE_TOKEN_MISSING"],
      [403, "PHONE_NOT_VERIFIED"],
    ] as const) {
      const { api } = setup(() => json({ error: { code, message: "m" } }, status));
      await expect(api.verifyPhone()).rejects.toMatchObject({ status, code });
    }
  });

  it("lists addresses and family members, unwrapping { items }", async () => {
    const address = { id: "a1", label: "Home" } as Address;
    const { api, calls } = setup((req) =>
      json({ items: req.url.endsWith("addresses") ? [address] : [] }),
    );
    await expect(api.listAddresses()).resolves.toEqual([address]);
    await expect(api.listFamilyMembers()).resolves.toEqual([]);
    expect(calls[0].url).toBe("https://api.example.test/api/v1/me/addresses");
    expect(calls[1].url).toBe("https://api.example.test/api/v1/me/family-members");
  });

  it("creates, updates and deletes with the contract paths and verbs", async () => {
    const { api, calls } = setup((req) =>
      req.method === "DELETE"
        ? new Response(null, { status: 204 })
        : json({ id: "x" }, 201),
    );
    const input = {
      label: "Home",
      line1: "1 MG Road",
      line2: null,
      landmark: null,
      city: "Pune",
      state: "MH",
      pincode: "411001",
      latitude: 18.5,
      longitude: 73.8,
    };
    await api.createAddress(input);
    await api.updateAddress("a/1", { isDefault: true });
    await expect(api.deleteAddress("a1")).resolves.toBeUndefined();
    await api.createFamilyMember({
      name: "Ravi",
      relation: "father",
      gotra: null,
      dateOfBirth: "1960-01-31",
      nakshatra: null,
    });
    await api.updateFamilyMember("f1", { gotra: "Kashyap" });
    await api.deleteFamilyMember("f1");

    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /api/v1/me/addresses",
      "PATCH /api/v1/me/addresses/a%2F1", // ids are encoded, never path-injected
      "DELETE /api/v1/me/addresses/a1",
      "POST /api/v1/me/family-members",
      "PATCH /api/v1/me/family-members/f1",
      "DELETE /api/v1/me/family-members/f1",
    ]);
    expect(JSON.parse(await calls[0].text())).toEqual(input);
  });
});

describe("error mapping", () => {
  it("parses the contract envelope into a typed error", async () => {
    const { api } = setup(() =>
      json(
        {
          error: {
            code: "ADDRESS_LIMIT",
            message: "Too many",
            requestId: "srv-9",
            details: { max: 20 },
          },
        },
        409,
      ),
    );
    const error = await api.createAddress({} as never).catch((e) => e);
    expect(error).toBeInstanceOf(IdentityApiError);
    expect(error).toMatchObject({
      status: 409,
      code: "ADDRESS_LIMIT",
      message: "Too many",
      requestId: "srv-9",
      details: { max: 20 },
    });
  });

  it.each(API_ERROR_CODES.map((code) => [code]))(
    "keeps contract code %s",
    async (code) => {
      const res = json({ error: { code, message: "m", requestId: "r" } }, 400);
      const error = await parseErrorResponse(res);
      expect(error.code).toBe(code);
    },
  );

  it("falls back to a status-derived code for unknown codes or missing bodies", async () => {
    const cases: [Response, string][] = [
      [json({ error: { code: "WEIRD", message: "x" } }, 401), "UNAUTHENTICATED"],
      [new Response("<html>bad gateway</html>", { status: 502 }), "SERVER_ERROR"],
      [new Response("", { status: 429 }), "RATE_LIMITED"],
      [new Response("", { status: 403 }), "FORBIDDEN"],
      [new Response("", { status: 503 }), "AUTH_NOT_CONFIGURED"],
      [new Response("", { status: 418 }), "UNKNOWN"],
      [json({ message: "no envelope" }, 400), "UNKNOWN"],
    ];
    for (const [res, code] of cases) {
      expect((await parseErrorResponse(res)).code).toBe(code);
    }
  });

  it("keeps the server message for an unknown code and falls back to the header request id", async () => {
    const error = await parseErrorResponse(
      json({ error: { code: "WEIRD", message: "hello" } }, 500, {
        "X-Request-Id": "hdr-1",
      }),
    );
    expect(error.message).toBe("hello");
    expect(error.requestId).toBe("hdr-1");
  });

  it("maps a network failure to NETWORK_ERROR with status 0", async () => {
    const { api } = setup(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(api.getMe()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      status: 0,
      message: "Failed to fetch",
    });
  });

  it("rejects a 2xx response whose body is not JSON", async () => {
    const { api } = setup(() => new Response("oops", { status: 200 }));
    await expect(api.getMe()).rejects.toMatchObject({ code: "UNKNOWN", status: 200 });
  });

  it("USER_NOT_FOUND from GET /me is catchable by code", async () => {
    const { api } = setup(() =>
      json({ error: { code: "USER_NOT_FOUND", message: "no", requestId: "r" } }, 404),
    );
    await expect(api.getMe()).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
      status: 404,
    });
  });
});

describe("fieldErrorsFromDetails", () => {
  it("handles a field map, arrays of messages and nested fieldErrors", () => {
    expect(fieldErrorsFromDetails({ pincode: "bad", city: ["required", "x"] })).toEqual({
      pincode: "bad",
      city: "required",
    });
    expect(fieldErrorsFromDetails({ fieldErrors: { line1: ["too long"] } })).toEqual({
      line1: "too long",
    });
  });

  it("handles an array of { field | path, message }", () => {
    expect(
      fieldErrorsFromDetails([
        { field: "label", message: "required" },
        { path: ["latitude"], message: "range" },
        { field: "label", message: "ignored duplicate" },
        { nonsense: true },
      ]),
    ).toEqual({ label: "required", latitude: "range" });
  });

  it("returns {} for anything else", () => {
    expect(fieldErrorsFromDetails(undefined)).toEqual({});
    expect(fieldErrorsFromDetails("nope")).toEqual({});
    expect(fieldErrorsFromDetails(42)).toEqual({});
  });
});
