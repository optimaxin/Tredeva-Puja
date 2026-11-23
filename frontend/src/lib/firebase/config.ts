/**
 * Firebase web config, read from NEXT_PUBLIC_FIREBASE_* env vars.
 * Pure and framework-free so it can be unit-tested and never throws.
 */
export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  messagingSenderId: string;
  storageBucket: string;
}

export type FirebaseEnv = Partial<Record<FirebaseEnvName, string | undefined>>;

export const FIREBASE_ENV_NAMES = [
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
  "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
  "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET",
] as const;
export type FirebaseEnvName = (typeof FIREBASE_ENV_NAMES)[number];

/**
 * Next.js only inlines NEXT_PUBLIC_* vars when they are written out literally,
 * so we cannot loop over process.env[name]. Keep these references explicit.
 */
export function readProcessFirebaseEnv(): FirebaseEnv {
  return {
    NEXT_PUBLIC_FIREBASE_API_KEY: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    NEXT_PUBLIC_FIREBASE_APP_ID: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID:
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  };
}

export type FirebaseConfigResult =
  | { configured: true; config: FirebaseWebConfig; missing: [] }
  | { configured: false; config: null; missing: FirebaseEnvName[] };

export function getFirebaseConfig(
  env: FirebaseEnv = readProcessFirebaseEnv(),
): FirebaseConfigResult {
  const missing = FIREBASE_ENV_NAMES.filter((name) => !env[name]?.trim());
  if (missing.length > 0) return { configured: false, config: null, missing };
  const v = (name: FirebaseEnvName) => (env[name] as string).trim();
  return {
    configured: true,
    missing: [],
    config: {
      apiKey: v("NEXT_PUBLIC_FIREBASE_API_KEY"),
      authDomain: v("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN"),
      projectId: v("NEXT_PUBLIC_FIREBASE_PROJECT_ID"),
      appId: v("NEXT_PUBLIC_FIREBASE_APP_ID"),
      messagingSenderId: v("NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID"),
      storageBucket: v("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET"),
    },
  };
}

/**
 * DEV ONLY: URL of the Firebase Auth Emulator (e.g. http://127.0.0.1:9099).
 * Returned only outside production builds and only for http(s) URLs, so a stray env var
 * can never point a production bundle at an unsigned-token emulator.
 */
export function getAuthEmulatorUrl(
  value: string | undefined = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string | null {
  const url = value?.trim();
  if (!url || nodeEnv === "production") return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
