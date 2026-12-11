import { useRouter } from "expo-router";
import { View } from "react-native";
import { Badge, Body, Button, Card, Empty, ErrorState, Loading, PriceBlock, Row, Screen } from "../../../components/ui";
import { ScreenTitle, useAccountApi, usePaged, useTA } from "../../../hooks/use-account";
import { errorMessage } from "../../../hooks/use-customer";
import { pick } from "../../../lib/format";
import { formatMoney } from "../../../lib/money";
import { formatDateTimeIst } from "../../../lib/time";
import type { ChadawaPage, ChadawaStatus, ChadawaView } from "../../../lib/types-account";

export const OFFERING_TONE: Record<ChadawaStatus, "success" | "warning" | "error" | "neutral"> = { paid: "success", created: "warning", failed: "error", refunded: "neutral" };

/** My offerings (chadawa), newest first, "Load more" follows the cursor. */
export default function MyOfferings() {
  const api = useAccountApi();
  const router = useRouter();
  const { t, locale } = useTA();
  const list = usePaged<ChadawaView, ChadawaPage>((cursor) => api.offerings.list({ cursor }), [api]);
  return (
    <Screen>
      <ScreenTitle title={t("chadawa.list.title")} />
      <Body muted small>{t("chadawa.list.lead")}</Body>
      {list.loading ? <Loading label={t("chadawa.list.loading")} /> : null}
      {list.error ? <ErrorState message={`${t("chadawa.list.loadError")} ${errorMessage(t, list.error)}`} onRetry={list.reload} /> : null}
      {!list.loading && !list.error && list.items.length === 0 ? <Empty title={t("chadawa.list.emptyTitle")} body={t("chadawa.list.emptyBody")} action={{ title: t("chadawa.list.browse"), onPress: () => router.navigate("/") }} /> : null}
      {list.items.map((v) => (
        <Card key={v.id} onPress={() => router.push(`/account/offerings/${v.id}` as never)} label={v.reference}>
          <Row>
            <View style={{ flex: 1 }}>
              <Body bold>{pick(locale, v.offering.name, v.offering.nameHi)} · {pick(locale, v.temple.name, v.temple.nameHi)}</Body>
              <Body small muted>{t("chadawa.list.reference", { reference: v.reference })}</Body>
            </View>
            <Badge title={t(`chadawa.status.${v.status}`)} tone={OFFERING_TONE[v.status] ?? "neutral"} />
          </Row>
          <Body small muted>{formatDateTimeIst(v.paidAt ?? v.createdAt, locale)}</Body>
          <PriceBlock price={formatMoney(v.totalPaise)} />
        </Card>
      ))}
      {list.moreError ? <ErrorState message={errorMessage(t, list.moreError)} /> : null}
      {list.hasMore ? <Button variant="secondary" title={t("chadawa.list.loadMore")} busy={list.loadingMore} onPress={list.more} /> : null}
    </Screen>
  );
}
