import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Body, Button, Card, Chip, Display, ErrorState, H2, Loading, ModePill, PriceBlock, PujaArt, Screen } from "../../components/ui";
import { PujaCard } from "../../components/discover";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { radius, space, useDesign } from "../../lib/design";
import { bookableModes, pick } from "../../lib/format";
import { formatMoney } from "../../lib/money";
import { href } from "../../lib/nav";
import { formatDuration, paragraphs } from "../../lib/catalog-logic";
import type { PujaDetail } from "../../lib/types";

export default function PujaScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const { c, f, type } = useDesign();
  const q = useQuery(() => api.catalog.puja(String(slug)), [api, slug]);

  if (q.loading) return <Screen><Loading /></Screen>;
  if (q.error || !q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  if ("redirectTo" in q.data) {
    router.replace({ pathname: "/pujas/[slug]", params: { slug: q.data.redirectTo.split("/").pop() ?? "" } });
    return <Screen><Loading /></Screen>;
  }
  const puja: PujaDetail & { aliases?: string[] } = q.data;
  const modes = bookableModes(puja);
  const bookable = modes.length > 0;
  const name = pick(locale, puja.nameEn, puja.nameHi);
  const benefits = locale === "hi" && puja.benefitsHi.length ? puja.benefitsHi : puja.benefitsEn;
  const description = pick(locale, puja.descriptionEn, puja.descriptionHi);
  const native = locale === "hi" ? puja.nameEn : puja.nameHi;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: "" }} />
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }}>
        <PujaArt uri={puja.imageUrl} height={200} radiusTop={false} />
        <View style={{ padding: space.lg, gap: space.lg }}>
          <View style={{ gap: space.sm }}>
            <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
              {puja.category ? <Chip title={pick(locale, puja.category.nameEn, puja.category.nameHi)} onPress={() => router.push(href(`/puja-category/${puja.category!.slug}`))} /> : null}
              {puja.deity ? <Chip title={pick(locale, puja.deity.nameEn, puja.deity.nameHi)} onPress={() => router.push(href(`/deity/${puja.deity!.slug}`))} /> : null}
            </View>
            <Display>{name}</Display>
            {/* The other language's name, as on the web (lang flips: Hindi name under an English title and back). */}
            <Text accessibilityLabel={`${t("catalog.detail.native")}: ${native}`} style={[type("caption"), { color: c.textMuted }]}>{native}</Text>
            <Body muted>{pick(locale, puja.shortDescriptionEn, puja.shortDescriptionHi)}</Body>
            <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
              {puja.modes.map((m) => <ModePill key={m.mode} icon={m.mode === "online" ? "videocam-outline" : "home-outline"} title={t(`m.mode.${m.mode}`)} />)}
            </View>
          </View>

          <View style={{ gap: space.sm }}>
            <H2>{t("m.puja.ways")}</H2>
            {puja.modes.map((m) => (
              <Card key={m.mode}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                  <View style={{ width: 44, height: 44, borderRadius: radius.button, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name={m.mode === "online" ? "videocam" : "home"} size={22} color={c.action} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Body bold>{t(`catalog.detail.mode.${m.mode}`)}</Body>
                    <Body small muted>{formatDuration(m.durationMinutes, locale)}</Body>
                  </View>
                  {m.basePricePaise !== null ? <PriceBlock price={formatMoney(m.basePricePaise)} /> : <Body small muted>{t("booking.flow.mode.unavailable")}</Body>}
                </View>
              </Card>
            ))}
            <Body small muted>{t("m.puja.priceNote")}</Body>
          </View>

          {description ? (
            <View style={{ gap: space.sm }}>
              <H2>{t("m.puja.about")}</H2>
              {paragraphs(description).map((para, i) => <Body key={i}>{para}</Body>)}
            </View>
          ) : null}

          {benefits.length ? (
            <View style={{ gap: space.sm }}>
              <H2>{t("catalog.detail.benefitsTitle")}</H2>
              {benefits.map((b, i) => (
                <View key={i} style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start" }}>
                  <Ionicons name="checkmark-circle" size={20} color={c.success} style={{ marginTop: 3 }} />
                  <View style={{ flex: 1 }}><Body>{b}</Body></View>
                </View>
              ))}
              <Body small muted>{t("m.puja.optional")}</Body>
            </View>
          ) : null}

          {puja.faqs.length ? (
            <View style={{ gap: space.sm }}>
              <H2>{t("m.puja.faq")}</H2>
              {puja.faqs.map((fq, i) => (
                <Card key={i}>
                  <Body bold>{pick(locale, fq.qEn, fq.qHi)}</Body>
                  <Body small muted>{pick(locale, fq.aEn, fq.aHi)}</Body>
                </Card>
              ))}
            </View>
          ) : null}

          {(puja.aliases ?? []).length > 0 ? <Body small muted>{t("m.discover.alsoKnown", { alias: (puja.aliases ?? []).join(", ") })}</Body> : null}

          {puja.related.length ? (
            <View style={{ gap: space.md }}>
              <H2>{t("catalog.detail.relatedTitle")}</H2>
              {puja.related.map((r) => <PujaCard key={r.id} item={r} />)}
            </View>
          ) : null}
        </View>
      </ScrollView>

      {/* Sticky bottom bar: the price and the one primary action (§7.6). */}
      <SafeAreaView edges={["bottom"]} style={{ backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.line }}>
        <View style={{ padding: space.lg }}>
          {bookable ? (
            <Button title={t("m.puja.book.cta")} onPress={() => router.push({ pathname: "/book/[slug]", params: { slug: puja.slug } })} />
          ) : (
            <Body muted style={{ textAlign: "center" }}>{t("m.puja.notBookable")}</Body>
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}
