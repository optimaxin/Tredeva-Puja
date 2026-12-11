import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth, useI18n } from "@tredeva/app-kit";
import { Body, Button, Card, Empty, H2, Loading, Mandala, TrustRow } from "../../components/ui";
import { PujaCard, TaxonChips } from "../../components/discover";
import { usePaged } from "../../hooks/use-paged";
import { useApi, useQuery, useT } from "../../hooks/use-customer";
import { fontsFor } from "../../lib/fonts";
import { hero, radius, space, TARGET, TEXT_SCALE, useDesign } from "../../lib/design";
import { pick } from "../../lib/format";
import { href } from "../../lib/nav";
import { SEARCH_DEBOUNCE_MS, SEARCH_MIN_CHARS } from "../../lib/catalog-logic";
import type { PujaSummary } from "../../lib/types";

function CategoryTile({ title, count, selected, onPress }: { title: string; count: string | null; selected: boolean; onPress: () => void }) {
  const { c, f, type } = useDesign();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({ width: 116, minHeight: 104, gap: space.sm, padding: space.md, borderRadius: radius.card, backgroundColor: selected ? c.tint : c.card, borderWidth: selected ? 2 : 1, borderColor: selected ? c.action : c.line, opacity: pressed ? 0.88 : 1 })}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: selected ? c.card : c.tint, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={count === null ? "apps-outline" : "flower-outline"} size={19} color={c.gold} />
        </View>
        {selected ? <Ionicons name="checkmark-circle" size={20} color={c.action} /> : null}
      </View>
      <View>
        <Text numberOfLines={2} style={[type("caption"), { color: c.text, fontFamily: f.bodyBold }]}>{title}</Text>
        {count ? <Text style={[type("caption"), { color: c.textMuted }]}>{count}</Text> : null}
      </View>
    </Pressable>
  );
}

/**
 * Home (DESIGN.md §7.1): maroon header with greeting, language and search; three quick actions; purpose tiles;
 * puja cards with image, modes and the price. One primary action per block, no carousels, no banners.
 */
