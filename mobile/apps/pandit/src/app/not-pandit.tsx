import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { Banner, BigButton, H1 } from "../components/ui";
import { useStrings } from "../strings";

export default function NotPandit() {
  const theme = useTheme();
  const { t } = useStrings();
  const { signOut } = useAuth();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ flex: 1, padding: spacing.xl, justifyContent: "center" }}>
        <H1>{t("appName")}</H1>
        <Banner tone="error">{t("notPandit")}</Banner>
        <BigButton label={t("signOut")} onPress={() => void signOut()} />
      </View>
    </SafeAreaView>
  );
}
