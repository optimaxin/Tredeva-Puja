import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppProviders, RealtimeProvider, useAuth, useTheme } from "@tredeva/app-kit";
import { OfferAlertHost } from "../components/offer-alert";
import { PushRouter } from "../components/push-router";
import { OffersProvider } from "../state/offers";
import { configureNotifications } from "../native/push";
// Registers the background location task at module load (the OS may start the app headless to deliver locations).
import "../native/tracking";

configureNotifications();

/** Sends the user to the right place for their session: sign-in, "not a pandit", forced password change, or the app. */
function Gate() {
  const { status, me } = useAuth();
  const router = useRouter();
  const segments = useSegments();
  const first = (segments[0] ?? "") as string;

  useEffect(() => {
    if (status === "loading") return;
    const wanted =
      status === "anonymous" ? "sign-in" : status === "forbidden" || status === "error" ? "not-pandit" : me?.mustChangePassword ? "change-password" : "app";
    const gatePages = ["", "sign-in", "not-pandit", "change-password"];
    if (wanted === "app") {
      if (gatePages.includes(first)) router.replace("/(tabs)");
    } else if (first !== wanted) {
      router.replace(`/${wanted}` as never);
    }
  }, [status, me?.mustChangePassword, first, router]);

  return null;
}

function Shell() {
  const theme = useTheme();
  return (
    <>
      <StatusBar style={theme.name === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.background },
          headerTintColor: theme.text,
          headerTitleStyle: { fontSize: 20 },
          contentStyle: { backgroundColor: theme.background },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        <Stack.Screen name="not-pandit" options={{ headerShown: false }} />
        <Stack.Screen name="change-password" options={{ headerShown: false }} />
        <Stack.Screen name="job/[bookingId]" options={{ title: "" }} />
        <Stack.Screen name="kit-scan/[bookingId]" options={{ title: "", presentation: "modal" }} />
      </Stack>
      <Gate />
      <PushRouter />
      <OfferAlertHost />
    </>
  );
}

export default function RootLayout() {
  return (
    <AppProviders app="pandit">
      <RealtimeProvider>
        <OffersProvider>
          <Shell />
        </OffersProvider>
      </RealtimeProvider>
    </AppProviders>
  );
}
