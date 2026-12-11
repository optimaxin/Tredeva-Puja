import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppProviders, useAuth, useTheme } from "@tredeva/app-kit";
import { GATE_PAGES, gateTarget } from "../lib/access";
import { PortalProvider } from "../state/portal";
import { useT } from "../strings";

/**
 * Sends the user to the right place for their session (mirrors the web TempleAccessGate): sign-in, "not a temple
 * account", the forced password change (BEFORE any /temple/* call), or the app.
 */
function Gate() {
  const { status, me } = useAuth();
  const router = useRouter();
  const segments = useSegments();
  const first = (segments[0] ?? "") as string;

  useEffect(() => {
    const wanted = gateTarget(status, me);
    if (wanted === "loading") return;
    if (wanted === "app") {
      if (GATE_PAGES.includes(first)) router.replace("/(tabs)");
    } else if (first !== wanted) {
      router.replace(`/${wanted}` as never);
    }
  }, [status, me, first, router]);

  return null;
}

/** The temple profile (GET /temple/me) is loaded only for a ready session: not on the sign-in / password pages. */
function PortalGate({ children }: { children: React.ReactNode }) {
  const { status, me } = useAuth();
  return <PortalProvider enabled={status === "authenticated" && !me?.mustChangePassword}>{children}</PortalProvider>;
}

function Shell() {
  const theme = useTheme();
  const { tp } = useT();
  const header = (key: string) => ({ title: tp(key), headerBackTitle: "" });
  return (
    <>
      <StatusBar style={theme.name === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.background },
          headerTintColor: theme.text,
          headerTitleStyle: { fontSize: 18 },
          contentStyle: { backgroundColor: theme.background },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        <Stack.Screen name="not-temple" options={{ headerShown: false }} />
        <Stack.Screen name="change-password" options={{ headerShown: false }} />
        <Stack.Screen name="chadawa/[id]" options={header("chadawa.detailTitle")} />
        <Stack.Screen name="slots/[id]" options={header("roster.title")} />
        <Stack.Screen name="offerings" options={header("offerings.title")} />
        <Stack.Screen name="pujas" options={header("pujas.title")} />
        <Stack.Screen name="requests/index" options={header("requests.title")} />
        <Stack.Screen name="requests/[id]" options={header("requests.detailTitle")} />
        <Stack.Screen name="settlements" options={header("settlements.title")} />
        <Stack.Screen name="account" options={header("account.title")} />
      </Stack>
      <Gate />
    </>
  );
}

export default function RootLayout() {
  return (
    <AppProviders app="temple">
      <PortalGate>
        <Shell />
      </PortalGate>
    </AppProviders>
  );
}
