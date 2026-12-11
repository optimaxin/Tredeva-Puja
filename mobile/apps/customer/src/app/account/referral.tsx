import { useState } from "react";
import { Share, Text, View } from "react-native";
import { Body, Button, Card, ErrorState, Field, H2, Loading, Row, Screen } from "../../components/ui";
import { SuccessNote } from "../../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../../hooks/use-account";
import { errorMessage, useQuery } from "../../hooks/use-customer";
import { space, useDesign } from "../../lib/design";
import { isValidReferralCode, normalizeReferralCode } from "../../lib/validation-account";

/** Referral: my code + share text, my stats, and applying somebody else's code once. */
export default function Referral() {
  const api = useAccountApi();
  const { t } = useTA();
  const { c, type } = useDesign();
  const q = useQuery(() => api.rewards.referral(), [api]);
  const [notice, setNotice] = useState<string | null>(null);
  const [applied, setApplied] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const title = <ScreenTitle title={t("referral.pageTitle")} />;

  if (q.loading && !q.data) return <Screen>{title}<Loading label={t("referral.loading")} /></Screen>;
  if (!q.data) return <Screen>{title}<ErrorState message={`${t("referral.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} /></Screen>;
  const r = q.data;
  const valid = isValidReferralCode(code);

  async function share() {
    setNotice(null);
    try {
      // The system share sheet includes Copy on Android, so one button covers both of the web's copy and share buttons.
      await Share.share({ message: r.shareText });
    } catch {
      setNotice(t("referral.copyFailed"));
    }
  }
  async function apply() {
    setShown(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.rewards.applyReferral(normalizeReferralCode(code));
      setApplied(res.rewardPoints);
      q.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {title}
      <Body muted small>{t("referral.lead")}</Body>
      <Card>
        <Body small muted>{t("referral.yourCode")}</Body>
        <Text accessibilityLabel={r.code.split("").join(" ")} selectable style={[type("display"), { color: c.text, letterSpacing: 6, fontVariant: ["tabular-nums"] }]}>{r.code}</Text>
        <Body>{r.shareText}</Body>
        <Button title={t("ma.share.referral")} onPress={() => void share()} />
        <Body small muted>{t("ma.share.copyHint")}</Body>
        <SuccessNote message={notice} />
      </Card>

      <Card>
        <H2>{t("referral.stats.title")}</H2>
        <Row>
          <Stat label={t("referral.stats.total")} value={r.stats.total} />
          <Stat label={t("referral.stats.rewarded")} value={r.stats.rewarded} />
          <Stat label={t("referral.stats.points")} value={r.stats.pointsEarned} />
        </Row>
        <Body small muted>{t("referral.stats.note", { points: r.rewardPoints })}</Body>
      </Card>

      {applied !== null ? (
        <Card><SuccessNote message={t("referral.apply.applied", { points: applied })} /></Card>
      ) : r.referredByMe ? (
        <Card><Body>{t("referral.alreadyReferred")}</Body></Card>
      ) : (
        <Card style={{ gap: space.md }}>
          <H2>{t("referral.apply.title")}</H2>
          <Body small>{t("referral.apply.body")}</Body>
          <Field label={t("referral.apply.code")} value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" autoComplete="off" autoCorrect={false} maxLength={8} />
          {shown && !valid ? <Body small style={{ color: c.error }}>{t("referral.apply.problem")}</Body> : null}
          {error ? <ErrorState message={errorMessage(t, error)} /> : null}
          <Button title={busy ? t("referral.apply.applying") : t("referral.apply.apply")} busy={busy} onPress={() => void apply()} />
        </Card>
      )}
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <View style={{ flex: 1 }}>
      <Body small muted>{label}</Body>
      <Body bold>{String(value)}</Body>
    </View>
  );
}
