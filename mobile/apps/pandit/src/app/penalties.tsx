import { Stack } from "expo-router";
import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi } from "../api";
import { Banner, BigButton, Body, Card, Loading, Pill, Screen } from "../components/ui";
import { useCat } from "../hooks/use-cat";
import { usePaged } from "../hooks/use-paged";
import { formatPaise } from "../lib/money";
import { formatDateTime } from "../lib/portal/format";

/** /pandit/penalties: warnings and penalties with the reason. Never who proposed or approved them (web has no appeal form: it points to support). */
export default function PenaltiesScreen() {
  const { c, err, locale } = useCat();
  const theme = useTheme();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const fetchPage = useCallback((cursor: string | null) => api.penalties(cursor), [api]);
  const list = usePaged(fetchPage);
  return (
    <Screen onRefresh={() => void list.reload()} refreshing={list.loading && list.items.length > 0}>
      <Stack.Screen options={{ title: c("panditPenalties.title") }} />
      <Body muted>{c("panditPenalties.lead")}</Body>
      {list.error ? <Banner tone="error">{err(list.error)}</Banner> : null}
      {list.loading && list.items.length === 0 ? <Loading label={c("pandit.loading")} /> : null}
      {!list.loading && list.items.length === 0 && !list.error ? <Body muted>{c("panditPenalties.empty")}</Body> : null}
      {list.items.map((p) => (
        <Card key={p.id}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: spacing.sm }}>
            <Text style={{ color: theme.text, fontSize: 19, fontWeight: "700" }}>
              {c(`panditPenalties.kind.${p.kind}`)} · {c("panditPenalties.step", { step: p.step })}
            </Text>
            <Pill tone={p.kind === "warning" ? "warn" : "error"}>{formatDateTime(p.decidedAt, locale)}</Pill>
          </View>
          <Body style={{ marginTop: spacing.sm }}>{p.reason}</Body>
          {p.deductionPaise > 0 ? <Body muted>{c("panditPenalties.deduction", { amount: formatPaise(p.deductionPaise, locale) })}</Body> : null}
        </Card>
      ))}
      {list.hasMore ? <BigButton variant="secondary" label={c("notifications.loadMore")} busy={list.moreBusy} onPress={() => void list.more()} /> : null}
      <Body muted style={{ marginTop: spacing.lg }}>{c("panditPenalties.appeal")}</Body>
    </Screen>
  );
}
