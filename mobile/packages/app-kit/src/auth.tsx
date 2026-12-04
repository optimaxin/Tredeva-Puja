import { randomUUID } from "expo-crypto";
import { onIdTokenChanged, signInWithEmailAndPassword, signOut as fbSignOut, type Auth } from "@firebase/auth";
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
  signOut: () => Promise<void>;
  /** Replaces the signed-in user's server-side profile (e.g. after POST /me/password-changed returned the updated Me). */
  applyMe: (next: Me) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ app, config, children }: { app: AppKind; config: AppConfig; children: ReactNode }) {
  const { locale } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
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
    () => ({ status, me, unconfigured: !auth, send, signInWithEmail, signOut, applyMe }),
    [status, me, auth, send, signInWithEmail, signOut, applyMe],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