export default function Home() {
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const { setLocale } = useI18n();
  const { c, f, type, textSize } = useDesign();
  const { me } = useAuth();
  const [focused, setFocused] = useState(true);
  useFocusEffect(useCallback(() => { setFocused(true); return () => setFocused(false); }, []));
  const scale = TEXT_SCALE[textSize];
  const firstName = (me?.displayName ?? "").trim().split(/\s+/)[0] ?? "";
  const initial = (me?.displayName ?? me?.email ?? "").trim().charAt(0).toUpperCase();
  // Like the web, a puja list is by occasion OR by deity (choosing one clears the other).
  const [category, setCategoryState] = useState<string | undefined>();
  const [deity, setDeityState] = useState<string | undefined>();
  const setCategory = (v: string | undefined) => { setCategoryState(v); setDeityState(undefined); };
  const setDeity = (v: string | undefined) => { setDeityState(v); setCategoryState(undefined); };
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    const id = setTimeout(() => setTerm(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text]);

  const categories = useQuery(() => api.catalog.categories(), [api]);
  const deities = useQuery(() => api.discover.catalog.deities(), [api]);
  const searching = term.length >= SEARCH_MIN_CHARS;
  const list = usePaged((cursor) => api.discover.catalog.pujas({ category, deity, cursor }), [api, category, deity], !searching);
  const search = useQuery(() => api.discover.catalog.search(term), [api, term], searching);

  const items: PujaSummary[] = searching ? (search.data ?? []) : list.items;
  const active = searching ? search : list;
  const other = locale === "hi" ? "en" : "hi";
  const quick: { icon: keyof typeof Ionicons.glyphMap; title: string; onPress: () => void }[] = [
    { icon: "flame", title: t("m.home.qa.book"), onPress: () => input.current?.focus() },
    { icon: "calendar", title: t("m.home.qa.bookings"), onPress: () => router.navigate("/my-bookings") },
    { icon: "notifications", title: t("m.home.qa.alerts"), onPress: () => router.push("/notifications") },
  ];

  const header = (
    <View style={{ gap: space.xl }}>
      <LinearGradient colors={hero.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderBottomLeftRadius: radius.sheet, borderBottomRightRadius: radius.sheet, overflow: "hidden" }}>
        <Mandala size={280} color={hero.gold} style={{ position: "absolute", right: -90, top: 60 }} />
        <SafeAreaView edges={["top"]}>
          <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xl + space.sm, gap: space.lg }}>
            {/* Top bar: full name left, language + profile right. */}
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexShrink: 1 }}>
                <Ionicons name="flame" size={22} color={hero.gold} />
                <Text accessibilityRole="header" numberOfLines={1} style={{ color: hero.text, fontFamily: f.heading, fontSize: 22, lineHeight: 40 }}>Tredeva Puja</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t("m.home.language")}: ${other === "hi" ? "हिन्दी" : "English"}`}
                  onPress={() => setLocale(other)}
                  style={{ minHeight: 40, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.md, borderRadius: radius.full, borderWidth: 1, borderColor: hero.border }}
                >
                  <Ionicons name="language" size={16} color={hero.text} />
                  <Text style={[type("caption"), { color: hero.text, fontFamily: f.bodyBold }]}>{other === "hi" ? "हिन्दी" : "EN"}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("m.tabs.account")}
                  onPress={() => router.navigate("/account")}
                  style={{ width: TARGET, height: TARGET, borderRadius: TARGET / 2, borderWidth: 1.5, borderColor: hero.gold, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.06)" }}
                >
                  {initial ? <Text style={{ color: hero.goldLight, fontFamily: f.bodyBold, fontSize: 18 }}>{initial}</Text> : <Ionicons name="person" size={22} color={hero.goldLight} />}
                </Pressable>
              </View>
            </View>

            <Text style={[type("subtitle"), { color: hero.goldLight, marginTop: -space.sm }]}>
              {t("m.home.greeting")}{firstName ? `, ${firstName}` : ""} 🙏
            </Text>

            {/* Web hero copy: eyebrow, title, gold Hindi accent with the wavy underline, subtitle. */}
            <View style={{ gap: space.sm }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                <View style={{ width: 24, height: 1.5, backgroundColor: hero.saffron }} />
                <Text style={[type("caption"), { color: hero.saffron, fontFamily: f.bodyBold, flexShrink: 1, ...(locale === "en" ? { textTransform: "uppercase" as const, letterSpacing: 1.4 } : null) }]}>{t("m.home.welcome")}</Text>
              </View>
              <View>
                <Text style={{ color: hero.gold, fontFamily: fontsFor("hi").heading, fontSize: 30 * scale, lineHeight: 48 * scale }}>पूजा, आपके द्वार।</Text>
                <View style={{ width: 120, height: 3, borderRadius: 2, backgroundColor: hero.gold, opacity: 0.7, marginTop: 2 }} />
              </View>
              <Text style={[type("body"), { color: hero.muted, marginTop: space.xs }]}>{t("home.hero.subtitle")}</Text>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: "rgba(255,255,255,0.07)", borderColor: hero.border, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: space.lg, minHeight: 52, gap: space.sm }}>
              <Ionicons name="search" size={20} color={hero.gold} />
              <TextInput
                ref={input}
                accessibilityLabel={t("catalog.search.label")}
                placeholder={t("catalog.search.placeholder")}
                placeholderTextColor={hero.muted}
                value={text}
                onChangeText={setText}
                returnKeyType="search"
                autoCorrect={false}
                numberOfLines={1}
                style={{ flex: 1, color: hero.text, fontFamily: f.body, fontSize: 16, paddingVertical: space.md }}
              />
              {text ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Clear" hitSlop={12} onPress={() => setText("")}>
                  <Ionicons name="close-circle" size={20} color={hero.muted} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </SafeAreaView>
      </LinearGradient>

      {!searching ? (
        <View style={{ flexDirection: "row", gap: space.md, paddingHorizontal: space.lg, marginTop: -space.sm }}>
          {quick.map((q) => (
            <Pressable
              key={q.title}
              accessibilityRole="button"
              onPress={q.onPress}
              style={({ pressed }) => ({ flex: 1, minHeight: 92, alignItems: "center", justifyContent: "center", gap: space.sm, padding: space.md, backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: radius.card, opacity: pressed ? 0.85 : 1 })}
            >
              <LinearGradient colors={[hero.gradient[1], hero.gradient[2]]} style={{ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={q.icon} size={22} color={hero.goldLight} />
              </LinearGradient>
              <Text numberOfLines={2} style={[type("caption"), { color: c.text, fontFamily: f.bodyMedium, textAlign: "center" }]}>{q.title}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {!searching && ((categories.data?.length ?? 0) > 0 || (deities.data?.length ?? 0) > 0) ? (
        <View style={{ gap: space.md }}>
          <View style={{ paddingHorizontal: space.lg }}><H2>{t("m.home.browse")}</H2></View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }}>
            <CategoryTile title={t("m.home.filterAll")} count={null} selected={!category && !deity} onPress={() => { setCategory(undefined); setDeity(undefined); }} />
            {(categories.data ?? []).map((cat) => (
              <CategoryTile key={cat.id} title={pick(locale, cat.nameEn, cat.nameHi)} count={t("m.home.countPujas", { n: cat.pujaCount })} selected={category === cat.slug} onPress={() => setCategory(cat.slug)} />
            ))}
          </ScrollView>
          <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
            <TaxonChips label={t("catalog.browse.deities")} items={deities.data ?? []} selected={deity} onSelect={setDeity} />
            <Pressable accessibilityRole="link" onPress={() => router.push(href("/festivals"))} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text style={[type("label"), { color: c.action, textDecorationLine: "underline" }]}>{t("catalog.browse.festivals")}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={{ paddingHorizontal: space.lg }}>
        <H2>{searching ? t("catalog.search.label") : t("m.home.popular")}</H2>
        {searching && search.loading ? <Body small muted>{t("catalog.search.loading")}</Body> : null}
        {searching && search.error ? <Body small muted>{t("catalog.search.error")}</Body> : null}
        {searching && search.data ? <Body small muted>{t(items.length ? "catalog.search.count" : "catalog.search.none", { count: items.length })}</Body> : null}
        {!searching && !list.loading && items.length > 0 ? <Body small muted>{t("catalog.list.count", { count: items.length })}</Body> : null}
      </View>
      {active.loading && items.length === 0 ? <View style={{ paddingHorizontal: space.lg }}><Loading /></View> : null}
    </View>
  );

  const offline = !!active.error && items.length === 0;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {focused ? <StatusBar style="light" /> : null}
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: space.xxl, gap: space.lg }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          offline ? (
            <View style={{ marginHorizontal: space.lg }}>
              <Card>
                <Empty
                  title={t("m.home.offlineTitle")}
                  body={t("m.home.offlineBody")}
                  action={{ title: t("account.common.retry"), onPress: active.reload }}
                />
              </Card>
            </View>
          ) : !active.loading ? <Empty title={t(searching ? "catalog.search.none" : "catalog.list.emptyTitle")} /> : undefined
        }
        ListFooterComponent={
          <View style={{ paddingHorizontal: space.lg, gap: space.lg }}>
            {!searching && list.loadingMore ? <Loading /> : null}
            {!searching && list.hasMore && !list.loadingMore ? <Button variant="secondary" title={t("library.list.loadMore")} onPress={list.loadMore} /> : null}
            <TrustRow items={[t("m.home.trust1"), t("m.home.trust2"), t("m.home.trust3")]} />
          </View>
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => { if (!searching) list.loadMore(); }}
        renderItem={({ item }) => (
          <View style={{ marginHorizontal: space.lg }}>
            <PujaCard item={item} />
            {searching && "matchedAlias" in item && (item as { matchedAlias: string | null }).matchedAlias ? (
              <Body small muted>{t("catalog.search.alsoKnown", { alias: (item as { matchedAlias: string }).matchedAlias })}</Body>
            ) : null}
          </View>
        )}
      />
    </View>
  );
}
