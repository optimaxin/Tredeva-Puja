import { Ionicons } from "@expo/vector-icons";
import { View } from "react-native";
import { Body, Card, ErrorState, H2, Loading } from "./ui";
import { errorMessage, useApi, useQuery, useT } from "../hooks/use-customer";
import { lookupCode } from "../lib/kit-logic";
import { space, useDesign } from "../lib/design";
import { pick } from "../lib/format";

/** The verdict for one kit code: VALID with the kit contents, or one neutral "not valid" answer (never why). */
export function KitResult({ code }: { code: string }) {
  const api = useApi();
  const { t, locale } = useT();
  const { c } = useDesign();
  const lookup = lookupCode(code);
  const q = useQuery(() => api.discover.kits.verify(lookup), [api, lookup]);
  if (q.loading) return <Loading label={t("verify.checking")} />;
  if (q.error) return <ErrorState message={`${t("verify.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} />;
  if (!q.data) return null;
  if (!q.data.valid) {
    return (
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <Ionicons name="close-circle" size={28} color={c.error} />
          <View style={{ flex: 1 }}><H2>{t("verify.invalid.title")}</H2></View>
        </View>
        <Body>{t("verify.invalid.body")}</Body>
      </Card>
    );
  }
  const { kit, pickupPoint, issuedAt } = q.data.data;
  const date = new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(new Date(issuedAt));
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Ionicons name="shield-checkmark" size={28} color={c.success} />
        <View style={{ flex: 1 }}><H2>{t("verify.valid.title")}</H2></View>
      </View>
      <Body>{t("verify.valid.body")}</Body>
      <Body bold>{pick(locale, kit.nameEn, kit.nameHi)}</Body>
      <View accessibilityLabel={t("verify.items")} style={{ gap: space.xs }}>
        {kit.items.map((i, n) => (
          <View key={`${i.nameEn}-${n}`} style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}>
            <View style={{ flex: 1 }}><Body small>{pick(locale, i.nameEn, i.nameHi)}</Body></View>
            <Body small muted>{i.qty} {i.unit}</Body>
          </View>
        ))}
      </View>
      <Body small muted>{t("verify.valid.meta", { city: pickupPoint.city, date })}</Body>
    </Card>
  );
}
