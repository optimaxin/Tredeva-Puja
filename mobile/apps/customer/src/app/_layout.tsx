import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AppProviders, RealtimeProvider, useTheme } from "@tredeva/app-kit";
import { CustomerApiProvider, useT } from "../hooks/use-customer";
import { NotificationBridge } from "../hooks/use-push";

function Shell() {
  const theme = useTheme();
  const { t } = useT();
  return (
    <>
      <StatusBar style={theme.name === "dark" ? "light" : "dark"} />
      <NotificationBridge />
      <Stack screenOptions={{ headerStyle: { backgroundColor: theme.background }, headerTintColor: theme.text, contentStyle: { backgroundColor: theme.background } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="sign-in" options={{ title: t("auth.signIn"), presentation: "modal" }} />
        <Stack.Screen name="pujas/[slug]" options={{ title: "" }} />
        <Stack.Screen name="book/[slug]" options={{ title: "" }} />
        <Stack.Screen name="addresses/new" options={{ title: t("account.addresses.add"), presentation: "modal" }} />
        <Stack.Screen name="bookings/[id]/index" options={{ title: t("booking.detail.title") }} />
        <Stack.Screen name="bookings/[id]/track" options={{ title: t("live.tracking.title") }} />
        <Stack.Screen name="bookings/[id]/chat" options={{ title: "" }} />
        <Stack.Screen name="notifications" options={{ title: t("notifications.title") }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <AppProviders app="customer">
      <CustomerApiProvider>
        <RealtimeProvider>
          <Shell />
        </RealtimeProvider>
      </CustomerApiProvider>
    </AppProviders>
  );
}
