import { randomUUID } from "expo-crypto";
import { createSender, type AppKind, type Sender } from "@tredeva/shared";
import { readAppConfig } from "./config";
import { getFirebaseAuth } from "./firebase";

/**
 * An API sender for code that runs with no React tree: background tasks (location uploads) and push handlers.
 * It waits for Firebase to restore the persisted session, then uses the current user's ID token (Firebase refreshes it).
 * Returns a sender whose calls fail with 401 if nobody is signed in (callers treat that as "pause", keep the data).
 */
export function createBackgroundSender(app: AppKind, getLocale: () => string = () => "hi"): Sender {
  const config = readAppConfig();
  const auth = config.firebase ? getFirebaseAuth(config.firebase) : null;
  return createSender({
    baseUrl: config.apiUrl,
    appName: app,
    newId: randomUUID,
    getLocale,
    timeoutMs: 20_000,
    getToken: async (force) => {
      if (!auth) return null;
      await auth.authStateReady();
      return auth.currentUser ? auth.currentUser.getIdToken(force) : null;
    },
  });
}
