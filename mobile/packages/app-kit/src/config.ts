import Constants from "expo-constants";

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  messagingSenderId?: string;
  storageBucket?: string;
}

export interface AppConfig {
  apiUrl: string;
  appEnv: string;
  firebase: FirebaseWebConfig | null;
}

/**
 * EXPO_PUBLIC_* values are inlined into the JS bundle by Metro at bundle time (each reference must be written out
 * literally). They refresh on every reload, unlike `expo.extra`, which a native build bakes in at build time.
 */
const inlined = {
  apiUrl: process.env.EXPO_PUBLIC_API_URL,
  appEnv: process.env.EXPO_PUBLIC_APP_ENV,
  firebaseApiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  firebaseAuthDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  firebaseProjectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  firebaseAppId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
  firebaseMessagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  firebaseStorageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
} as Record<string, string | undefined>;

/** Read from the inlined env first, then `expo.extra` (filled by each app's app.config.ts from EXPO_PUBLIC_* env at build time). */
export function readAppConfig(): AppConfig {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const str = (k: string) => (inlined[k]?.trim() || (typeof extra[k] === "string" ? (extra[k] as string).trim() : ""));
  const fb = {
    apiKey: str("firebaseApiKey"),
    authDomain: str("firebaseAuthDomain"),
    projectId: str("firebaseProjectId"),
    appId: str("firebaseAppId"),
    messagingSenderId: str("firebaseMessagingSenderId") || undefined,
    storageBucket: str("firebaseStorageBucket") || undefined,
  };
  return {
    apiUrl: str("apiUrl") || "http://localhost:4000",
    appEnv: str("appEnv") || "dev",
    firebase: fb.apiKey && fb.projectId && fb.appId && fb.authDomain ? fb : null,
  };
}
