import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import { useAuth, useI18n } from "@tredeva/app-kit";
import { Body, Button, Card, H1, Row, Screen } from "../../components/ui";
import { errorMessage, useApi, useT } from "../../hooks/use-customer";
import { useEnablePush } from "../../hooks/use-push";
import { unregisterPush } from "../../lib/push";

export default function Account() {
  const { status, me, signOut } = useAuth();
  const { setLocale } = useI18n();
  const { t, locale } = useT();
  const api = useApi();
  const router = useRouter();
  const enablePush = useEnablePush();
  const [push, setPush] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function turnOnPush() {
    const r = await enablePush(true);
    setPush(r.kind === "registered" ? t("m.account.pushDone") : r.kind === "denied" ? t("m.account.pushDenied") : t("m.account.pushUnsupported"));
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

  return (
    <Screen>
      <H1>{t("m.tabs.account")}</H1>
      <Card>
        <Body small muted>{t("m.account.language")}</Body>
        <Row>
          <Button variant={locale === "en" ? "primary" : "secondary"} title="English" onPress={() => setLocale("en")} />
          <Button variant={locale === "hi" ? "primary" : "secondary"} title="हिन्दी" onPress={() => setLocale("hi")} />
        </Row>
      </Card>
      {status !== "authenticated" ? (
        <Button title={t("m.account.signIn")} onPress={() => router.push("/sign-in")} />
      ) : (
        <>
          <Card>
            <Body bold>{me?.displayName ?? me?.email ?? ""}</Body>
            {me?.email ? <Body small muted>{me.email}</Body> : null}
          </Card>
          <Button variant="secondary" title={t("notifications.title")} onPress={() => router.push("/notifications")} />
          <Card>
            <Body bold>{t("m.account.notifications")}</Body>
            <Button variant="secondary" title={t("m.account.pushOn")} onPress={() => void turnOnPush()} />
            {push ? <Body small muted>{push}</Body> : null}
          </Card>
          <Button variant="secondary" title={t("account.profile.signOut")} onPress={() => void logout()} />
          <Button variant="danger" title={t("m.account.delete")} busy={deleting} onPress={confirmDelete} />
          {error ? <Body small>{error}</Body> : null}
        </>
      )}
    </Screen>
  );
}
