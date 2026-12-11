import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Text, View } from "react-native";
import { useAuth } from "@tredeva/app-kit";
import { Body, Button, Card, TextButton } from "./ui";
import { useT } from "../hooks/use-customer";
import { space, useDesign } from "../lib/design";

/** Email confirmation card: shown until the Firebase account's email is confirmed. */
export function EmailVerifyCard() {
  const { emailVerified, refreshSession, resendVerification } = useAuth();
  const { t } = useT();
  const { c, type } = useDesign();
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  if (emailVerified) return null;

  async function check() {
    setBusy(true);
    setMsg(null);
    try {
      await refreshSession();
    } finally {
      setBusy(false);
    }
    // refreshSession updates `emailVerified`; if the card is still mounted it was not confirmed.
    setMsg({ text: t("m.auth.verifyPending"), ok: false });
  }
  async function resend() {
    setMsg(null);
    try {
      await resendVerification();
      setMsg({ text: t("m.auth.verifySent"), ok: true });
    } catch {
      setMsg({ text: t("m.auth.err.generic"), ok: false });
    }
  }
  return (
    <Card>
      <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
        <Ionicons name="mail-unread-outline" size={22} color={c.gold} />
        <Text style={[type("subtitle"), { color: c.text, flex: 1 }]}>{t("m.auth.verifyTitle")}</Text>
      </View>
      <Body small muted>{t("m.auth.verifyBody")}</Body>
      <Button variant="secondary" title={t("m.auth.verifyDone")} busy={busy} onPress={() => void check()} />
      <TextButton title={t("m.auth.verifyResend")} onPress={() => void resend()} />
      {msg ? <Body small style={{ color: msg.ok ? c.success : c.textSecondary }}>{msg.text}</Body> : null}
    </Card>
  );
}

/** Phone verification notice: bookings need a verified mobile number (backend PHONE_NOT_VERIFIED). */
export function PhoneVerifyCard() {
  const { me } = useAuth();
  const { t } = useT();
  const { c, type } = useDesign();
  if (!me || me.phoneVerified) return null;
  return (
    <Card>
      <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
        <Ionicons name="call-outline" size={22} color={c.gold} />
        <Text style={[type("subtitle"), { color: c.text, flex: 1 }]}>{t("m.auth.phoneTitle")}</Text>
      </View>
      <Body small muted>{t("m.auth.phoneBody")}</Body>
      <Body small muted>{t("m.auth.phoneSoon")}</Body>
    </Card>
  );
}
