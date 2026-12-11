import { randomUUID } from "expo-crypto";
import {
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  updateProfile,
  type Auth,
} from "@firebase/auth";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  canUseApp,
  createSender,
  exchangeSession,
  isApiError,
  type AppKind,
  type Me,
  type Sender,
} from "@tredeva/shared";
import type { AppConfig } from "./config";
import { getFirebaseAuth } from "./firebase";
import { useI18n } from "./i18n";

export type SessionStatus = "loading" | "anonymous" | "authenticated" | "forbidden" | "error";

interface AuthValue {
  status: SessionStatus;
  me: Me | null;
  /** True when Firebase is not configured (no EXPO_PUBLIC_FIREBASE_* values): the app runs signed-out only. */
  unconfigured: boolean;
  send: Sender;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  /** Creates the Firebase account (and sets its display name). The server profile is created by the session exchange that follows. */
  signUpWithEmail: (email: string, password: string, displayName: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  /** Whether the Firebase account's email address has been confirmed. */
  emailVerified: boolean;
  /** Re-sends the confirmation email to the signed-in user. */
  resendVerification: () => Promise<void>;
  /** Reloads the Firebase user (picks up a confirmed email) and re-runs the server session exchange. */
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Replaces the signed-in user's server-side profile (e.g. after POST /me/password-changed returned the updated Me). */
  applyMe: (next: Me) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ app, config, children }: { app: AppKind; config: AppConfig; children: ReactNode }) {
  const { locale } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const [emailVerified, setEmailVerified] = useState(false);
  const auth: Auth | null = useMemo(() => (config.firebase ? getFirebaseAuth(config.firebase) : null), [config.firebase]);
  const [status, setStatus] = useState<SessionStatus>(auth ? "loading" : "anonymous");
  const [me, setMe] = useState<Me | null>(null);

  const send = useMemo(
    () =>
      createSender({
        baseUrl: config.apiUrl,
        appName: app,
        newId: randomUUID,
        getLocale: () => localeRef.current,
        timeoutMs: 20_000,
        // Firebase refreshes ID tokens itself; forceRefresh is the retry after a 401.
        getToken: async (force) => (auth?.currentUser ? auth.currentUser.getIdToken(force) : null),
      }),
    [app, auth, config.apiUrl],
  );

  useEffect(() => {
    if (!auth) return;
    // Fires on sign-in/out and on token refresh; the server session is (re)created idempotently.
    let alive = true;
    const unsubscribe = onIdTokenChanged(auth, async (user) => {
      if (alive) setEmailVerified(!!user?.emailVerified);
      if (!user) {
        if (alive) {
          setMe(null);
          setStatus("anonymous");
        }
        return;
      }
      try {
        const next = await exchangeSession(send);
        if (!alive) return;
        setMe(next);
        setStatus(canUseApp(next, app) ? "authenticated" : "forbidden");
      } catch (e) {
        if (!alive) return;
        setStatus(isApiError(e) && e.status === 403 ? "forbidden" : "error");
      }
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [auth, send, app]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      if (!auth) throw new Error("Firebase is not configured");
      await signInWithEmailAndPassword(auth, email.trim(), password);
    },
    [auth],
  );
  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (!auth) throw new Error("Firebase is not configured");
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (displayName.trim()) await updateProfile(cred.user, { displayName: displayName.trim() });
      // Best effort: a failed email must not undo a created account (the user can resend from the account screen).
      await sendEmailVerification(cred.user).catch(() => undefined);
    },
    [auth],
  );
  const sendPasswordReset = useCallback(
    async (email: string) => {
      if (!auth) throw new Error("Firebase is not configured");
      await sendPasswordResetEmail(auth, email.trim());
    },
    [auth],
  );
  const resendVerification = useCallback(async () => {
    if (!auth?.currentUser) throw new Error("Not signed in");
    await sendEmailVerification(auth.currentUser);
  }, [auth]);
  const refreshSession = useCallback(async () => {
    if (!auth?.currentUser) return;
    await reload(auth.currentUser);
    setEmailVerified(auth.currentUser.emailVerified);
    try {
      const next = await exchangeSession(send);
      setMe(next);
      setStatus(canUseApp(next, app) ? "authenticated" : "forbidden");
    } catch (e) {
      setStatus(isApiError(e) && e.status === 403 ? "forbidden" : "error");
    }
  }, [auth, send, app]);
  const signOut = useCallback(async () => {
    if (auth) await fbSignOut(auth);
  }, [auth]);

  const applyMe = useCallback(
    (next: Me) => {
      setMe(next);
      setStatus(canUseApp(next, app) ? "authenticated" : "forbidden");
    },
    [app],
  );

  const value = useMemo<AuthValue>(
    () => ({ status, me, unconfigured: !auth, send, signInWithEmail, signUpWithEmail, sendPasswordReset, emailVerified, resendVerification, refreshSession, signOut, applyMe }),
    [status, me, auth, send, signInWithEmail, signUpWithEmail, sendPasswordReset, emailVerified, resendVerification, refreshSession, signOut, applyMe],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
