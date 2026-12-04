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

/** Read from `expo.extra` (filled by each app's app.config.ts from EXPO_PUBLIC_* env at build time). */
export function readAppConfig(): AppConfig {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof extra[k] === "string" ? (extra[k] as string).trim() : "");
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
