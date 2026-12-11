import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Switch, Text, View } from "react-native";
import { isApiError, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type JobSummary, type PanditApplication } from "../../api";
import { ApplicationOverview, NoProfileCard } from "../../components/application-status";
import { OfferCard, formatWhen, pujaName } from "../../components/offer-card";
import { Banner, BigButton, Body, Card, H2, Pill, Screen } from "../../components/ui";
import { errorKey } from "../../lib/error-keys";
import { useOffers } from "../../state/offers";
import { useStrings, type StringKey } from "../../strings";

export default function Home() {
  const theme = useTheme();
  const router = useRouter();
  const { t, locale } = useStrings();
  const { send, me } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const { offers, showAlert, refresh: refreshOffers } = useOffers();
  const [app, setApp] = useState<PanditApplication | null | undefined>(undefined);
  const [online, setOnline] = useState<boolean | null>(null);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      // The application (status, onboarding) is optional: a pandit account without one sees the "apply" card.
      const application = await api.getApplication().then(
        (x) => x,
        (e) => (isApiError(e) && e.code === "APPLICATION_NOT_FOUND" ? null : Promise.reject(e)),
      );
      setApp(application);
      const [a, j] = await Promise.all([api.availability(), api.jobs("today"), refreshOffers()]);
      setOnline(a.isOnline);
      setJobs(j.items);
      setError(null);
    } catch (e) {
      setError(errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined));
    } finally {
      setRefreshing(false);
    }
  }, [api, refreshOffers]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api.setOnline(next);
      setOnline(next);
    } catch (e) {
      setError(errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen onRefresh={() => void load()} refreshing={refreshing}>
      {error ? <Banner tone="error">{t(error as StringKey)}</Banner> : null}
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flex: 1, paddingRight: spacing.md }}>
            <Text style={{ color: online ? "#166534" : theme.textMuted, fontSize: 26, fontWeight: "700" }}>{online ? t("online") : t("offline")}</Text>
            <Body muted>{app !== undefined && app?.status !== "approved" ? t("notApprovedYet") : t("onlineHint")}</Body>
          </View>
          <Switch
            accessibilityLabel={online ? t("goOffline") : t("goOnline")}
            value={!!online}
            disabled={busy || online === null || (app !== undefined && app?.status !== "approved")}
            onValueChange={(v) => void toggle(v)}
            style={{ transform: [{ scaleX: 1.4 }, { scaleY: 1.4 }] }}
          />
        </View>
      </Card>

      {app === null ? <NoProfileCard /> : null}
      {app && app.status !== "approved" ? <ApplicationOverview app={app} mustChangePassword={me?.mustChangePassword ?? false} /> : null}

      <H2>{t("offers")}</H2>
      {offers.length === 0 ? <Body muted>{t("noOffers")}</Body> : null}
      {offers.map((o) => (
        <OfferCard key={o.id} offer={o}>
          <View style={{ marginTop: spacing.md }}>
            <BigButton label={t("accept")} onPress={() => showAlert(o)} />
          </View>
        </OfferCard>
      ))}

      <H2>{t("todayJobs")}</H2>
      {jobs.length === 0 ? <Body muted>{t("noJobsToday")}</Body> : null}
      {jobs.map((j) => (
        <Card key={j.bookingId}>
          <Text style={{ color: theme.text, fontSize: 21, fontWeight: "700" }}>{pujaName(j.puja, locale)}</Text>
          <Body muted>
            {formatWhen(j.scheduledFor, locale)} · {j.city}
          </Body>
          <View style={{ marginVertical: spacing.sm }}>
            <Pill>{j.customerFirstName}</Pill>
          </View>
          <BigButton variant="secondary" label={t("jobDetails")} onPress={() => router.push({ pathname: "/job/[bookingId]", params: { bookingId: j.bookingId } })} />
        </Card>
      ))}
    </Screen>
  );
}
