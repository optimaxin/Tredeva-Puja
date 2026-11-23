import { describe, expect, it, vi } from "vitest";
import { createAuthMiddleware, getApiBaseUrl } from "./client";

const run = async (mw: ReturnType<typeof createAuthMiddleware>, request: Request) =>
  (await mw.onRequest!({ request } as never)) as Request;

describe("api client", () => {
  it("getApiBaseUrl falls back to localhost:4000 and trims trailing slashes", () => {
    expect(getApiBaseUrl(undefined)).toBe("http://localhost:4000");
    expect(getApiBaseUrl("  ")).toBe("http://localhost:4000");
    expect(getApiBaseUrl("https://api.example.test/")).toBe("https://api.example.test");
  });

  it("always sets X-Request-Id and adds the bearer token when signed in", async () => {
    const mw = createAuthMiddleware({
      getToken: async () => "tok",
      requestId: () => "req-1",
    });
    const out = await run(mw, new Request("http://x.test/api/v1/meta"));
    expect(out.headers.get("X-Request-Id")).toBe("req-1");
    expect(out.headers.get("Authorization")).toBe("Bearer tok");
  });

  it("omits Authorization when there is no user", async () => {
    const mw = createAuthMiddleware({
      getToken: async () => null,
      requestId: () => "req-2",
    });
    const out = await run(mw, new Request("http://x.test/api/v1/meta"));
    expect(out.headers.get("Authorization")).toBeNull();
    expect(out.headers.get("X-Request-Id")).toBe("req-2");
  });

  it("keeps a caller-provided X-Request-Id", async () => {
    const requestId = vi.fn(() => "generated");
    const mw = createAuthMiddleware({ getToken: async () => null, requestId });
    const out = await run(
      mw,
      new Request("http://x.test/", { headers: { "X-Request-Id": "mine" } }),
    );
    expect(out.headers.get("X-Request-Id")).toBe("mine");
    expect(requestId).not.toHaveBeenCalled();
  });
});
