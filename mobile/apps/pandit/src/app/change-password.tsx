import { KeyboardAvoidingView, Platform, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { PasswordForm } from "../components/password-form";
import { H1 } from "../components/ui";
import { useCat } from "../hooks/use-cat";

/** Forced screen: an admin-issued temporary password must be replaced before anything else (the Gate moves on afterwards). */
export default function ChangePassword() {
  const theme = useTheme();
  const { c } = useCat();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: spacing.xl, justifyContent: "center", flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <H1>{c("pandit.password.title")}</H1>
          <PasswordForm forced />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
