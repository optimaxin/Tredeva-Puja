import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { isApiError, radii, spacing, touchTarget, touchTargetLarge } from "@tredeva/shared";
import { appConfig } from "./providers";
import { useAuth } from "./auth";
import { useI18n } from "./i18n";
import { useTheme } from "./theme";

/** Foundation screen both apps show until their slices land: proves theme, i18n, API config and auth wiring. */
export function FoundationScreen({ appLabel, onSignIn, large }: { appLabel: string; onSignIn: () => void; large?: boolean }) {
  const theme = useTheme();
  const { t, locale, setLocale } = useI18n();
  const { status, me, signOut, unconfigured } = useAuth();
  const target = large ? touchTargetLarge : touchTarget;
  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
        {t("meta.siteName")}
      </Text>
      <Text style={{ color: theme.accent, fontSize: 16, marginBottom: spacing.lg }}>{appLabel}</Text>
      <Text style={{ color: theme.textMuted, marginBottom: spacing.sm }}>API: {appConfig.apiUrl}</Text>
      <Text style={{ color: theme.textMuted, marginBottom: spacing.xl }}>
        {unconfigured ? "Firebase: not configured" : `Session: ${status}${me ? ` (${me.roles.join(", ")})` : ""}`}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => setLocale(locale === "hi" ? "en" : "hi")}
        style={[styles.button, { minHeight: target, borderColor: theme.border }]}
      >
        <Text style={{ color: theme.text }}>{locale === "hi" ? "English" : "हिन्दी"}</Text>
      </Pressable>
      {status === "authenticated" ? (
        <Pressable accessibilityRole="button" onPress={() => void signOut()} style={[styles.button, { minHeight: target, borderColor: theme.border }]}>
          <Text style={{ color: theme.text }}>Sign out</Text>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={onSignIn}
          disabled={unconfigured}
          style={[styles.button, { minHeight: target, backgroundColor: theme.primary, opacity: unconfigured ? 0.5 : 1 }]}
        >
          <Text style={{ color: theme.onPrimary, fontWeight: "600" }}>Sign in</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Email + password sign-in. Pandit accounts are admin-created with a temporary password; phone OTP is a later slice. */
export function SignInScreen({ onDone, large }: { onDone: () => void; large?: boolean }) {
  const theme = useTheme();
  const { signInWithEmail } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = large ? touchTargetLarge : touchTarget;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await signInWithEmail(email, password);
      onDone();
    } catch (e) {
      setError(isApiError(e) ? e.code : e instanceof Error ? e.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }
  const field = [styles.input, { minHeight: target, color: theme.text, borderColor: theme.border, backgroundColor: theme.surface }];
  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <TextInput accessibilityLabel="Email" autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor={theme.textMuted} style={field} />
      <TextInput accessibilityLabel="Password" secureTextEntry autoComplete="password" value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor={theme.textMuted} style={field} />
      {error ? <Text accessibilityRole="alert" style={{ color: theme.danger, marginBottom: spacing.md }}>{error}</Text> : null}
      <Pressable accessibilityRole="button" onPress={() => void submit()} disabled={busy || !email || !password} style={[styles.button, { minHeight: target, backgroundColor: theme.primary, opacity: busy || !email || !password ? 0.5 : 1 }]}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: "600" }}>Sign in</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: spacing.xl, justifyContent: "center" },
  title: { fontSize: 34, fontWeight: "600", marginBottom: spacing.xs },
  button: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl, marginBottom: spacing.md },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.lg, marginBottom: spacing.md },
});
