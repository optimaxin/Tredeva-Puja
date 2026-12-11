import { Stack, useRouter } from "expo-router";
import { useAuth } from "@tredeva/app-kit";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { Body, Button, Chip, Empty, ErrorState, Field, H2, Loading, Row, Screen } from "../../components/ui";
import { VideoCardView } from "../../components/discover";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { usePaged } from "../../hooks/use-paged";
import { space, useDesign } from "../../lib/design";
import { pick } from "../../lib/format";
import { activeFilterCount, EMPTY_FILTERS, filtersToParams, hasActiveFilters, type LibraryFilterState } from "../../lib/library-filters";
import { href } from "../../lib/nav";
import { DIFFICULTIES, VIDEO_ACCESS } from "../../lib/types-discover";

/** /library: the recorded-puja videos with search and deity / puja / festival / difficulty / access filters. */
export default function Library() {
  const api = useApi();
  const router = useRouter();
  const { status } = useAuth();
  const { t, locale } = useT();
  const { c, type } = useDesign();
  const [filters, setFilters] = useState<LibraryFilterState>(EMPTY_FILTERS);
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  // Debounce the text search like the other searches (the API is hit once typing pauses).
  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.q === term ? f : { ...f, q: term.slice(0, 100) })), 300);
    return () => clearTimeout(id);
  }, [term]);
  const set = <K extends keyof LibraryFilterState>(k: K, v: LibraryFilterState[K]) => setFilters((f) => ({ ...f, [k]: f[k] === v ? ("" as LibraryFilterState[K]) : v }));

  const deities = useQuery(() => api.discover.catalog.deities(), [api]);
  const festivals = useQuery(() => api.discover.catalog.festivals(), [api]);
  const pujas = useQuery(async () => {
    const out: { slug: string; nameEn: string; nameHi: string }[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const r: Awaited<ReturnType<typeof api.discover.catalog.pujas>> = await api.discover.catalog.pujas({ cursor, limit: 50 });
      out.push(...r.items);
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    return out;
  }, [api], open);
  const cont = useQuery(() => api.discover.library.continueWatching().catch(() => []), [api, status], status === "authenticated");
  const list = usePaged((cursor) => api.discover.library.list(filtersToParams(filters, cursor)), [api, JSON.stringify(filters)]);
  const count = activeFilterCount(filters);
  const go = (slug: string) => router.push(href(`/library/${slug}`));

  return (
    <Screen>
      <Stack.Screen options={{ title: t("library.hero.crumb") }} />
      <Body muted>{t("library.hero.lead")}</Body>
      <Field label={t("library.filters.search")} placeholder={t("library.filters.searchPlaceholder")} value={term} onChangeText={setTerm} returnKeyType="search" autoCorrect={false} />
      <Row wrap>
        <Chip title={count ? t("m.library.filtersActive", { count }) : t("m.library.filters")} selected={open || count > 0} onPress={() => setOpen((v) => !v)} />
        {hasActiveFilters(filters) ? <Chip title={t("library.filters.clear")} onPress={() => { setFilters(EMPTY_FILTERS); setTerm(""); }} /> : null}
      </Row>
      {open ? (
        <View style={{ gap: space.md }}>
          <Text style={[type("caption"), { color: c.textMuted }]}>{t("library.filters.deity")}</Text>
          <Row wrap>{(deities.data ?? []).map((d) => <Chip key={d.slug} title={pick(locale, d.nameEn, d.nameHi)} selected={filters.deity === d.slug} onPress={() => set("deity", d.slug)} />)}</Row>
          <Text style={[type("caption"), { color: c.textMuted }]}>{t("library.filters.puja")}</Text>
          {pujas.loading ? <Loading /> : <Row wrap>{(pujas.data ?? []).map((p) => <Chip key={p.slug} title={pick(locale, p.nameEn, p.nameHi)} selected={filters.puja === p.slug} onPress={() => set("puja", p.slug)} />)}</Row>}
          <Text style={[type("caption"), { color: c.textMuted }]}>{t("library.filters.festival")}</Text>
          <Row wrap>{(festivals.data ?? []).map((x) => <Chip key={x.slug} title={pick(locale, x.nameEn, x.nameHi)} selected={filters.festival === x.slug} onPress={() => set("festival", x.slug)} />)}</Row>
          <Text style={[type("caption"), { color: c.textMuted }]}>{t("library.filters.difficulty")}</Text>
          <Row wrap>{DIFFICULTIES.map((d) => <Chip key={d} title={t(`library.difficulty.${d}`)} selected={filters.difficulty === d} onPress={() => set("difficulty", d)} />)}</Row>
          <Text style={[type("caption"), { color: c.textMuted }]}>{t("library.filters.access")}</Text>
          <Row wrap>{VIDEO_ACCESS.map((a) => <Chip key={a} title={t(`library.filters.${a}`)} selected={filters.access === a} onPress={() => set("access", a)} />)}</Row>
        </View>
      ) : null}

      {status === "authenticated" && (cont.data?.length ?? 0) > 0 && !hasActiveFilters(filters) ? (
        <View style={{ gap: space.md }}>
          <H2>{t("library.continue.title")}</H2>
          {(cont.data ?? []).map((v) => <VideoCardView key={v.slug} video={v} onPress={() => go(v.slug)} />)}
        </View>
      ) : null}

      <H2>{t("library.list.label")}</H2>
      {list.loading ? <Loading label={t("library.list.loading")} /> : null}
      {list.error ? <ErrorState message={`${t("library.list.error")} ${errorMessage(t, list.error)}`} onRetry={list.reload} /> : null}
      {!list.loading && !list.error && list.items.length === 0 ? <Empty title={t(hasActiveFilters(filters) ? "library.list.emptyFiltered" : "library.list.empty")} /> : null}
      {list.items.map((v) => <VideoCardView key={v.slug} video={v} onPress={() => go(v.slug)} />)}
      {list.loadingMore ? <Loading /> : null}
      {list.hasMore && !list.loadingMore ? <Button variant="secondary" title={t("library.list.loadMore")} onPress={list.loadMore} /> : null}
    </Screen>
  );
}
