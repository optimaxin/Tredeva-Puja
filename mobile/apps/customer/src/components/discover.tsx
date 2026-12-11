import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAuth } from "@tredeva/app-kit";
import { Body, Button, Chip, ModePill, PriceBlock, PujaArt, Screen } from "./ui";
import { PhoneVerifyCard } from "./verify";
import { useT } from "../hooks/use-customer";
import { radius, space, useDesign } from "../lib/design";
import { pick } from "../lib/format";
import { durationMinutes, videoTitle, watchedPercent } from "../lib/library-logic";
import { formatMoney } from "../lib/money";
import type { PujaSummary, TaxonomySummary } from "../lib/types";

/** A puja in a list: image, category, name, short text, modes and the from-price. Same card on every listing. */
export function PujaCard({ item }: { item: PujaSummary }) {
  const router = useRouter();
  const { t, locale } = useT();
  const { c, f, type } = useDesign();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pick(locale, item.nameEn, item.nameHi)}
      onPress={() => router.push({ pathname: "/pujas/[slug]", params: { slug: item.slug } })}
      style={({ pressed }) => ({ backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: radius.card, opacity: pressed ? 0.9 : 1 })}
    >
      <PujaArt uri={item.imageUrl} />
      <View style={{ padding: space.lg, gap: space.sm }}>
        {item.category ? <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{pick(locale, item.category.nameEn, item.category.nameHi)}</Text> : null}
        <Text numberOfLines={2} style={[type("subtitle"), { color: c.text, fontFamily: f.heading }]}>{pick(locale, item.nameEn, item.nameHi)}</Text>
        <Body muted small>{pick(locale, item.shortDescriptionEn, item.shortDescriptionHi)}</Body>
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          {item.modes.map((m) => <ModePill key={m.mode} icon={m.mode === "online" ? "videocam-outline" : "home-outline"} title={t(`m.mode.${m.mode}`)} />)}
        </View>
        <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: space.md }}>
          <View style={{ flex: 1 }}>
            {item.fromPricePaise !== null ? <PriceBlock price={formatMoney(item.fromPricePaise)} note={t("m.home.priceFrom")} /> : <Body small muted>{t("catalog.detail.priceSoon")}</Body>}
          </View>
          <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.lg, borderRadius: radius.full, backgroundColor: c.action }}>
            <Text style={[type("caption"), { color: c.onAction, fontFamily: f.bodyBold }]}>{t("m.home.view")}</Text>
            <Ionicons name="arrow-forward" size={16} color={c.onAction} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

/** One row of taxonomy chips (category or deity) with their puja counts; tapping the selected one clears it. */
export function TaxonChips({ label, items, selected, onSelect }: { label: string; items: TaxonomySummary[]; selected?: string; onSelect: (slug: string | undefined) => void }) {
  const { t, locale } = useT();
  const { type, c } = useDesign();
  if (items.length === 0) return null;
  return (
    <View style={{ gap: space.sm }}>
      <Text style={[type("caption"), { color: c.textMuted }]}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        <Chip title={t("m.discover.all")} selected={!selected} onPress={() => onSelect(undefined)} />
        {items.map((x) => (
          <Chip key={x.id} title={`${pick(locale, x.nameEn, x.nameHi)} (${x.pujaCount})`} selected={selected === x.slug} onPress={() => onSelect(selected === x.slug ? undefined : x.slug)} />
        ))}
      </ScrollView>
    </View>
  );
}

/** A tappable card with an icon, a title and one line of body (hubs, temple and festival lists). */
export function NavCard({ icon, title, body, meta, onPress }: { icon?: keyof typeof Ionicons.glyphMap; title: string; body?: string | null; meta?: string | null; onPress: () => void }) {
  const { c, f, type } = useDesign();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg, backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: radius.card, opacity: pressed ? 0.88 : 1 })}
    >
      {icon ? (
        <View style={{ width: 44, height: 44, borderRadius: radius.button, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={icon} size={22} color={c.action} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type("body"), { color: c.text, fontFamily: f.bodyBold }]}>{title}</Text>
        {meta ? <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{meta}</Text> : null}
        {body ? <Text numberOfLines={3} style={[type("caption"), { color: c.textMuted }]}>{body}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
    </Pressable>
  );
}

/** Sign-in and verified-phone gate for money flows (web PhoneGate): children render only for a verified customer. */
export function RequireVerified({ children }: { children: ReactNode }) {
  const { status, me } = useAuth();
  const router = useRouter();
  const { t } = useT();
  if (status === "authenticated" && me && !me.phoneVerified) return <Screen><PhoneVerifyCard /></Screen>;
  if (status !== "authenticated") {
    return (
      <Screen>
        <Body>{t("m.discover.signInTo")}</Body>
        <Button title={t("m.auth.signUpCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signup" } })} />
        <Button variant="secondary" title={t("m.auth.signInCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signin" } })} />
      </Screen>
    );
  }
  return <>{children}</>;
}

/** A library video card: poster, title, free/premium, minutes, difficulty and watched progress. */
export function VideoCardView({ video, onPress }: { video: import("../lib/types-discover").VideoCard; onPress: () => void }) {
  const { t, locale } = useT();
  const { c, f, type } = useDesign();
  const pct = watchedPercent(video);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={videoTitle(video, locale)}
      onPress={onPress}
      style={({ pressed }) => ({ backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: radius.card, overflow: "hidden", opacity: pressed ? 0.9 : 1 })}
    >
      <PujaArt uri={video.posterUrl} height={150} />
      {pct > 0 ? <View style={{ height: 4, backgroundColor: c.line }}><View style={{ height: 4, width: `${pct}%`, backgroundColor: c.gold }} /></View> : null}
      <View style={{ padding: space.lg, gap: space.sm }}>
        <Text numberOfLines={2} style={[type("subtitle"), { color: c.text, fontFamily: f.heading }]}>{videoTitle(video, locale)}</Text>
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          <ModePill icon={video.access === "premium" ? "lock-closed-outline" : "lock-open-outline"} title={t(video.access === "premium" ? "library.card.premium" : "library.card.free")} />
          <ModePill icon="time-outline" title={t("library.card.minutes", { minutes: durationMinutes(video.durationSeconds) })} />
          <ModePill icon="bar-chart-outline" title={t(`library.difficulty.${video.difficulty}`)} />
          {video.progress?.completed ? <ModePill icon="checkmark-circle-outline" title={t("library.card.watched")} /> : null}
        </View>
      </View>
    </Pressable>
  );
}
