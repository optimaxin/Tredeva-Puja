import type { ExpoConfig } from "expo/config";

// Bundle ids / package names are placeholders until the Apple and Google developer accounts exist.
const env = (k: string, d = "") => process.env[k]?.trim() || d;

// Universal Links / App Links: needs the web domain (not bought yet) to serve apple-app-site-association and
// assetlinks.json (docs/PHASE11_CONTRACT.md gap #7). Unset = custom scheme only (tredevacustomer://).
const linkHost = env("APP_LINK_HOST");

const config: ExpoConfig = {
  name: env("APP_NAME", "Tredeva Puja"),
  slug: "tredeva-customer",
  scheme: "tredevacustomer",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: env("IOS_BUNDLE_ID", "com.example.tredeva.customer"),
    supportsTablet: false,
    ...(linkHost ? { associatedDomains: [`applinks:${linkHost}`] } : {}),
  },
  android: {
    package: env("ANDROID_PACKAGE", "com.example.tredeva.customer"),
    // FCM config from the Firebase console; unset in dev, required in EAS builds for push.
    ...(env("GOOGLE_SERVICES_JSON") ? { googleServicesFile: env("GOOGLE_SERVICES_JSON") } : {}),
    ...(linkHost
      ? {
          intentFilters: [
            {
              action: "VIEW",
              autoVerify: true,
              data: [
                { scheme: "https", host: linkHost, pathPrefix: "/bookings" },
                { scheme: "https", host: linkHost, pathPrefix: "/pujas" },
              ],
              category: ["BROWSABLE", "DEFAULT"],
            },
          ],
        }
      : {}),
    adaptiveIcon: {
      backgroundColor: "#0d0a2e",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
  },
  web: { bundler: "metro", output: "single", favicon: "./assets/images/favicon.png" },
  plugins: [
    "expo-router",
    "expo-localization",
    "expo-notifications",
    ["expo-splash-screen", { backgroundColor: "#0d0a2e", image: "./assets/images/splash-icon.png", imageWidth: 120 }],
  ],
  experiments: { typedRoutes: true },
  extra: {
    ...(env("EAS_PROJECT_ID") ? { eas: { projectId: env("EAS_PROJECT_ID") } } : {}),
    appEnv: env("EXPO_PUBLIC_APP_ENV", "dev"),
    apiUrl: env("EXPO_PUBLIC_API_URL", "http://localhost:4000"),
    firebaseApiKey: env("EXPO_PUBLIC_FIREBASE_API_KEY"),
    firebaseAuthDomain: env("EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN"),
    firebaseProjectId: env("EXPO_PUBLIC_FIREBASE_PROJECT_ID", "tredev-53985"),
    firebaseAppId: env("EXPO_PUBLIC_FIREBASE_APP_ID"),
    firebaseMessagingSenderId: env("EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID"),
    firebaseStorageBucket: env("EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET"),
  },
};

export default config;
