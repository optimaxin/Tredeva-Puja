import type { Auth } from "firebase/auth";
import {
  getAuthEmulatorUrl,
  getFirebaseConfig,
  type FirebaseConfigResult,
} from "./config";

let authPromise: Promise<Auth | null> | undefined;
let warned = false;

/** Logs once, in development only, that auth is switched off. */
export function warnFirebaseDisabled(
  result: FirebaseConfigResult,
  log: (message: string) => void = console.warn,
  isDev: boolean = process.env.NODE_ENV !== "production",
): boolean {
  if (result.configured || warned || !isDev) return false;
  warned = true;
  log(
    `[tredeva] Firebase auth is disabled: missing ${result.missing.join(", ")}. ` +
      "Copy .env.example to .env.local and fill in the Firebase web app values.",
  );
  return true;
}

/** Test helper: lets tests re-trigger the one-time warning. */
export function resetFirebaseWarningForTests(): void {
  warned = false;
}

/**
 * Lazily initialises Firebase Auth in the browser.
 * Resolves to null (never throws) on the server or when env vars are missing,
 * so builds and SSR work without any Firebase config.
 */
export function getFirebaseAuth(): Promise<Auth | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const result = getFirebaseConfig();
  if (!result.configured) {
    warnFirebaseDisabled(result);
    return Promise.resolve(null);
  }
  authPromise ??= (async () => {
    try {
      const [{ getApp, getApps, initializeApp }, { connectAuthEmulator, getAuth }] =
        await Promise.all([import("firebase/app"), import("firebase/auth")]);
      const app = getApps().length > 0 ? getApp() : initializeApp(result.config);
      const auth = getAuth(app);
      const emulatorUrl = getAuthEmulatorUrl();
      if (emulatorUrl) {
        connectAuthEmulator(auth, emulatorUrl);
        console.warn(
          `[tredeva] Firebase Auth Emulator in use (${emulatorUrl}). Development only.`,
        );
      }
      return auth;
    } catch (error) {
      console.error("[tredeva] Firebase failed to initialise", error);
      return null;
    }
  })();
  return authPromise;
}

/** True when all NEXT_PUBLIC_FIREBASE_* vars are present. Safe on server and client. */
export function isFirebaseConfigured(): boolean {
  return getFirebaseConfig().configured;
}

/**
 * ID token of the signed-in user, or null. Used by the API client.
 * Does not initialise Firebase when it is not configured.
 */
export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  if (!isFirebaseConfigured()) return null;
  const auth = await getFirebaseAuth();
  const user = auth?.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}
