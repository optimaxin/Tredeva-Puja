import { Tabs } from "expo-router";
import { Text, type ColorValue } from "react-native";
import { useTheme } from "@tredeva/app-kit";
import { TARGET } from "../../components/ui";
import { useT } from "../../strings";

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 22 }}>{glyph}</Text>;

/**
 * Five bottom tabs; the rest of the web portal's nav (offerings, pujas, requests, settlements, account) lives under
 * "More" as pushed screens (nine tabs do not fit a phone).
 */
export default function TabsLayout() {
  const theme = useTheme();
  const { tp, tl } = useT();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.background },
        headerTintColor: theme.text,
        headerTitleStyle: { fontSize: 18, fontWeight: "700" },
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border, minHeight: TARGET + 12 },
        tabBarLabelStyle: { fontSize: 12, fontWeight: "600" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: tp("nav.dashboard"), tabBarIcon: icon("📊") }} />
      <Tabs.Screen name="chadawa" options={{ title: tp("nav.chadawa"), tabBarIcon: icon("🪔") }} />
      <Tabs.Screen name="bookings" options={{ title: tp("nav.bookings"), tabBarIcon: icon("🎟") }} />
      <Tabs.Screen name="slots" options={{ title: tp("nav.slots"), tabBarIcon: icon("🕒") }} />
      <Tabs.Screen name="more" options={{ title: tl("more"), tabBarIcon: icon("☰") }} />
    </Tabs>
  );
}
