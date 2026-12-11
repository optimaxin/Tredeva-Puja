import { Stack } from "expo-router";
import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type TierView } from "../api";
import { ProgressBar } from "../components/forms";
import { ResourceView } from "../components/resource-view";
import { Body, Card, H2, Pill, Screen } from "../components/ui";
import { useCat } from "../hooks/use-cat";
import { useResource } from "../hooks/use-resource";
import { formatPaise } from "../lib/money";
import { formatDateTime } from "../lib/portal/format";

const pick = (en: string, hi: string, locale: "hi" | "en") => (locale === "hi" ? hi || en : en);

/** /pandit/rewards: milestone tier, progress to the next, tiers earned and the ladder. Display and bonus only. */
export default function RewardsScreen() {
  const { c, locale } = useCat();
  const theme = useTheme();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const load = useCallback(() => api.rewards(), [api]);
  const { state, reload } = useResource(load);
  const name = (t: TierView) => pick(t.nameEn, t.nameHi, locale);
  const perks = (t: TierView) => pick(t.perksEn, t.perksHi, locale);
  return (
    <Screen>
      <Stack.Screen options={{ title: c("panditRewards.title") }} />
      <Body muted>{c("panditRewards.lead")}</Body>
      <ResourceView state={state} reload={reload}>
        {(r) => (
          <>
            <Card>
              <Text style={{ color: theme.textMuted, fontSize: 14 }}>{c("panditRewards.currentTier")}</Text>
              <Text style={{ color: theme.text, fontSize: 28, fontWeight: "700" }}>{r.currentTier ? name(r.currentTier) : c("panditRewards.noTier")}</Text>
              <Body>{c("panditRewards.completed", { count: r.completedBookings })}</Body>
              {r.nextTier ? (
                <>
                  <ProgressBar percent={r.progressPercent} label={c("panditRewards.progressLabel")} />
                  <Body>{c("panditRewards.toNext", { count: r.remainingToNext, tier: name(r.nextTier) })}</Body>
                </>
              ) : (
                <Body>{c("panditRewards.topTier")}</Body>
              )}
              {r.currentTier && perks(r.currentTier) ? <Body>{perks(r.currentTier)}</Body> : null}
              <Body muted>{c("panditRewards.note")}</Body>
            </Card>

            <H2>{c("panditRewards.achievedTitle")}</H2>
            {r.achieved.length === 0 ? <Body muted>{c("panditRewards.achievedEmpty")}</Body> : null}
            {r.achieved.map((a) => (
              <Card key={a.id}>
                <Text style={{ color: theme.text, fontSize: 18, fontWeight: "600" }}>
                  {name(a)} · {c("panditRewards.atBookings", { count: a.threshold })}
                </Text>
                <Body muted>{formatDateTime(a.achievedAt, locale)}</Body>
                {a.bonusPaise > 0 ? (
                  <View style={{ marginTop: spacing.sm }}>
                    <Pill tone={a.bonusStatus === "credited" ? "ok" : "warn"}>
                      {c("panditRewards.bonus", { amount: formatPaise(a.bonusPaise, locale) })}
                      {a.bonusStatus && ["none", "pending", "credited"].includes(a.bonusStatus) ? ` · ${c(`panditRewards.bonusStatus.${a.bonusStatus}`)}` : a.bonusStatus ? ` · ${a.bonusStatus}` : ""}
                    </Pill>
                  </View>
                ) : null}
              </Card>
            ))}

            <H2>{c("panditRewards.ladderTitle")}</H2>
            {r.tiers.map((t) => (
              <View key={t.id} style={{ marginBottom: spacing.sm }}>
                <Body>
                  {name(t)} · {c("panditRewards.atBookings", { count: t.threshold })}
                </Body>
                <Body muted>{t.bonusPaise > 0 ? c("panditRewards.bonus", { amount: formatPaise(t.bonusPaise, locale) }) : perks(t)}</Body>
              </View>
            ))}
          </>
        )}
      </ResourceView>
    </Screen>
  );
}
