import { Ionicons } from "@expo/vector-icons";
import type { ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDesign } from "../../lib/design";
import { useT } from "../../hooks/use-customer";

type IconName = keyof typeof Ionicons.glyphMap;
const icon = (active: IconName, idle: IconName) =>
  ({ color, focused, size }: { color: ColorValue; focused: boolean; size: number }) => <Ionicons name={focused ? active : idle} size={size} color={color as string} />;

export default function TabsLayout() {
  const { t } = useT();
  const { c, f } = useDesign();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.bg },
        headerTintColor: c.action,
        headerTitleStyle: { fontFamily: f.heading, fontSize: 22, color: c.text },
        headerShadowVisible: false,
        // Icon and label always shown; 1 dp line on top, no shadow (§5.3).
        tabBarStyle: { backgroundColor: c.card, borderTopColor: c.line, borderTopWidth: 1, height: 60 + insets.bottom, paddingTop: 6, paddingBottom: Math.max(insets.bottom, 8), elevation: 0 },
        tabBarActiveTintColor: c.action,
        tabBarInactiveTintColor: c.textSecondary,
        tabBarLabelStyle: { fontSize: 12, fontFamily: f.bodyMedium },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("m.tabs.home"), headerShown: false, tabBarIcon: icon("home", "home-outline") }} />
      <Tabs.Screen name="book" options={{ title: t("m.tabs.book"), tabBarIcon: icon("flame", "flame-outline") }} />
      <Tabs.Screen name="library" options={{ title: t("m.tabs.library"), tabBarIcon: icon("play-circle", "play-circle-outline") }} />
      <Tabs.Screen name="explore" options={{ title: t("m.tabs.explore"), tabBarIcon: icon("compass", "compass-outline") }} />
      <Tabs.Screen name="my-bookings" options={{ title: t("m.tabs.bookings"), tabBarIcon: icon("calendar", "calendar-outline") }} />
      <Tabs.Screen name="account" options={{ title: t("m.tabs.account"), href: null }} />
    </Tabs>
  );
}
