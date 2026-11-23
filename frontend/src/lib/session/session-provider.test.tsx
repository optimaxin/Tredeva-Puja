import { act, render, screen, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError, type IdentityApi, type Me } from "@/lib/api/identity";

const auth = vi.hoisted(() => ({
  value: {
    user: null as { uid: string } | null,
    loading: false,
    enabled: true,
    signOut: vi.fn(async () => {}),
    getIdToken: vi.fn(),
  },
}));
vi.mock("@/lib/firebase", () => ({ useAuth: () => auth.value }));

import { SessionProvider, useSession } from "./session-provider";

const me: Me = {
  id: "u1",
  firebaseUid: "uid-1",
  displayName: "Asha",
  email: null,
  phone: "+919876543210",
  photoUrl: null,
  locale: "en",
  roles: ["customer", "pandit"],
  permissions: [],
  phoneVerified: false,
  phoneVerifiedAt: null,
  mustChangePassword: false,
  createdAt: "2026-11-23T00:00:00Z",
};
const notFound = () =>
  new IdentityApiError({ status: 404, code: "USER_NOT_FOUND", message: "no user" });

function makeApi(overrides: Partial<IdentityApi>): IdentityApi {
  return {
    getMe: vi.fn(async () => me),
    createSession: vi.fn(async () => me),
    ...overrides,
  } as unknown as IdentityApi;
}

const holder: { latest: ReturnType<typeof useSession> } = { latest: null as never };
function Probe() {
  const session = useSession();
  useEffect(() => {
    holder.latest = session;
  });
  return (
    <p data-testid="s">
      {session.status}|{session.roles.join(",")}|{session.error?.code ?? ""}
    </p>
  );
}
function mount(api: IdentityApi) {
  return render(
    <SessionProvider api={api}>
      <Probe />
    </SessionProvider>,
  );
}
const setUser = (uid: string | null, loading = false) => {
  auth.value = { ...auth.value, user: uid ? ({ uid } as User) : null, loading };
};

