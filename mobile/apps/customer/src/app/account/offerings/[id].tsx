import { useLocalSearchParams } from "expo-router";
import { Linking } from "react-native";
import { View } from "react-native";
import { Badge, Body, Button, Card, ErrorState, H1, H2, Loading, Row, Screen } from "../../../components/ui";
import { ScreenTitle, useAccountApi, useTA } from "../../../hooks/use-account";
import { errorMessage, useQuery } from "../../../hooks/use-customer";
import { pick } from "../../../lib/format";
import { formatMoney } from "../../../lib/money";
import { formatDateTimeIst } from "../../../lib/time";
import { readNames } from "../../../lib/booking-account";
import { webLink as webUrl } from "../../../lib/web-link";
import { OFFERING_TONE } from "./index";

/** One chadawa: amounts on separate lines, status, sankalp names and the receipt. */
export default function OfferingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useAccountApi();
  const { t, locale } = useTA();
  const q = useQuery(() => api.offerings.get(String(id)), [api, id]);
  const title = <ScreenTitle title={t("chadawa.detail.pageTitle")} />;
  if (q.loading && !q.data) return <Screen>{title}<Loading label={t("chadawa.detail.loading")} /></Screen>;
  if (!q.data) return <Screen>{title}<ErrorState message={`${t("chadawa.detail.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} /></Screen>;
  const v = q.data;
  const names = readNames(v.sankalpNames);
  const receiptUrl = webUrl(locale, `/account/offerings/${v.id}`);
  const receiptReady = v.receipt.available;
  return (
    <Screen>
      {title}
      <Card>
        <Row wrap>
          <View style={{ flex: 1 }}>
            <H1>{t("chadawa.detail.title", { reference: v.reference })}</H1>
            <Body small muted>{formatDateTimeIst(v.paidAt ?? v.createdAt, locale)}</Body>
          </View>
          <Badge title={t(`chadawa.status.${v.status}`)} tone={OFFERING_TONE[v.status] ?? "neutral"} />
        </Row>
        <Body small muted>{t("chadawa.view.temple")}</Body>
        <Body>{pick(locale, v.temple.name, v.temple.nameHi)}</Body>
        <Body small muted>{t("chadawa.view.offering")}</Body>
        <Body>{pick(locale, v.offering.name, v.offering.nameHi)}</Body>
        {names.length > 0 ? (<><Body small muted>{t("chadawa.view.names")}</Body><Body>{names.join(", ")}</Body></>) : null}
        <Row><View style={{ flex: 1 }}><Body>{t("chadawa.view.offeringAmount")}</Body></View><Body>{formatMoney(v.offeringPaise)}</Body></Row>
        <Row><View style={{ flex: 1 }}><Body>{t("chadawa.view.fee")}</Body></View><Body>{formatMoney(v.feePaise)}</Body></Row>
        <Row><View style={{ flex: 1 }}><Body bold>{t("chadawa.view.total")}</Body></View><Body bold>{formatMoney(v.totalPaise)}</Body></Row>
        {v.status === "refunded" ? <Body small muted>{t("chadawa.detail.refundedNote")}</Body> : null}
      </Card>
      {v.status === "paid" ? (
        <Card>
          <H2>{t("chadawa.receipt.title")}</H2>
          {v.receipt.number ? <Body small muted>{t("chadawa.receipt.number", { number: v.receipt.number })}</Body> : null}
          <Body>{receiptReady ? t("chadawa.receipt.ready") : t("chadawa.receipt.preparing")}</Body>
          {receiptReady ? (
            receiptUrl
              ? <Button variant="secondary" title={t("ma.detail.openWeb")} onPress={() => void Linking.openURL(receiptUrl)} />
              : <Body small muted>{t("ma.detail.invoiceNoWeb")}</Body>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}
