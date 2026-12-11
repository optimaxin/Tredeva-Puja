import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { Banner, BigButton, H1 } from "../components/ui";
import { useT } from "../strings";

/** A signed-in account that is not a temple portal account (or whose session could not be created). */
export default function NotTemple() {
  const theme = useTheme();
  const { t, tl } = useT();
  const { signOut } = useAuth();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ flex: 1, padding: spacing.xl, justifyContent: "center" }}>
        <H1>{tl("appName")}</H1>
        <Banner tone="error">{tl("notTemple")}</Banner>
        <BigButton label={t("auth.signOut")} onPress={() => void signOut()} />
      </View>
    </SafeAreaView>
  );
}
