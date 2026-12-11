import { Stack, useRouter } from "expo-router";
import { Body, Empty, ErrorState, Loading, Screen } from "../../components/ui";
import { NavCard } from "../../components/discover";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { formatDateRange } from "../../lib/catalog-logic";
import { pick } from "../../lib/format";
import { href } from "../../lib/nav";

/** /festivals: every festival with its dates (GET /catalog/festivals). */
export default function Festivals() {
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const q = useQuery(() => api.discover.catalog.festivals(), [api]);
  return (
    <Screen>
      <Stack.Screen options={{ title: t("catalog.festivals.eyebrow") }} />
      <Body muted>{t("catalog.festivals.lead")}</Body>
      {q.loading ? <Loading /> : null}
      {q.error ? <ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /> : null}
      {q.data && q.data.length === 0 ? <Empty title={t("catalog.festivals.emptyTitle")} body={t("catalog.festivals.emptyBody")} /> : null}
      {(q.data ?? []).map((fest) => (
        <NavCard
          key={fest.id}
          icon="calendar-outline"
          title={pick(locale, fest.nameEn, fest.nameHi)}
          meta={formatDateRange(fest.startsOn, fest.endsOn, locale)}
          body={pick(locale, fest.descriptionEn, fest.descriptionHi)}
          onPress={() => router.push(href(`/festivals/${fest.slug}`))}
        />
      ))}
    </Screen>
  );
}
