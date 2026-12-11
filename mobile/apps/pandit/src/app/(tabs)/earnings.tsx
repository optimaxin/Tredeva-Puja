import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { isApiError, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type EarningItem, type Earnings, type PayoutItem } from "../../api";
import { formatWhen } from "../../components/offer-card";
import { Banner, BigButton, Body, Card, H2, Loading, Pill, Screen } from "../../components/ui";
import { errorKey } from "../../lib/error-keys";
import { formatPaise } from "../../lib/money";
import { useCat } from "../../hooks/use-cat";
import { payoutTone, earningDateField, earningTitle, earningTone } from "../../lib/portal/earnings";
import { useStrings, type StringKey } from "../../strings";

/** Catalogue label, or the raw status when the catalogue has none (the translator returns the key for a miss). */
const labelOr = (label: string, key: string, fallback: string) => (label === key ? fallback : label);

export default function EarningsScreen() {
  const theme = useTheme();
  const { t, locale } = useStrings();
  const { c } = useCat();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [summary, setSummary] = useState<Earnings | null>(null);
  const [items, setItems] = useState<EarningItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [payouts, setPayouts] = useState<PayoutItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (more = false) => {
      setLoading(true);
      try {
        if (more) {
          const r = await api.earnings(cursor);
          setItems((c) => [...c, ...r.items]);
          setCursor(r.nextCursor);
        } else {
          const [e, p] = await Promise.all([api.earnings(), api.payouts()]);
          setSummary(e);
          setItems(e.items);
          setCursor(e.nextCursor);
          setPayouts(p.items);
        }
        setError(null);
      } catch (e) {
        setError(errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined));
      } finally {
        setLoading(false);
      }
    },
    [api, cursor],
  );

  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tile = (label: string, paise: number, color: string) => (
    <Card style={{ flexGrow: 1, flexBasis: "46%", marginBottom: 0 }}>
      <Text style={{ color: theme.textMuted, fontSize: 15 }}>{label}</Text>
      <Text style={{ color, fontSize: 26, fontWeight: "700" }}>{formatPaise(paise, locale)}</Text>
    </Card>
  );

  return (
    <Screen onRefresh={() => void load(false)} refreshing={loading}>
      {error ? <Banner tone="error">{t(error as StringKey)}</Banner> : null}
      {loading && !summary ? <Loading label={t("loading")} /> : null}
      {summary ? (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.md }}>
            {tile(t("pending"), summary.pendingPaise, theme.accent)}
            {tile(t("paid"), summary.paidPaise, "#166534")}
            {summary.deductionsOpenPaise > 0 ? tile(t("deductions"), summary.deductionsOpenPaise, theme.danger) : null}
          </View>
          <Body muted style={{ marginTop: spacing.md }}>
            {t("nextBatch")}: {formatWhen(summary.nextBatchAt, locale)}
          </Body>

          <H2>{t("payouts")}</H2>
          {payouts.length === 0 ? <Body muted>{t("noPayouts")}</Body> : null}
          {payouts.map((p) => (
            <Card key={p.id}>
              <Text style={{ color: theme.text, fontSize: 22, fontWeight: "700" }}>{formatPaise(p.netPaise, locale)}</Text>
              <Body muted>{formatWhen(p.createdAt, locale)}</Body>
              {p.deductedPaise > 0 ? <Body muted>− {formatPaise(p.deductedPaise, locale)} ({t("deductions")})</Body> : null}
              <View style={{ marginTop: spacing.sm, flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" }}>
                <Pill tone={payoutTone(p.status)}>{labelOr(c(`panditEarnings.payoutStatus.${p.status}`), `panditEarnings.payoutStatus.${p.status}`, p.status)}</Pill>
                {p.utr ? <Pill>{t("utr")}: {p.utr}</Pill> : null}
              </View>
            </Card>
          ))}

          <H2>{t("recent")}</H2>
          {items.length === 0 ? <Body muted>{t("noEarnings")}</Body> : null}
          {items.map((e) => (
            <Card key={e.id}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: theme.text, fontSize: 18, fontWeight: "600", flex: 1 }}>
                  {(() => {
                    const title = earningTitle(e);
                    return title === "bonus" ? c("panditEarnings.bonus") : title === "earning" ? c("panditEarnings.earning") : title;
                  })()}
                </Text>
                <Text style={{ color: theme.text, fontSize: 18, fontWeight: "700" }}>{formatPaise(e.amountPaise, locale)}</Text>
              </View>
              <Body muted>
                {e.status === "held" ? c("panditEarnings.payableFrom", { date: formatWhen(e.payableAt, locale) }) : formatWhen(e[earningDateField(e.status)], locale)}
              </Body>
              <View style={{ marginTop: spacing.sm }}>
                <Pill tone={earningTone(e.status)}>{labelOr(c(`panditEarnings.status.${e.status}`), `panditEarnings.status.${e.status}`, e.status)}</Pill>
              </View>
            </Card>
          ))}
          {cursor ? <BigButton variant="secondary" label={t("loadMore")} busy={loading} onPress={() => void load(true)} /> : null}
        </>
      ) : null}
    </Screen>
  );
}
