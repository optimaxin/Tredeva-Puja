import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useAuth } from "@tredeva/app-kit";
import { isApiError } from "@tredeva/shared";
import { useState } from "react";
import { Linking, Text, View } from "react-native";
import { Body, Button, Card, Chip, Display, Empty, ErrorState, H2, Loading, ModePill, PujaArt, Row, Screen } from "../../components/ui";
import { VideoCardView } from "../../components/discover";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { paragraphs } from "../../lib/catalog-logic";
import { space, useDesign } from "../../lib/design";
import { durationMinutes, formatClock, mantraLines, pickText, sortByStart, videoTitle, type MantraLanguage } from "../../lib/library-logic";
import { href } from "../../lib/nav";
import { webLink } from "../../lib/web-link";

/**
 * /library/[slug]: the video's metadata, steps, mantras, bookmarks and related videos. In-app HLS playback needs a native
 * video module that is not part of this build, so "Watch" opens the web player (progress and bookmarks sync via the account).
 */
export default function VideoScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const router = useRouter();
  const { status } = useAuth();
  const { t, locale } = useT();
  const { c, f, type } = useDesign();
  const [lang, setLang] = useState<MantraLanguage>(locale === "hi" ? "hi" : "en");
  const q = useQuery(() => api.discover.library.get(String(slug)), [api, slug]);
  const related = useQuery(() => api.discover.library.related(String(slug)).catch(() => null), [api, slug]);
  const bookmarks = useQuery(() => api.discover.library.bookmarks(String(slug)).catch(() => []), [api, slug, status], status === "authenticated");
  const mine = useQuery(() => api.discover.subscriptions.me().catch(() => null), [api, status], status === "authenticated");

  if (q.loading) return <Screen><Loading /></Screen>;
  if (isApiError(q.error) && q.error.status === 404) return <Screen><Empty title={t("library.unavailable.title")} body={t("library.unavailable.body")} /></Screen>;
  if (q.error || !q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  const v = q.data;
  const title = videoTitle(v, locale);
  const steps = sortByStart(v.markers.steps);
  const mantras = sortByStart(v.markers.mantras);
  const locked = v.access === "premium" && !(mine.data?.premium ?? false);
  const watch = () => void Linking.openURL(webLink(locale, `/library/${v.slug}`));

  return (
    <Screen padded={false}>
      <Stack.Screen options={{ title }} />
      <PujaArt uri={v.posterUrl} height={200} radiusTop={false} />
      <View style={{ padding: space.lg, gap: space.lg }}>
        <View style={{ gap: space.sm }}>
          <Display>{title}</Display>
          <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
            <ModePill icon={v.access === "premium" ? "lock-closed-outline" : "lock-open-outline"} title={t(v.access === "premium" ? "library.card.premium" : "library.card.free")} />
            <ModePill icon="time-outline" title={t("library.card.minutes", { minutes: durationMinutes(v.durationSeconds) })} />
            <ModePill icon="bar-chart-outline" title={t(`library.difficulty.${v.difficulty}`)} />
            {v.deity ? <ModePill icon="sparkles-outline" title={pickText(v.deity.nameEn, v.deity.nameHi, locale)} /> : null}
            {v.festival ? <ModePill icon="calendar-outline" title={pickText(v.festival.nameEn, v.festival.nameHi, locale)} /> : null}
          </View>
        </View>

        {locked && status !== "authenticated" ? (
          <Card>
            <H2>{t("library.signin.title")}</H2>
            <Body small>{t("library.signin.body")}</Body>
            <Button title={t("library.signin.cta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signin" } })} />
          </Card>
        ) : locked ? (
          <Card>
            <H2>{t("library.paywall.title")}</H2>
            <Body small>{t("library.paywall.body")}</Body>
            <Button title={t("library.paywall.cta")} onPress={() => router.push(href("/premium"))} />
          </Card>
        ) : (
          <View style={{ gap: space.sm }}>
            <Button title={t("m.library.watch")} onPress={watch} />
            <Body small muted>{t("m.library.watchNote")}</Body>
          </View>
        )}

        {pickText(v.descriptionEn, v.descriptionHi, locale) ? (
          <View style={{ gap: space.sm }}>
            <H2>{t("library.detail.about")}</H2>
            {paragraphs(pickText(v.descriptionEn, v.descriptionHi, locale)).map((p, i) => <Body key={i}>{p}</Body>)}
          </View>
        ) : null}

        {steps.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <H2>{t("library.steps.title")}</H2>
            {steps.map((s, i) => (
              <Card key={s.id}>
                <Row>
                  <View style={{ width: 56 }}><Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{formatClock(s.startMs)}</Text></View>
                  <View style={{ flex: 1 }}><Body>{i + 1}. {pickText(s.titleEn, s.titleHi, locale)}</Body></View>
                </Row>
              </Card>
            ))}
          </View>
        ) : null}

        {mantras.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <H2>{t("m.library.mantras")}</H2>
            <Row>
              <Chip title={t("library.player.languageHi")} selected={lang === "hi"} onPress={() => setLang("hi")} />
              <Chip title={t("library.player.languageEn")} selected={lang === "en"} onPress={() => setLang("en")} />
            </Row>
            {mantras.map((m) => {
              const lines = mantraLines(m, lang);
              return (
                <Card key={m.id}>
                  <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{formatClock(m.startMs)}</Text>
                  <Text style={{ color: c.text, fontFamily: f.heading, fontSize: 20, lineHeight: 34 }}>{lines.primary}</Text>
                  {lines.secondary.map((line, i) => <Body key={i} small muted>{line}</Body>)}
                </Card>
              );
            })}
          </View>
        ) : null}

        {status === "authenticated" && (bookmarks.data?.length ?? 0) > 0 ? (
          <View style={{ gap: space.sm }}>
            <H2>{t("library.bookmarks.title")}</H2>
            {(bookmarks.data ?? []).map((b) => (
              <Card key={b.id}>
                <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{formatClock(b.positionMs)}</Text>
                <Body small>{b.label || t("library.bookmarks.noLabel")}</Body>
              </Card>
            ))}
          </View>
        ) : null}

        {related.data && (related.data.upsell.bookLive || related.data.upsell.samagri) ? (
          <View style={{ gap: space.sm }}>
            <H2>{t("library.end.title")}</H2>
            {related.data.upsell.bookLive ? (
              <Card>
                <Body bold>{t("library.end.bookLive.title")}</Body>
                <Body small muted>{t("library.end.bookLive.body")}</Body>
                <Button variant="secondary" title={t("library.end.bookLive.cta")} onPress={() => router.push({ pathname: "/book/[slug]", params: { slug: related.data!.upsell.bookLive!.pujaTypeSlug } })} />
              </Card>
            ) : null}
            {related.data.upsell.samagri ? (
              <Card>
                <Body bold>{t("library.end.samagri.title")}</Body>
                <Body small muted>{t("library.end.samagri.body")}</Body>
                <Button variant="secondary" title={t("library.end.samagri.cta")} onPress={() => router.push({ pathname: "/pujas/[slug]", params: { slug: related.data!.upsell.samagri!.pujaTypeSlug } })} />
              </Card>
            ) : null}
          </View>
        ) : null}

        {related.data && related.data.items.length > 0 ? (
          <View style={{ gap: space.md }}>
            <H2>{t("library.detail.more")}</H2>
            {related.data.items.map((r) => <VideoCardView key={r.slug} video={r} onPress={() => router.push(href(`/library/${r.slug}`))} />)}
          </View>
        ) : null}
      </View>
    </Screen>
  );
}
