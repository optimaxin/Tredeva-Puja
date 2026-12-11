import type { ExpoConfig } from "expo/config";

// Bundle ids / package names are placeholders until the Apple and Google developer accounts exist.
const env = (k: string, d = "") => process.env[k]?.trim() || d;

const config: ExpoConfig = {
  name: env("APP_NAME", "Tredeva Pandit"),
  slug: "tredeva-pandit",
  scheme: "tredevapandit",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: env("IOS_BUNDLE_ID", "com.example.tredeva.pandit"),
    supportsTablet: false,
    infoPlist: { UIBackgroundModes: ["location", "remote-notification"] },
  },
  android: {
    package: env("ANDROID_PACKAGE", "com.example.tredeva.pandit"),
    permissions: ["VIBRATE"],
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
    "expo-audio",
    [
      "expo-location",
      {
        // Background location: shared with the host only between "I'm on my way" and "I have arrived".
        // Google Play needs a declaration + demo video for ACCESS_BACKGROUND_LOCATION (docs/PHASE11_CONTRACT.md store readiness).
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
        isIosBackgroundLocationEnabled: true,
        locationAlwaysAndWhenInUsePermission:
          "पूजा के लिए निकलने के बाद यजमान को आपकी लोकेशन दिखाने हेतु ऐप को लोकेशन चाहिए, स्क्रीन बंद होने पर भी। / Location is shared with the host while you travel to a puja, even with the screen off.",
        locationWhenInUsePermission: "रास्ते में यजमान को आपकी लोकेशन दिखाने हेतु। / To show the host where you are on the way.",
        locationAlwaysPermission: "यात्रा के दौरान लोकेशन साझा करने हेतु। / To share location while travelling to a puja.",
      },
    ],
    [
      "expo-camera",
      { cameraPermission: "सामग्री किट का QR स्कैन करने हेतु कैमरा चाहिए। / The camera is used to scan the samagri kit QR code.", recordAudioAndroid: false },
    ],
    [
      "expo-notifications",
      { color: "#1b1464", sounds: ["./assets/sounds/offer.wav"], defaultChannel: "default" },
    ],
    ["expo-splash-screen", { backgroundColor: "#0d0a2e", image: "./assets/images/splash-icon.png", imageWidth: 120 }],
  ],
  experiments: { typedRoutes: true },
  extra: {
    ...(env("EAS_PROJECT_ID") ? { eas: { projectId: env("EAS_PROJECT_ID") } } : {}),
    appEnv: env("EXPO_PUBLIC_APP_ENV", "dev"),
    apiUrl: env("EXPO_PUBLIC_API_URL", "http://localhost:4000"),
    // Public website origin: live video / calls and the hiring form open there (no in-app LiveKit module yet).
    webUrl: env("EXPO_PUBLIC_WEB_URL"),
    firebaseApiKey: env("EXPO_PUBLIC_FIREBASE_API_KEY"),
    firebaseAuthDomain: env("EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN"),
    firebaseProjectId: env("EXPO_PUBLIC_FIREBASE_PROJECT_ID", "tredev-53985"),
    firebaseAppId: env("EXPO_PUBLIC_FIREBASE_APP_ID"),
    firebaseMessagingSenderId: env("EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID"),
    firebaseStorageBucket: env("EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET"),
  },
};

export default config;
