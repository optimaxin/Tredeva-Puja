import { describe, expect, it, vi } from "vitest";
import { createAdminPoliciesApi } from "./admin-policies";
import { createAdminStaffApi } from "./admin-staff";
import { createAdminTrainingApi, type TrainingModuleInput } from "./admin-training";
import { createAdminUsersApi } from "./admin-users";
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
  const options = {
    baseUrl: "https://api.example.test",
    fetch: fetchMock as unknown as typeof fetch,
    getToken: async () => "tok-1",
    requestId: () => "req-1",
  };
  return {
    staff: createAdminStaffApi(options),
    training: createAdminTrainingApi(options),
    policies: createAdminPoliciesApi(options),
    users: createAdminUsersApi(options),
    calls,
  };
}

const member = {
  userId: "u1",
  displayName: "Asha",
  email: "a***@x.in",
  permissions: ["pandits.view"],
  createdAt: "2026-11-23T00:00:00Z",
  updatedAt: "2026-11-23T00:00:00Z",
};

describe("admin staff API", () => {
  it("lists with cursor and limit, authenticated and uncached", async () => {
    const { staff, calls } = setup(() => json({ items: [member], nextCursor: "c2" }));
    await expect(staff.list({ cursor: "c1", limit: 50 })).resolves.toEqual({
      items: [member],
      nextCursor: "c2",
    });
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/staff?cursor=c1&limit=50",
    );
    expect(calls[0].headers.get("Authorization")).toBe("Bearer tok-1");
    expect(calls[0].cache).toBe("no-store");
  });

  it("lists without a query string when nothing is set", async () => {
    const { staff, calls } = setup(() => json({ items: [], nextCursor: null }));
    await staff.list();
    expect(calls[0].url).toBe("https://api.example.test/api/v1/admin/staff");
  });

  it("creates staff with a trimmed email and the chosen features", async () => {
    const { staff, calls } = setup(() => json(member, 201));
    await staff.create({
      email: "  asha@x.in ",
      permissions: ["pandits.view", "users.view"],
    });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://api.example.test/api/v1/admin/staff");
    expect(await calls[0].json()).toEqual({
      email: "asha@x.in",
      permissions: ["pandits.view", "users.view"],
    });
  });

  it("surfaces USER_NOT_FOUND, ALREADY_STAFF and ALREADY_ADMIN with their codes", async () => {
    for (const [code, status] of [
      ["USER_NOT_FOUND", 404],
      ["ALREADY_STAFF", 409],
      ["ALREADY_ADMIN", 409],
    ] as const) {
      const { staff } = setup(() =>
        json({ error: { code, message: "no", requestId: "r" } }, status),
      );
      const err = await staff
        .create({ email: "a@b.in", permissions: ["users.view"] })
        .catch((e) => e);
      expect(err).toBeInstanceOf(IdentityApiError);
      expect(err).toMatchObject({ code, status });
    }
  });

  it("replaces the permission set with PUT (an empty set is allowed)", async () => {
    const { staff, calls } = setup(() => json({ ...member, permissions: [] }));
    await staff.setPermissions("u/1", []);
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/staff/u%2F1/permissions",
    );
    expect(await calls[0].json()).toEqual({ permissions: [] });
  });

  it("removes staff with DELETE and accepts 204", async () => {
    const { staff, calls } = setup(() => new Response(null, { status: 204 }));
    await expect(staff.remove("u1")).resolves.toBeUndefined();
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].url).toBe("https://api.example.test/api/v1/admin/staff/u1");
  });

  it("reads the caller's own permissions", async () => {
    const { staff, calls } = setup(() => json({ permissions: ["users.view"] }));
    await expect(staff.myPermissions()).resolves.toEqual(["users.view"]);
    expect(calls[0].url).toBe("https://api.example.test/api/v1/admin/permissions");
  });

  it("keeps a 403 FORBIDDEN's details.required for the UI", async () => {
    const { staff } = setup(() =>
      json(
        {
          error: {
            code: "FORBIDDEN",
            message: "no",
            details: { required: ["pandits.approve"] },
          },
        },
        403,
      ),
    );
    const err = await staff.list().catch((e) => e);
    expect(err).toMatchObject({
      code: "FORBIDDEN",
      details: { required: ["pandits.approve"] },
    });
  });
});

const input: TrainingModuleInput = {
  slug: "intro",
  titleEn: "Intro",
  videoUrl: "https://v.example.com/a.mp4",
  required: true,
  position: 1,
  passPercent: 70,
  quiz: null,
};

describe("admin training API", () => {
  it("lists modules (unwraps items)", async () => {
    const { training, calls } = setup(() => json({ items: [{ id: "m1" }] }));
    await expect(training.list()).resolves.toEqual([{ id: "m1" }]);
    expect(calls[0].url).toBe("https://api.example.test/api/v1/admin/training/modules");
  });

  it("creates with the full input", async () => {
    const { training, calls } = setup(() => json({ id: "m1" }, 201));
    await training.create(input);
    expect(calls[0].method).toBe("POST");
    expect(await calls[0].json()).toEqual(input);
  });

  it("SLUG_TAKEN keeps its code", async () => {
    const { training } = setup(() =>
      json({ error: { code: "SLUG_TAKEN", message: "x" } }, 409),
    );
    await expect(training.create(input)).rejects.toMatchObject({ code: "SLUG_TAKEN" });
  });

  it("patches only what it is given, and soft-deletes with DELETE", async () => {
    const { training, calls } = setup((r) =>
      r.method === "DELETE" ? new Response(null, { status: 204 }) : json({ id: "m1" }),
    );
    await training.update("m 1", { passPercent: 80 });
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/training/modules/m%201",
    );
    expect(await calls[0].json()).toEqual({ passPercent: 80 });
    await training.remove("m1");
    expect(calls[1].method).toBe("DELETE");
  });
});

describe("admin policies API", () => {
  it("lists all versions", async () => {
    const { policies, calls } = setup(() => json({ items: [{ id: "p1", version: 2 }] }));
    await expect(policies.list()).resolves.toEqual([{ id: "p1", version: 2 }]);
    expect(calls[0].url).toBe("https://api.example.test/api/v1/admin/policies");
  });

  it("creates a new version (the server picks the number)", async () => {
    const { policies, calls } = setup(() => json({ id: "p3", version: 3 }, 201));
    const body = {
      kind: "privacy" as const,
      titleEn: "Privacy",
      bodyEn: "text",
      required: true,
    };
    await expect(policies.create(body)).resolves.toMatchObject({ version: 3 });
    expect(calls[0].method).toBe("POST");
    expect(await calls[0].json()).toEqual(body);
  });
});

describe("admin users API", () => {
  it("passes role, cursor and limit as a query", async () => {
    const { users, calls } = setup(() => json({ items: [], nextCursor: null }));
    await users.list({ role: "staff", cursor: "c9", limit: 25 });
    expect(calls[0].url).toBe(
      "https://api.example.test/api/v1/admin/users?role=staff&cursor=c9&limit=25",
    );
  });
  it("skips unset filters", async () => {
    const { users, calls } = setup(() => json({ items: [], nextCursor: null }));
    await users.list({});
    expect(calls[0].url).toBe("https://api.example.test/api/v1/admin/users");
  });
});
