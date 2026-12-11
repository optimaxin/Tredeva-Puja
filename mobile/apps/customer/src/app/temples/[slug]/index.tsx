import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { isApiError } from "@tredeva/shared";
import { Linking, Text, View } from "react-native";
import { Badge, Body, Button, Card, Display, Empty, ErrorState, H2, Loading, ModePill, PujaArt, Screen } from "../../../components/ui";
import { errorMessage, useApi, useQuery, useT } from "../../../hooks/use-customer";
import { useDeityNames } from "../../../hooks/use-temples";
import { paragraphs } from "../../../lib/catalog-logic";
import { space, useDesign } from "../../../lib/design";
import { formatMoney } from "../../../lib/money";
import { href } from "../../../lib/nav";
import { deityLabel, pickName, templeName } from "../../../lib/temple-logic";

/**
 * /temples/[slug]: the temple, the offerings it accepts (each leads to the chadava checkout) and the pujas it holds
 * (each leads to a slot booking). A 404/501 from the pujas endpoint hides that section, like the web.
 */
export default function TempleScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const { c, f, type } = useDesign();
  const names = useDeityNames(locale);
  const temple = useQuery(() => api.discover.temples.get(String(slug)), [api, slug]);
  const offerings = useQuery(() => api.discover.temples.offerings(String(slug)), [api, slug]);
  const pujas = useQuery(() => api.discover.temples.pujas(String(slug)).catch(() => []), [api, slug]);

  if (temple.loading) return <Screen><Loading /></Screen>;
  if (isApiError(temple.error) && temple.error.status === 404) return <Screen><Empty title={t("m.discover.notFound")} /></Screen>;
  if (temple.error || !temple.data) return <Screen><ErrorState message={errorMessage(t, temple.error)} onRetry={temple.reload} /></Screen>;
  const x = temple.data;
  const name = templeName(x, locale);
  const description = locale === "hi" && x.descriptionHi ? x.descriptionHi : x.description;
  return (
    <Screen padded={false}>
      <Stack.Screen options={{ title: name }} />
      <PujaArt uri={x.images[0] ?? null} height={200} radiusTop={false} />
      <View style={{ padding: space.lg, gap: space.lg }}>
        <View style={{ gap: space.sm }}>
          <Display>{name}</Display>
          <Text style={[type("body"), { color: c.gold, fontFamily: f.bodyBold }]}>{[x.city, x.state].filter(Boolean).join(", ")}</Text>
          <Badge tone="success" title={t("temples.detail.verified")} />
          <Body small muted>{t("temples.detail.runBy", { legalName: x.legalName })}</Body>
          {x.deitySlugs.length > 0 ? (
            <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
              {x.deitySlugs.map((d) => <ModePill key={d} icon="sparkles-outline" title={deityLabel(d, names)} />)}
            </View>
          ) : null}
          {x.latitude !== null && x.longitude !== null ? (
            <Button variant="secondary" title={t("m.discover.openMaps")} onPress={() => void Linking.openURL(`geo:${x.latitude},${x.longitude}?q=${x.latitude},${x.longitude}(${encodeURIComponent(name)})`)} />
          ) : null}
        </View>
        {paragraphs(description).map((para, i) => <Body key={i}>{para}</Body>)}

        <View style={{ gap: space.sm }}>
          <H2>{t("temples.detail.offeringsTitle")}</H2>
          <Body small muted>{t("temples.detail.offeringsNote")}</Body>
          {offerings.loading ? <Loading /> : null}
          {offerings.error ? <ErrorState message={errorMessage(t, offerings.error)} onRetry={offerings.reload} /> : null}
          {offerings.data && offerings.data.length === 0 ? <Body muted>{t("temples.detail.noOfferings")}</Body> : null}
          {(offerings.data ?? []).map((o) => (
            <Card key={o.id}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}>
                <View style={{ flex: 1 }}><Body bold>{pickName(o.name, o.nameHi, locale)}</Body></View>
                <Body bold>{o.amountPaise !== null ? formatMoney(o.amountPaise) : t("temples.detail.customRange", { min: formatMoney(o.minPaise), max: formatMoney(o.maxPaise) })}</Body>
              </View>
              {pickName(o.description ?? "", o.descriptionHi, locale) ? <Body small muted>{pickName(o.description ?? "", o.descriptionHi, locale)}</Body> : null}
              <Button title={t("temples.detail.offer")} onPress={() => router.push(href(`/chadava/offer?temple=${encodeURIComponent(x.slug)}&offering=${encodeURIComponent(o.id)}`))} />
            </Card>
          ))}
        </View>

        {pujas.data && pujas.data.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <H2>{t("temples.pujas.title")}</H2>
            <Body small muted>{t("temples.pujas.lead")}</Body>
            {pujas.data.map((p) => (
              <Card key={p.id}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}>
                  <View style={{ flex: 1 }}><Body bold>{pickName(p.name, p.nameHi, locale)}</Body></View>
                  <Body bold>{formatMoney(p.pricePaise)}</Body>
                </View>
                {pickName(p.description ?? "", p.descriptionHi, locale) ? <Body small muted>{pickName(p.description ?? "", p.descriptionHi, locale)}</Body> : null}
                <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
                  {p.viewingModes.map((m) => <ModePill key={m} icon={m === "live" ? "videocam-outline" : m === "recording" ? "film-outline" : "walk-outline"} title={t(`temples.modes.${m}`)} />)}
                </View>
                <Button title={t("temples.pujas.choose")} onPress={() => router.push(href(`/temples/${x.slug}/book/${p.id}`))} />
              </Card>
            ))}
          </View>
        ) : null}
      </View>
    </Screen>
  );
}
