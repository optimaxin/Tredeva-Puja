import AsyncStorage from "@react-native-async-storage/async-storage";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, getReactNativePersistence, initializeAuth, type Auth, type Persistence } from "@firebase/auth";
import type { FirebaseWebConfig } from "./config";

// The public type entry of @firebase/auth omits the React Native persistence helper that the runtime
// ("react-native" export condition) provides; declare the one function we use.
declare module "@firebase/auth" {
  export function getReactNativePersistence(storage: {
    setItem(key: string, value: string): Promise<void>;
    getItem(key: string): Promise<string | null>;
    removeItem(key: string): Promise<void>;
  }): Persistence;
}

let cached: Auth | null = null;

/**
 * Firebase Auth with AsyncStorage persistence so the session survives app restarts.
 * Phone-OTP sign-in is NOT possible with the JS SDK on native (it needs a reCAPTCHA DOM): the customer app's
 * phone flow needs @react-native-firebase/auth in a dev build (see docs/PHASE11_CONTRACT.md "Auth").
 */
export function getFirebaseAuth(config: FirebaseWebConfig): Auth {
  if (cached) return cached;
  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  try {
    cached = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
  } catch {
    cached = getAuth(app); // already initialised (fast refresh)
  }
  return cached;
}
