import { Tabs } from "expo-router";
import { useTheme } from "@tredeva/app-kit";
import { useT } from "../../hooks/use-customer";

export default function TabsLayout() {
  const theme = useTheme();
  const { t } = useT();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.background },
        headerTintColor: theme.text,
        tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border },
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarLabelStyle: { fontSize: 13 },
        tabBarIconStyle: { display: "none" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("m.tabs.home") }} />
      <Tabs.Screen name="my-bookings" options={{ title: t("m.tabs.bookings") }} />
      <Tabs.Screen name="account" options={{ title: t("m.tabs.account") }} />
    </Tabs>
  );
}
