import { KeyboardAvoidingView, Platform, ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { PasswordForm } from "../components/password-form";
import { BigButton, H1 } from "../components/ui";
import { useT } from "../strings";

/** The forced first step after signing in with a temporary password (the web /temple-portal/change-password). */
export default function ChangePassword() {
  const theme = useTheme();
  const { tp, t } = useT();
  const { signOut } = useAuth();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: spacing.xl }} keyboardShouldPersistTaps="handled">
          <H1>{tp("password.title")}</H1>
          <Text style={{ color: theme.textMuted, fontSize: 16, marginBottom: spacing.lg }}>{tp("password.forcedLead")}</Text>
          <PasswordForm />
          <BigButton variant="secondary" label={t("auth.signOut")} onPress={() => void signOut()} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
