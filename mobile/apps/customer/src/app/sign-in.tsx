import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@tredeva/app-kit";
import type { Me } from "@tredeva/shared";
import { Body, Button, Field, Mandala, TextButton } from "../components/ui";
import { useT } from "../hooks/use-customer";
import { hero, radius, space, useDesign } from "../lib/design";
import { GUEST_CONFIGURED, GUEST_EMAIL, GUEST_OFFERED, GUEST_PASSWORD } from "../lib/guest";

type Mode = "signin" | "signup";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** At least 8 characters with a letter and a number. */
const strongPassword = (p: string) => p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);

/** Firebase error code -> a plain sentence. Unknown codes fall back to a generic message, never a raw code. */
function authError(e: unknown, t: (k: string) => string): string {
  const code = (e as { code?: string })?.code ?? "";
  if (code.includes("email-already-in-use")) return t("m.auth.err.exists");
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) return t("m.auth.err.invalid");
  if (code.includes("weak-password")) return t("m.auth.err.weak");
  if (code.includes("invalid-email")) return t("m.auth.err.email");
  if (code.includes("network")) return t("m.auth.err.network");
  if (code.includes("operation-not-allowed") || code.includes("configuration-not-found")) return t("m.auth.err.disabled");
  if (code.includes("too-many-requests")) return t("m.auth.err.tooMany");
  if (code.includes("user-disabled")) return t("m.auth.err.userDisabled");
  // Unknown failure: log it, and outside production show the real code so setup problems are diagnosable.
  console.warn("[auth]", code || e);
  const detail = process.env.EXPO_PUBLIC_APP_ENV !== "production" ? ` (${code || (e instanceof Error ? e.message : "unknown")})` : "";
  return t("m.auth.err.generic") + detail;
}

