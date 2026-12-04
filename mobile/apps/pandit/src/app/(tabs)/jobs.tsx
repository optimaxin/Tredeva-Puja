import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { isApiError, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type JobScope, type JobSummary } from "../../api";
import { formatWhen, pujaName } from "../../components/offer-card";
import { Banner, BigButton, Body, Card, Loading, Pill, Screen } from "../../components/ui";
import { errorKey } from "../../lib/error-keys";
import { useStrings, type StringKey } from "../../strings";

export default function Jobs() {
  const theme = useTheme();
  const router = useRouter();
  const { t, locale } = useStrings();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [scope, setScope] = useState<JobScope>("upcoming");
  const [items, setItems] = useState<JobSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (more = false) => {
      setLoading(true);
      try {
        const res = await api.jobs(scope, more ? cursor : null);
        setItems((cur) => (more ? [...cur, ...res.items] : res.items));
        setCursor(res.nextCursor);
        setError(null);
      } catch (e) {
        setError(errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined));
      } finally {
        setLoading(false);
      }
    },
    [api, scope, cursor],
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(false), [scope]);

  const scopes: { id: JobScope; key: StringKey }[] = [
    { id: "upcoming", key: "upcoming" },
    { id: "today", key: "todayJobs" },
    { id: "past", key: "past" },
  ];
  return (
    <Screen onRefresh={() => void load(false)} refreshing={loading}>
      <View style={{ flexDirection: "row", gap: spacing.sm, marginBottom: spacing.md, flexWrap: "wrap" }}>
        {scopes.map((s) => (
          <View key={s.id} style={{ flexGrow: 1 }}>
            <BigButton variant={scope === s.id ? "primary" : "secondary"} label={t(s.key)} onPress={() => setScope(s.id)} />
          </View>
        ))}
      </View>
      {error ? <Banner tone="error">{t(error as StringKey)}</Banner> : null}
      {loading && items.length === 0 ? <Loading label={t("loading")} /> : null}
      {!loading && items.length === 0 && !error ? <Body muted>{t("noJobs")}</Body> : null}
      {items.map((j) => (
        <Card key={j.bookingId}>
          <Text style={{ color: theme.text, fontSize: 21, fontWeight: "700" }}>{pujaName(j.puja, locale)}</Text>
          <Body muted>
            {formatWhen(j.scheduledFor, locale)} · {j.city}
          </Body>
          <View style={{ marginVertical: spacing.sm, flexDirection: "row", gap: spacing.sm }}>
            <Pill>{j.customerFirstName}</Pill>
            <Pill tone={j.status === "completed" || j.status === "reviewed" ? "ok" : "info"}>{j.code}</Pill>
          </View>
          <BigButton variant="secondary" label={t("jobDetails")} onPress={() => router.push({ pathname: "/job/[bookingId]", params: { bookingId: j.bookingId } })} />
        </Card>
      ))}
      {cursor ? <BigButton variant="secondary" label={t("loadMore")} busy={loading} onPress={() => void load(true)} /> : null}
    </Screen>
  );
}
