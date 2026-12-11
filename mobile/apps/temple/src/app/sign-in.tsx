import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { isApiError, spacing } from "@tredeva/shared";
import { useAuth, useI18n, useTheme } from "@tredeva/app-kit";
import { Banner, BigButton, Field, H1 } from "../components/ui";
import { EMAIL_PATTERN, mapAuthError } from "../lib/errors";
import { useT } from "../strings";

/**
 * Temple portal login: email + password only, for the login an administrator issued to the temple. There is no sign-up
 * and no other method here (the web page is the same). After Firebase accepts the password, POST /auth/session must also
 * accept it (an email with no account here gets 403): the Gate then shows the "not a temple account" page.
 */
export default function SignIn() {
  const theme = useTheme();
  const { t, tl, err } = useT();
  const { locale, setLocale } = useI18n();
  const { signInWithEmail, unconfigured } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const found: { email?: string; password?: string } = {};
    if (!EMAIL_PATTERN.test(email.trim())) found.email = t("auth.errors.emailInvalid");
    if (!password) found.password = t("auth.signInPage.password.required");
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await signInWithEmail(email, password);
      // The Gate in the root layout moves on once the session is exchanged.
    } catch (e) {
      setError(isApiError(e) ? err(e) : t(`auth.errors.${mapAuthError(e)}`));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: spacing.xl, justifyContent: "center" }} keyboardShouldPersistTaps="handled">
          <H1>{t("auth.templeSignIn.title")}</H1>
          <Text style={{ color: theme.textMuted, fontSize: 16, marginBottom: spacing.xl }}>{t("auth.templeSignIn.lead")}</Text>
          {unconfigured ? <Banner tone="error">{tl("unconfigured")}</Banner> : null}
          <Field label={t("auth.signInPage.email.label")} value={email} onChangeText={setEmail} error={errors.email} keyboardType="email-address" autoComplete="email" />
          <Field label={t("auth.signInPage.password.label")} value={password} onChangeText={setPassword} error={errors.password} secure autoComplete="password" />
          {error ? <Banner tone="error">{error}</Banner> : null}
          <BigButton label={busy ? t("auth.signInPage.working") : t("auth.signInPage.password.submit")} busy={busy} disabled={unconfigured} onPress={() => void submit()} />
          <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center", marginVertical: spacing.md }}>{t("auth.templeSignIn.noAccount")}</Text>
          <View>
            <BigButton variant="secondary" label={locale === "hi" ? "English" : "हिन्दी"} onPress={() => setLocale(locale === "hi" ? "en" : "hi")} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
