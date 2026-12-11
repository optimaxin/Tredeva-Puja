"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  IdentityApiError,
  identityApi as defaultApi,
  isIdentityApiError,
  type IdentityApi,
  type Me,
  type Role,
} from "@/lib/api/identity";
import type { SessionStatus } from "@/lib/auth/route-gate";
import { useAuth } from "@/lib/firebase";
import { signInWithCustomTokenValue } from "@/lib/firebase/sign-in";
import { effectivePermissions, type Permission } from "@/lib/permissions";

export interface SessionContextValue {
  /** loading: working it out; anonymous: nobody signed in; authenticated: `me` is loaded; error: signed in but the API call failed. */
  status: SessionStatus;
  /** The API's view of the signed-in user (null until loaded). */
  me: Me | null;
  /** `me.roles`, or [] when unknown. UX hint only: the API enforces. */
  roles: Role[];
  /** Feature permissions: every one for admin/super_admin, the ticked ones for staff, else []. UX hint only. */
  permissions: Permission[];
  /** Why loading `me` failed (status "error"). */
  error: IdentityApiError | null;
  /** Re-reads GET /me. */
  refresh: () => Promise<Me | null>;
  /**
   * POST /auth/session. Call right after every successful Firebase sign-in. Shares work with the
   * automatic load so a fresh sign-in never causes duplicate calls.
   */
  establishSession: () => Promise<Me>;
  /** Replaces `me` after a successful PATCH /me. */
  setMe: (me: Me) => void;
  /**
   * POST /me/phone/verify: call after the phone was linked to the Firebase account. Updates
   * `me` and returns it. On PHONE_TOKEN_MISSING it force-refreshes the ID token and retries once
   * before surfacing the error (the token can lag behind the link).
   */
  verifyPhone: () => Promise<Me>;
  /**
   * The phone just verified belongs to another Firebase account: merges this account into it
   * (POST /me/phone/merge), signs in as the survivor and records the phone. Resolves to the
   * verified `me`.
   */
  mergePhoneAccount: (ownerIdToken: string) => Promise<Me>;
  /** True from the moment sign-out starts until someone signs in again (lets route gates stay quiet while the app navigates away). */
  signingOut: boolean;
  /** Signs out of Firebase and clears `me`. */
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

interface Loaded {
  uid: string;
  me: Me | null;
  error: IdentityApiError | null;
}

type Source = "get" | "post";
interface Result {
  me: Me;
  source: Source;
}

function toApiError(error: unknown): IdentityApiError {
  if (isIdentityApiError(error)) return error;
  return new IdentityApiError({
    status: 0,
    code: "UNKNOWN",
    message: error instanceof Error ? error.message : "Unknown error",
  });
}

export function SessionProvider({
  children,
  api = defaultApi,
}: {
  children: ReactNode;
  /** Injectable for tests. */
  api?: IdentityApi;
}) {
  const auth = useAuth();
  const { user, loading: authLoading, signOut: firebaseSignOut, getIdToken } = auth;
  const uid = user?.uid ?? null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const inflight = useRef<Promise<Result> | null>(null);
  const postInflight = useRef<Promise<Me> | null>(null);

  /** POST /auth/session, shared: concurrent callers (auto-load and sign-in handler) send ONE request. */
  const createSession = useCallback((): Promise<Me> => {
    if (postInflight.current) return postInflight.current;
    const run = api.createSession();
    postInflight.current = run;
    const clear = () => {
      if (postInflight.current === run) postInflight.current = null;
    };
    run.then(clear, clear);
    return run;
  }, [api]);

  /** GET /me, falling back to POST /auth/session when the user row does not exist yet. */
  const loadSession = useCallback((): Promise<Result> => {
    if (inflight.current) return inflight.current;
    const run = (async (): Promise<Result> => {
      try {
        return { me: await api.getMe(), source: "get" };
      } catch (error) {
        if (isIdentityApiError(error) && error.code === "USER_NOT_FOUND") {
          return { me: await createSession(), source: "post" };
        }
        throw error;
      }
    })();
    inflight.current = run;
    const clear = () => {
      if (inflight.current === run) inflight.current = null;
    };
    run.then(clear, clear);
    return run;
  }, [api, createSession]);

  const fail = useCallback(
    (forUid: string, error: unknown) => {
      const apiError = toApiError(error);
      setLoaded({ uid: forUid, me: null, error: apiError });
      // The token was revoked server side: drop the Firebase session too.
      if (apiError.code === "TOKEN_REVOKED") void firebaseSignOut();
    },
    [firebaseSignOut],
  );

  useEffect(() => {
    if (authLoading || !uid) return;
    let cancelled = false;
    loadSession().then(
      ({ me }) => {
        if (!cancelled) setLoaded({ uid, me, error: null });
      },
      (error) => {
        if (!cancelled) fail(uid, error);
      },
    );
    return () => {
      cancelled = true;
    };
    // Re-run only when the signed-in account changes.
  }, [authLoading, uid, loadSession, fail]);

  const current = loaded && loaded.uid === uid ? loaded : null;

  const status: SessionStatus = authLoading
    ? "loading"
    : !uid
      ? "anonymous"
      : current?.me
        ? "authenticated"
        : current?.error
          ? "error"
          : "loading";

  const refresh = useCallback(async (): Promise<Me | null> => {
    if (!uid) return null;
    setLoaded((prev) => (prev && prev.uid === uid ? { ...prev, error: null } : prev));
    try {
      const { me } = await loadSession();
      setLoaded({ uid, me, error: null });
      return me;
    } catch (error) {
      fail(uid, error);
      return null;
    }
  }, [uid, loadSession, fail]);

  const establishSession = useCallback(async (): Promise<Me> => {
    // Let an automatic load that is already running finish; it may itself have POSTed.
    let shared: Result | null = null;
    try {
      shared = (await inflight.current) ?? null;
    } catch {
      shared = null;
    }
    const me = shared?.source === "post" ? shared.me : await createSession();
    setSigningOut(false);
    setLoaded({ uid: me.firebaseUid, me, error: null });
    return me;
  }, [createSession]);

  const setMe = useCallback((me: Me) => {
    setLoaded({ uid: me.firebaseUid, me, error: null });
  }, []);

  const verifyPhone = useCallback(async (): Promise<Me> => {
    let me: Me;
    try {
      me = await api.verifyPhone();
    } catch (error) {
      if (!isIdentityApiError(error) || error.code !== "PHONE_TOKEN_MISSING") throw error;
      await getIdToken(true);
      me = await api.verifyPhone();
    }
    setMe(me);
    return me;
  }, [api, getIdToken, setMe]);

  const mergePhoneAccount = useCallback(
    async (ownerIdToken: string): Promise<Me> => {
      const { customToken } = await api.mergePhoneAccount(ownerIdToken);
      await signInWithCustomTokenValue(customToken);
      return verifyPhone();
    },
    [api, verifyPhone],
  );

  const signOut = useCallback(async () => {
    setSigningOut(true);
    setLoaded(null);
    await firebaseSignOut();
  }, [firebaseSignOut]);

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      me: current?.me ?? null,
      roles: current?.me?.roles ?? [],
      permissions: effectivePermissions(
        current?.me?.roles ?? [],
        current?.me?.permissions,
      ),
      error: current?.error ?? null,
      refresh,
      establishSession,
      setMe,
      verifyPhone,
      mergePhoneAccount,
      signingOut: signingOut && !uid,
      signOut,
    }),
    [
      status,
      current,
      refresh,
      establishSession,
      setMe,
      verifyPhone,
      mergePhoneAccount,
      signingOut,
      uid,
      signOut,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}
