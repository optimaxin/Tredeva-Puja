import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { Inter_400Regular, Inter_500Medium, Inter_700Bold } from "@expo-google-fonts/inter";
import { NotoSansDevanagari_400Regular, NotoSansDevanagari_500Medium, NotoSansDevanagari_700Bold } from "@expo-google-fonts/noto-sans-devanagari";
import { NotoSerifDevanagari_600SemiBold } from "@expo-google-fonts/noto-serif-devanagari";
import { PlayfairDisplay_600SemiBold } from "@expo-google-fonts/playfair-display";
import { useFonts } from "expo-font";
import { DesignProvider, useDesign } from "../lib/design";
import { StatusBar } from "expo-status-bar";
import { AppProviders, RealtimeProvider } from "@tredeva/app-kit";
import { CustomerApiProvider, useT } from "../hooks/use-customer";
import { NotificationBridge } from "../hooks/use-push";

void SplashScreen.preventAutoHideAsync();

function Shell() {
  const { c, f, dark } = useDesign();
  const { t } = useT();
  return (
    <>
      <StatusBar style={dark ? "light" : "dark"} />
      <NotificationBridge />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.action,
          headerTitleStyle: { fontFamily: f.heading, fontSize: 22, color: c.text },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: c.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false, presentation: "modal" }} />
        <Stack.Screen name="pujas/[slug]" options={{ title: "" }} />
        <Stack.Screen name="book/[slug]" options={{ title: "" }} />
        <Stack.Screen name="addresses/new" options={{ title: t("account.addresses.add"), presentation: "modal" }} />
        <Stack.Screen name="bookings/[id]/index" options={{ title: t("booking.detail.title") }} />
        <Stack.Screen name="bookings/[id]/track" options={{ title: t("live.tracking.title") }} />
        <Stack.Screen name="bookings/[id]/chat" options={{ title: "" }} />
        <Stack.Screen name="puja-category/[slug]" options={{ title: "" }} />
        <Stack.Screen name="deity/[slug]" options={{ title: "" }} />
        <Stack.Screen name="festivals/index" options={{ title: t("catalog.festivals.eyebrow") }} />
        <Stack.Screen name="festivals/[slug]" options={{ title: "" }} />
        <Stack.Screen name="temples/index" options={{ title: t("temples.directory.searchLabel") }} />
        <Stack.Screen name="temples/[slug]/index" options={{ title: "" }} />
        <Stack.Screen name="temples/[slug]/book/[pujaId]" options={{ title: "" }} />
        <Stack.Screen name="chadava/index" options={{ title: t("nav.chadava") }} />
        <Stack.Screen name="chadava/offer" options={{ title: t("chadawa.flow.title") }} />
        <Stack.Screen name="library/[slug]" options={{ title: "" }} />
        <Stack.Screen name="premium" options={{ title: t("premium.hero.crumb") }} />
        <Stack.Screen name="verify/index" options={{ title: t("verify.title") }} />
        <Stack.Screen name="verify/[code]" options={{ title: t("verify.title") }} />
        <Stack.Screen name="about" options={{ title: t("nav.about") }} />
        <Stack.Screen name="become-a-pandit" options={{ title: t("hiring.landing.title") }} />
        <Stack.Screen name="notifications" options={{ title: t("notifications.title") }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [loaded, failed] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_700Bold, NotoSansDevanagari_400Regular, NotoSansDevanagari_500Medium, NotoSansDevanagari_700Bold, NotoSerifDevanagari_600SemiBold, PlayfairDisplay_600SemiBold });
  const ready = loaded || !!failed;
  if (ready) void SplashScreen.hideAsync();
  if (!ready) return null;
  return (
    <AppProviders app="customer" defaultLocale="hi">
      <CustomerApiProvider>
        <RealtimeProvider>
          <DesignProvider>
            <Shell />
          </DesignProvider>
        </RealtimeProvider>
      </CustomerApiProvider>
    </AppProviders>
  );
}
