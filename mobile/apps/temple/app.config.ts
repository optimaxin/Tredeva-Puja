import type { ExpoConfig } from "expo/config";

// Package names are placeholders until the Google developer account exists.
const env = (k: string, d = "") => process.env[k]?.trim() || d;

const config: ExpoConfig = {
  name: env("APP_NAME", "Tredeva Temple"),
  slug: "tredeva-temple",
  scheme: "tredevatemple",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: env("IOS_BUNDLE_ID", "com.example.tredeva.temple"),
    supportsTablet: false,
  },
  android: {
    package: env("ANDROID_PACKAGE", "com.example.tredeva.temple"),
    // The user supplies google-services.json (Firebase Auth); never committed from here.
    ...(env("GOOGLE_SERVICES_JSON") ? { googleServicesFile: env("GOOGLE_SERVICES_JSON") } : {}),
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
