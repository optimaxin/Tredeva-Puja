import { Tabs } from "expo-router";
import { Text, type ColorValue } from "react-native";
import { touchTargetLarge } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { BackgroundSync } from "../../components/background-sync";
import { useOffers } from "../../state/offers";
import { useStrings } from "../../strings";

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 24 }}>{glyph}</Text>;

export default function TabsLayout() {
  const theme = useTheme();
  const { t } = useStrings();
  const { offers } = useOffers();
  return (
    <>
      <BackgroundSync />
      <Tabs
        screenOptions={{
          headerStyle: { backgroundColor: theme.background },
          headerTintColor: theme.text,
          headerTitleStyle: { fontSize: 22, fontWeight: "700" },
          tabBarActiveTintColor: theme.accent,
          tabBarInactiveTintColor: theme.textMuted,
          tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border, minHeight: touchTargetLarge + 12 },
          tabBarLabelStyle: { fontSize: 14, fontWeight: "600" },
        }}
      >
        <Tabs.Screen name="index" options={{ title: t("tabHome"), tabBarIcon: icon("🏠"), tabBarBadge: offers.length > 0 ? offers.length : undefined }} />
        <Tabs.Screen name="jobs" options={{ title: t("tabJobs"), tabBarIcon: icon("🪔") }} />
        <Tabs.Screen name="earnings" options={{ title: t("tabEarnings"), tabBarIcon: icon("₹") }} />
        <Tabs.Screen name="account" options={{ title: t("tabAccount"), tabBarIcon: icon("👤") }} />
      </Tabs>
    </>
  );
}