export default function SignIn() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();
  const { t } = useT();
  const { c, f, type } = useDesign();
  const { signInWithEmail, signUpWithEmail, sendPasswordReset, send, applyMe, unconfigured, status, refreshSession } = useAuth();
  // After Firebase accepts the credentials we wait for the server session before closing: "signed in" means both.
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<Mode>(params.mode === "signup" ? "signup" : "signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const signup = mode === "signup";

  /** First problem with the form, as a sentence; null when it can be submitted. */
  function problem(): string | null {
    if (unconfigured) return t("m.signin.unconfigured");
    if (signup && name.trim().length < 2) return t("m.auth.needName");
    if (!EMAIL_RE.test(email.trim())) return t("m.auth.err.email");
    if (signup && !strongPassword(password)) return t("m.auth.err.weak");
    if (!signup && !password) return t("m.auth.needPassword");
    return null;
  }

  async function submit() {
    const bad = problem();
    if (bad) { setError(bad); setInfo(null); return; }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (signup) {
        await signUpWithEmail(email, password, name);
        // The session exchange runs on sign-in; set the display name on the server profile too, best effort.
        try {
          const me = await send<Me>("PATCH", "/me", { displayName: name.trim() });
          applyMe(me);
        } catch { /* the Firebase profile name is already set; the profile can be edited later */ }
      } else {
        await signInWithEmail(email, password);
      }
      setPending(true);
    } catch (e) {
      setError(authError(e, t));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!pending) return;
    if (status === "authenticated") { setPending(false); setBusy(false); router.back(); }
    else if (status === "error") { setPending(false); setBusy(false); setError(t("m.auth.err.session")); }
    else if (status === "forbidden") { setPending(false); setBusy(false); setError(t("m.auth.err.forbidden")); }
  }, [pending, status, router, t]);

  async function guest() {
    setError(null);
    setInfo(null);
    if (!GUEST_CONFIGURED) { setError(t("m.auth.guestMissing")); return; }
    setBusy(true);
    try {
      await signInWithEmail(GUEST_EMAIL, GUEST_PASSWORD);
      setPending(true);
    } catch (e) {
      setError(authError(e, t));
      setBusy(false);
    }
  }

  async function forgot() {
    setError(null);
    setInfo(null);
    if (!email.trim()) { setError(t("m.auth.needEmail")); return; }
    try {
      await sendPasswordReset(email);
      setInfo(t("m.auth.resetSent"));
    } catch (e) {
      setError(authError(e, t));
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <LinearGradient colors={hero.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderBottomLeftRadius: radius.sheet, borderBottomRightRadius: radius.sheet, overflow: "hidden" }}>
          <Mandala size={220} color={hero.gold} style={{ position: "absolute", right: -60, top: -20 }} />
          <SafeAreaView edges={["top"]}>
            <View style={{ padding: space.lg, paddingBottom: space.xl, gap: space.sm }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                  <Ionicons name="flame" size={22} color={hero.gold} />
                  <Text style={{ color: hero.text, fontFamily: f.heading, fontSize: 22, lineHeight: 40 }}>Tredeva Puja</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.back()} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="close" size={26} color={hero.text} />
                </Pressable>
              </View>
              <Text accessibilityRole="header" style={[type("display"), { color: hero.text }]}>{t(signup ? "m.auth.signUpTitle" : "m.auth.signInTitle")}</Text>
              <Text style={[type("body"), { color: hero.muted }]}>{t(signup ? "m.auth.signUpLead" : "m.auth.signInLead")}</Text>
            </View>
          </SafeAreaView>
        </LinearGradient>

        <View style={{ padding: space.lg, gap: space.md }}>
          {/* Two clear modes, one tap apart. */}
          <View style={{ flexDirection: "row", backgroundColor: c.tint, borderRadius: radius.button, padding: 4 }}>
            {(["signin", "signup"] as Mode[]).map((m) => (
              <Pressable key={m} accessibilityRole="tab" accessibilityState={{ selected: mode === m }} onPress={() => { setMode(m); setError(null); setInfo(null); }}
                style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.button - 2, backgroundColor: mode === m ? c.card : "transparent", borderWidth: mode === m ? 1 : 0, borderColor: c.line }}>
                <Text style={[type("label"), { color: mode === m ? c.action : c.textSecondary }]}>{t(m === "signin" ? "m.auth.signInCta" : "m.auth.signUpCta")}</Text>
              </Pressable>
            ))}
          </View>

          {unconfigured ? <Body style={{ color: c.error }}>{t("m.signin.unconfigured")}</Body> : null}

          {signup ? <Field label={t("m.auth.name")} value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" /> : null}
          <Field label={t("m.auth.email")} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
          <View style={{ gap: space.xs }}>
            <Field label={t("m.auth.password")} value={password} onChangeText={setPassword} secureTextEntry={!show} autoCapitalize="none" autoComplete={signup ? "new-password" : "current-password"} textContentType={signup ? "newPassword" : "password"} />
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              {signup ? <Body small style={{ color: password && !strongPassword(password) ? c.error : c.textMuted }}>{t("m.auth.passwordHint")}</Body> : <TextButton title={t("m.auth.forgot")} onPress={() => void forgot()} />}
              <TextButton title={t(show ? "m.auth.hide" : "m.auth.show")} onPress={() => setShow((v) => !v)} />
            </View>
          </View>

          {error ? (
            <View accessibilityRole="alert" style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start" }}>
              <Ionicons name="alert-circle" size={20} color={c.error} />
              <Text style={[type("body"), { color: c.error, flex: 1 }]}>{error}</Text>
            </View>
          ) : null}
          {status === "error" && !pending && !busy ? <TextButton title={t("account.common.retry")} onPress={() => void refreshSession()} /> : null}
          {info ? (
            <View style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start" }}>
              <Ionicons name="checkmark-circle" size={20} color={c.success} />
              <Text style={[type("body"), { color: c.success, flex: 1 }]}>{info}</Text>
            </View>
          ) : null}

          <Button title={t(signup ? "m.auth.signUpCta" : "m.auth.signInCta")} busy={busy} onPress={() => void submit()} />
          {signup ? <Body small muted style={{ textAlign: "center" }}>{t("m.auth.consent")}</Body> : null}

          {GUEST_OFFERED ? (
            <View style={{ gap: space.xs, paddingTop: space.sm }}>
              <Button variant="secondary" title={t("m.auth.guest")} busy={busy} onPress={() => void guest()} />
              <Body small muted style={{ textAlign: "center" }}>{t("m.auth.guestNote")}</Body>
            </View>
          ) : null}

          <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: space.xs }}>
            <Body muted>{t(signup ? "m.auth.haveAccount" : "m.auth.noAccount")}</Body>
            <TextButton title={t(signup ? "m.auth.signInCta" : "m.auth.signUpCta")} onPress={() => { setMode(signup ? "signin" : "signup"); setError(null); setInfo(null); }} />
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
