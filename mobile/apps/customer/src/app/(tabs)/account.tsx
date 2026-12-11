import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import { useAuth, useI18n } from "@tredeva/app-kit";
import { Ionicons } from "@expo/vector-icons";
import { Text, View } from "react-native";
import { Badge, Body, Button, Card, Chip, ErrorState, Field, Group, H2, ListRow, Row, Screen } from "../../components/ui";
import { SuccessNote } from "../../components/account-ui";
import { useAccountApi, useTA } from "../../hooks/use-account";
import { DISPLAY_NAME_MAX } from "../../lib/types-account";
import { validateDisplayName } from "../../lib/validation-account";
import { EmailVerifyCard, PhoneVerifyCard } from "../../components/verify";
import { radius, space, useDesign, type TextSize } from "../../lib/design";
import { errorMessage, useApi } from "../../hooks/use-customer";
import { useEnablePush } from "../../hooks/use-push";
import { unregisterPush } from "../../lib/push";
import { GUEST_CONFIGURED, GUEST_EMAIL, GUEST_OFFERED, GUEST_PASSWORD } from "../../lib/guest";

export default function Account() {
  const { status, me, signOut, signInWithEmail, applyMe } = useAuth();
  const [guestBusy, setGuestBusy] = useState(false);
  const { setLocale } = useI18n();
  const { t, locale } = useTA();
  const accountApi = useAccountApi();
  const [name, setName] = useState<string | null>(null);
  const [nameError, setNameError] = useState<"required" | "tooLong" | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const api = useApi();
  const router = useRouter();
  const enablePush = useEnablePush();
  const { c, f, textSize, setTextSize, type } = useDesign();
  const [push, setPush] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function turnOnPush() {
    const r = await enablePush(true);
    setPush(r.kind === "registered" ? t("m.account.pushDone") : r.kind === "denied" ? t("m.account.pushDenied") : t("m.account.pushUnsupported"));
  }
  async function continueAsGuest() {
    setError(null);
    if (!GUEST_CONFIGURED) { setError(t("m.auth.guestMissing")); return; }
    setGuestBusy(true);
    try {
      await signInWithEmail(GUEST_EMAIL, GUEST_PASSWORD);
    } catch {
      setError(t("m.auth.err.invalid"));
    } finally {
      setGuestBusy(false);
    }
  }
  async function saveProfile() {
    if (!me) return;
    setSaved(null);
    setSaveError(null);
    const value = name ?? me.displayName ?? "";
    const problem = validateDisplayName(value);
    setNameError(problem);
    if (problem) return;
    setSaving(true);
    try {
      // Display name and the language preference are stored on the account, as on the web profile form.
      const updated = await accountApi.me.update({ displayName: value.trim(), locale: locale === "hi" ? "hi" : "en" });
      applyMe(updated);
      setName(null);
      setSaved(t("account.profile.saved"));
    } catch (e) {
      setSaveError(e);
    } finally {
      setSaving(false);
    }
  }
  async function logout() {
    await unregisterPush(api.notifications);
    await signOut();
  }
  function confirmDelete() {
    Alert.alert(t("m.account.deleteTitle"), t("m.account.deleteBody"), [
      { text: t("account.common.cancel"), style: "cancel" },
      {
        text: t("m.account.deleteConfirm"),
        style: "destructive",
        onPress: async () => {
          setDeleting(true);
          setError(null);
          try {
            await unregisterPush(api.notifications);
            await api.me.deleteAccount();
            await signOut();
          } catch (e) {
            // 404/405 until the backend DELETE /me slice lands (docs/PHASE11_CONTRACT.md gap #3).
            setError(`${t("m.account.deleteFailed")} (${errorMessage(t, e)})`);
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  }

  const signedIn = status === "authenticated";
  const who = me?.displayName ?? me?.email ?? "";
  return (
    <Screen>
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
            {signedIn && who ? <Text style={[type("title"), { color: c.action }]}>{who.trim().charAt(0).toUpperCase()}</Text> : <Ionicons name="person" size={26} color={c.action} />}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[type("subtitle"), { color: c.text, fontFamily: f.heading }]}>{signedIn ? who : t("m.account.guest")}</Text>
            <Body small muted>{signedIn ? (me?.displayName ? me?.email ?? "" : t("m.account.profile")) : t("m.account.guestBody")}</Body>
          </View>
        </View>
        {!signedIn ? (
          <View style={{ gap: space.sm }}>
            <Button title={t("m.auth.signUpCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signup" } })} />
            <Button variant="secondary" title={t("m.auth.signInCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signin" } })} />
            {GUEST_OFFERED ? <Button variant="secondary" title={t("m.auth.guest")} busy={guestBusy} onPress={() => void continueAsGuest()} /> : null}
            {error ? <Body small style={{ color: c.error }}>{error}</Body> : null}
          </View>
        ) : null}
      </Card>

      {signedIn ? <EmailVerifyCard /> : null}
      {signedIn ? <PhoneVerifyCard /> : null}

      {signedIn && me ? (
        <Card>
          <H2>{t("account.profile.title")}</H2>
          <Field label={`${t("account.profile.displayName")} *`} value={name ?? me.displayName ?? ""} onChangeText={(v) => { setName(v); setNameError(null); }} autoComplete="name" />
          <Body small muted>{t("account.profile.displayNameHint")}</Body>
          {nameError ? <Body small style={{ color: c.error }}>{t(`account.profile.errors.${nameError}`, { max: DISPLAY_NAME_MAX })}</Body> : null}
          <Body small muted>{t("account.profile.localeHint")}</Body>
          <View style={{ gap: space.xs }}>
            <Body small muted>{t("account.profile.email")}</Body>
            <Body>{me.email ?? t("account.common.none")}</Body>
            <Body small muted>{t("account.profile.phone")}</Body>
            <Row wrap>
              <Body>{me.phone ?? t("account.common.none")}</Body>
              {me.phoneVerified ? <Badge title={t("account.profile.phoneVerified")} tone="success" /> : null}
            </Row>
            <Body small muted>{t("account.profile.readOnlyHint")}</Body>
          </View>
          {saveError ? <ErrorState message={errorMessage(t, saveError)} /> : null}
          <SuccessNote message={saved} />
          <Button title={saving ? t("account.common.saving") : t("account.common.save")} busy={saving} onPress={() => void saveProfile()} />
        </Card>
      ) : null}

      {signedIn ? (
        <>
          <H2>{t("ma.account.activity")}</H2>
          <Group>
            <ListRow icon="calendar-outline" title={t("account.nav.bookings")} onPress={() => router.navigate("/my-bookings")} />
            <ListRow icon="location-outline" title={t("account.nav.addresses")} onPress={() => router.push("/addresses")} />
            <ListRow icon="people-outline" title={t("account.nav.family")} onPress={() => router.push("/account/family" as never)} />
            <ListRow icon="flower-outline" title={t("account.nav.offerings")} onPress={() => router.push("/account/offerings" as never)} />
            <ListRow icon="business-outline" title={t("account.nav.templeBookings")} onPress={() => router.push("/account/temple-bookings" as never)} />
          </Group>
          <H2>{t("ma.account.rewards")}</H2>
          <Group>
            <ListRow icon="star-outline" title={t("account.nav.loyalty")} onPress={() => router.push("/account/loyalty" as never)} />
            <ListRow icon="gift-outline" title={t("account.nav.referral")} onPress={() => router.push("/account/referral" as never)} />
            <ListRow icon="ribbon-outline" title={t("account.nav.subscription")} onPress={() => router.push("/account/subscription" as never)} />
          </Group>
        </>
      ) : null}

      <H2>{t("m.account.preferences")}</H2>
      <Card>
        <Body bold>{t("m.account.language")}</Body>
        <Row wrap>
          <Chip title="हिन्दी" selected={locale === "hi"} onPress={() => setLocale("hi")} />
          <Chip title="English" selected={locale === "en"} onPress={() => setLocale("en")} />
        </Row>
        <View style={{ height: space.xs }} />
        <Body bold>{t("m.account.textSize")}</Body>
        <Row wrap>
          {(["normal", "large", "xlarge"] as TextSize[]).map((sz) => (
            <Chip key={sz} title={t(sz === "normal" ? "m.account.sizeNormal" : sz === "large" ? "m.account.sizeLarge" : "m.account.sizeXLarge")} selected={textSize === sz} onPress={() => setTextSize(sz)} />
          ))}
        </Row>
        <View style={{ backgroundColor: c.tint, borderRadius: radius.button, padding: space.md }}>
          <Text style={[type("body"), { color: c.text }]}>{t("m.account.sizeSample")}</Text>
        </View>
      </Card>

      {signedIn ? (
        <>
          <Group>
            <ListRow icon="notifications-outline" title={t("notifications.title")} onPress={() => router.push("/notifications")} />
            <ListRow icon="phone-portrait-outline" title={t("m.account.pushOn")} onPress={() => void turnOnPush()} />
          </Group>
          {push ? <Body small muted>{push}</Body> : null}

          <H2>{t("m.account.privacy")}</H2>
          <Group>
            <ListRow icon="log-out-outline" title={t("account.profile.signOut")} onPress={() => void logout()} />
            <ListRow icon="trash-outline" title={t("m.account.delete")} danger onPress={confirmDelete} />
          </Group>
          <Body small muted>{t("m.account.deleteNote")}</Body>
          {deleting ? <Body small muted>…</Body> : null}
          {error ? <Body small style={{ color: c.error }}>{error}</Body> : null}
        </>
      ) : null}
    </Screen>
  );
}