describe("SessionProvider", () => {
  it("is anonymous with no user, and never calls the API", async () => {
    setUser(null);
    const api = makeApi({});
    mount(api);
    expect(screen.getByTestId("s")).toHaveTextContent("anonymous||");
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it("stays loading while Firebase resolves", () => {
    setUser(null, true);
    mount(makeApi({}));
    expect(screen.getByTestId("s")).toHaveTextContent("loading");
  });

  it("loads me with GET /me and exposes roles", async () => {
    setUser("uid-1");
    const api = makeApi({});
    mount(api);
    await waitFor(() =>
      expect(screen.getByTestId("s")).toHaveTextContent("authenticated|customer,pandit"),
    );
    expect(api.getMe).toHaveBeenCalledTimes(1);
    expect(api.createSession).not.toHaveBeenCalled();
  });

  it("falls back to POST /auth/session when the user row does not exist yet", async () => {
    setUser("uid-1");
    const api = makeApi({ getMe: vi.fn(async () => Promise.reject(notFound())) });
    mount(api);
    await waitFor(() =>
      expect(screen.getByTestId("s")).toHaveTextContent("authenticated"),
    );
    expect(api.createSession).toHaveBeenCalledTimes(1);
  });

  it("reports an API failure as status error with the code, and refresh() recovers", async () => {
    setUser("uid-1");
    const getMe = vi
      .fn()
      .mockRejectedValueOnce(
        new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "offline" }),
      )
      .mockResolvedValue(me);
    mount(makeApi({ getMe }));
    await waitFor(() =>
      expect(screen.getByTestId("s")).toHaveTextContent("error||NETWORK_ERROR"),
    );
    await act(async () => {
      await holder.latest.refresh();
    });
    expect(screen.getByTestId("s")).toHaveTextContent("authenticated");
  });

  it("signs out of Firebase when the token was revoked", async () => {
    setUser("uid-1");
    const signOut = vi.fn(async () => {});
    auth.value = { ...auth.value, signOut };
    mount(
      makeApi({
        getMe: vi.fn(async () =>
          Promise.reject(
            new IdentityApiError({
              status: 401,
              code: "TOKEN_REVOKED",
              message: "revoked",
            }),
          ),
        ),
      }),
    );
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });

  it("establishSession POSTs once, even while the automatic load is running", async () => {
    setUser("uid-1");
    let resolveGet!: (m: Me) => void;
    const api = makeApi({
      getMe: vi.fn(() => new Promise<Me>((r) => (resolveGet = r))),
    });
    mount(api);
    let established: Promise<Me>;
    act(() => {
      established = holder.latest.establishSession();
    });
    await act(async () => {
      resolveGet(me);
      await established;
    });
    expect(api.getMe).toHaveBeenCalledTimes(1);
    expect(api.createSession).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByTestId("s")).toHaveTextContent("authenticated"),
    );
  });

  it("establishSession reuses the POST when the automatic load already did one", async () => {
    setUser("uid-1");
    let rejectGet!: (e: unknown) => void;
    const api = makeApi({
      getMe: vi.fn(() => new Promise<Me>((_, rej) => (rejectGet = rej))),
    });
    mount(api);
    let established: Promise<Me>;
    act(() => {
      established = holder.latest.establishSession();
    });
    await act(async () => {
      rejectGet(notFound());
      await established;
    });
    expect(api.createSession).toHaveBeenCalledTimes(1);
  });

  it("signOut clears me and flags signingOut until the next sign-in", async () => {
    setUser("uid-1");
    const signOut = vi.fn(async () => {
      setUser(null);
    });
    auth.value = { ...auth.value, signOut };
    const { rerender } = mount(makeApi({}));
    await waitFor(() =>
      expect(screen.getByTestId("s")).toHaveTextContent("authenticated"),
    );
    await act(async () => {
      await holder.latest.signOut();
    });
    rerender(
      <SessionProvider api={makeApi({})}>
        <Probe />
      </SessionProvider>,
    );
    expect(signOut).toHaveBeenCalled();
    expect(holder.latest.me).toBeNull();
    expect(holder.latest.signingOut).toBe(true);
    expect(screen.getByTestId("s")).toHaveTextContent("anonymous");
  });

  describe("verifyPhone", () => {
    const verified: Me = {
      ...me,
      phoneVerified: true,
      phoneVerifiedAt: "2026-11-23T01:00:00Z",
    };
    const tokenMissing = () =>
      new IdentityApiError({
        status: 400,
        code: "PHONE_TOKEN_MISSING",
        message: "no phone",
      });

    async function mountLoaded(api: IdentityApi) {
      const getIdToken = vi.fn(async () => "token");
      auth.value = { ...auth.value, getIdToken };
      setUser("uid-1");
      mount(api);
      await waitFor(() =>
        expect(screen.getByTestId("s")).toHaveTextContent("authenticated"),
      );
      return getIdToken;
    }

    it("POSTs once, stores the result as me and returns it", async () => {
      const api = makeApi({ verifyPhone: vi.fn(async () => verified) });
      const getIdToken = await mountLoaded(api);
      expect(holder.latest.me?.phoneVerified).toBe(false);
      let result: Me | undefined;
      await act(async () => {
        result = await holder.latest.verifyPhone();
      });
      expect(result).toEqual(verified);
      expect(api.verifyPhone).toHaveBeenCalledTimes(1);
      expect(getIdToken).not.toHaveBeenCalled();
      expect(holder.latest.me).toEqual(verified);
    });

    it("force-refreshes the ID token and retries ONCE on PHONE_TOKEN_MISSING", async () => {
      const verifyPhone = vi
        .fn()
        .mockRejectedValueOnce(tokenMissing())
        .mockResolvedValueOnce(verified);
      const getIdToken = await mountLoaded(makeApi({ verifyPhone }));
      await act(async () => {
        await holder.latest.verifyPhone();
      });
      expect(getIdToken).toHaveBeenCalledTimes(1);
      expect(getIdToken).toHaveBeenCalledWith(true);
      expect(verifyPhone).toHaveBeenCalledTimes(2);
      expect(holder.latest.me?.phoneVerified).toBe(true);
    });

    it("surfaces PHONE_TOKEN_MISSING when the retry fails too (no third call) and keeps me", async () => {
      const verifyPhone = vi.fn().mockRejectedValue(tokenMissing());
      const getIdToken = await mountLoaded(makeApi({ verifyPhone }));
      let error: unknown;
      await act(async () => {
        error = await holder.latest.verifyPhone().catch((e: unknown) => e);
      });
      expect(error).toMatchObject({ code: "PHONE_TOKEN_MISSING" });
      expect(verifyPhone).toHaveBeenCalledTimes(2);
      expect(getIdToken).toHaveBeenCalledTimes(1);
      expect(holder.latest.me?.phoneVerified).toBe(false);
    });

    it("does not retry other errors", async () => {
      const verifyPhone = vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 429, code: "RATE_LIMITED", message: "slow" }),
        );
      const getIdToken = await mountLoaded(makeApi({ verifyPhone }));
      let error: unknown;
      await act(async () => {
        error = await holder.latest.verifyPhone().catch((e: unknown) => e);
      });
      expect(error).toMatchObject({ code: "RATE_LIMITED" });
      expect(verifyPhone).toHaveBeenCalledTimes(1);
      expect(getIdToken).not.toHaveBeenCalled();
    });
  });
});
