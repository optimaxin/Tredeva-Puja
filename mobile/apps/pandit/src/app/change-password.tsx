import { useState } from "react";
import { KeyboardAvoidingView, Platform, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { isApiError, radii, spacing, touchTargetLarge } from "@tredeva/shared";
import { useAuth, useChangePassword, useTheme } from "@tredeva/app-kit";
import { Banner, BigButton, H1 } from "../components/ui";
import { useStrings } from "../strings";

export default function ChangePassword() {
  const theme = useTheme();
  const { t } = useStrings();
  const { signOut } = useAuth();
  const change = useChangePassword();
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (pw.length < 8) return setError(t("passwordShort"));
    if (pw !== again) return setError(t("passwordMismatch"));
    setBusy(true);
    setError(null);
    try {
      await change(pw); // the Gate moves on once the server flag is cleared
    } catch (e) {
      const code = (e as { code?: string }).code ?? "";
      setError(code.includes("requires-recent-login") ? t("passwordRecentLogin") : isApiError(e) && e.status === 0 ? t("errNetwork") : t("errGeneric"));
    } finally {
      setBusy(false);
    }
  }
  const field = { minHeight: touchTargetLarge, fontSize: 19, color: theme.text, borderColor: theme.border, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.lg, marginBottom: spacing.md, backgroundColor: theme.surface } as const;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, padding: spacing.xl, justifyContent: "center" }}>
        <H1>{t("changePasswordTitle")}</H1>
        <Text style={{ color: theme.textMuted, fontSize: 17, marginBottom: spacing.xl }}>{t("changePasswordHint")}</Text>
        <TextInput accessibilityLabel={t("newPassword")} placeholder={t("newPassword")} placeholderTextColor={theme.textMuted} secureTextEntry autoComplete="new-password" value={pw} onChangeText={setPw} style={field} />
        <TextInput accessibilityLabel={t("repeatPassword")} placeholder={t("repeatPassword")} placeholderTextColor={theme.textMuted} secureTextEntry autoComplete="new-password" value={again} onChangeText={setAgain} style={field} />
        {error ? <Banner tone="error">{error}</Banner> : null}
        <BigButton label={t("savePassword")} busy={busy} onPress={() => void submit()} />
        <BigButton variant="secondary" label={t("signOut")} onPress={() => void signOut()} />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
