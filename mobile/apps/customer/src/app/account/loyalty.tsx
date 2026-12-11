import { useRouter } from "expo-router";
import { View } from "react-native";
import { Badge, Body, Button, Card, Empty, ErrorState, H1, H2, Loading, Row, Screen } from "../../components/ui";
import { labelOr, ScreenTitle, useAccountApi, usePaged, useTA } from "../../hooks/use-account";
import { errorMessage } from "../../hooks/use-customer";
import { formatDateTimeIst } from "../../lib/time";
import type { LoyaltyEntry, MyLoyalty } from "../../lib/types-account";

/** Loyalty points: the balance (a sum of the ledger, never stored) and its history. */
export default function Loyalty() {
  const api = useAccountApi();
  const router = useRouter();
  const { t, locale } = useTA();
  const list = usePaged<LoyaltyEntry, MyLoyalty>((cursor) => api.rewards.loyalty({ cursor }), [api]);
  return (
    <Screen>
      <ScreenTitle title={t("loyalty.pageTitle")} />
      <Card>
        <Body small muted>{t("loyalty.balance")}</Body>
        <H1>{list.head ? t("loyalty.points", { count: list.head.balance }) : "…"}</H1>
        <Body small>{t("loyalty.how")}</Body>
        <Button variant="secondary" title={t("loyalty.referralCta")} onPress={() => router.push("/account/referral" as never)} />
      </Card>
      <H2>{t("loyalty.history")}</H2>
      {list.loading ? <Loading label={t("account.common.loading")} /> : null}
      {list.error ? <ErrorState message={errorMessage(t, list.error)} onRetry={list.reload} /> : null}
      {!list.loading && !list.error && list.items.length === 0 ? <Empty title={t("loyalty.empty")} /> : null}
      {list.items.map((e) => (
        <Card key={e.id}>
          <Row>
            <View style={{ flex: 1 }}>
              <Body bold>{labelOr(t, `loyalty.reasons.${e.reason}`, e.reason)}</Body>
              <Body small muted>{formatDateTimeIst(e.createdAt, locale)}</Body>
            </View>
            <Badge title={`${e.points >= 0 ? "+" : "−"}${Math.abs(e.points)}`} tone={e.points >= 0 ? "success" : "warning"} />
          </Row>
        </Card>
      ))}
      {list.moreError ? <ErrorState message={errorMessage(t, list.moreError)} /> : null}
      {list.hasMore ? <Button variant="secondary" title={t("notifications.loadMore")} busy={list.loadingMore} onPress={list.more} /> : null}
    </Screen>
  );
}
