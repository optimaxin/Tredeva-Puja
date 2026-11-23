"use client";

import type { User } from "firebase/auth";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getCurrentIdToken, getFirebaseAuth, isFirebaseConfigured } from "./client";

export interface AuthContextValue {
  /** Signed-in Firebase user, or null. */
  user: User | null;
  /** True until the first auth state is known. */
  loading: boolean;
  /** False when NEXT_PUBLIC_FIREBASE_* vars are missing (auth features disabled). */
  enabled: boolean;
  signOut: () => Promise<void>;
  /** Fresh ID token for the API, or null when signed out / auth disabled. */
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const enabled = isFirebaseConfigured();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    getFirebaseAuth().then(async (auth) => {
      if (cancelled) return;
      if (!auth) {
        setLoading(false);
        return;
      }
      const { onAuthStateChanged } = await import("firebase/auth");
      if (cancelled) return;
      unsubscribe = onAuthStateChanged(auth, (next) => {
        setUser(next);
        setLoading(false);
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [enabled]);

  const signOut = useCallback(async () => {
    const auth = await getFirebaseAuth();
    if (auth) await auth.signOut();
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, enabled, signOut, getIdToken: getCurrentIdToken }),
    [user, loading, enabled, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
