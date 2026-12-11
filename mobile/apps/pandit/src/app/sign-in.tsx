import { useState } from "react";
import { KeyboardAvoidingView, Platform, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { radii, spacing, touchTargetLarge } from "@tredeva/shared";
import { useAuth, useI18n, useTheme } from "@tredeva/app-kit";
import { Banner, BigButton, H1 } from "../components/ui";
import { useCat } from "../hooks/use-cat";
import { mapAuthError } from "../lib/portal/auth-errors";
import { useStrings } from "../strings";

export default function SignIn() {
  const theme = useTheme();
  const { t } = useStrings();
  const { c } = useCat();
  const { locale, setLocale } = useI18n();
  const { signInWithEmail, unconfigured } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await signInWithEmail(email, password);
      // The Gate in the root layout moves on once the session is exchanged.
    } catch (e) {
      // Same Firebase-code -> message mapping as the web sign-in (auth.errors.*).
      setError(c(`auth.errors.${mapAuthError(e)}`));
    } finally {
      setBusy(false);
    }
  }
  const field = {
    minHeight: touchTargetLarge,
    fontSize: 19,
    color: theme.text,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
    backgroundColor: theme.surface,
  } as const;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, padding: spacing.xl, justifyContent: "center" }}>
        <H1>{t("appName")}</H1>
        <Text style={{ color: theme.textMuted, fontSize: 17, marginBottom: spacing.xl }}>{t("signInHint")}</Text>
        {unconfigured ? <Banner tone="error">{t("unconfigured")}</Banner> : null}
        <TextInput accessibilityLabel={t("email")} placeholder={t("email")} placeholderTextColor={theme.textMuted} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" value={email} onChangeText={setEmail} style={field} />
        <TextInput accessibilityLabel={t("password")} placeholder={t("password")} placeholderTextColor={theme.textMuted} secureTextEntry autoComplete="password" value={password} onChangeText={setPassword} style={field} />
        {error ? <Banner tone="error">{error}</Banner> : null}
        <BigButton label={t("signIn")} busy={busy} disabled={!email || !password || unconfigured} onPress={() => void submit()} />
        <View style={{ marginTop: spacing.md }}>
          <BigButton variant="secondary" label={locale === "hi" ? "English" : "हिन्दी"} onPress={() => setLocale(locale === "hi" ? "en" : "hi")} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
