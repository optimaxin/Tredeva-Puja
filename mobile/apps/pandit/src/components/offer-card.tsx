import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useI18n, useTheme } from "@tredeva/app-kit";
import type { Offer } from "../api";
import { formatCountdown, secondsLeft } from "../lib/offers";
import { useCat } from "../hooks/use-cat";
import { useStrings } from "../strings";
import { Card, Row, useNow } from "./ui";

export function formatWhen(iso: string, locale: "hi" | "en"): string {
  try {
    return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export const pujaName = (p: { nameEn: string; nameHi: string }, locale: "hi" | "en") => (locale === "hi" ? p.nameHi || p.nameEn : p.nameEn);

export function OfferSummary({ offer, big }: { offer: Offer; big?: boolean }) {
  const theme = useTheme();
  const { t, locale } = useStrings();
  const { c } = useCat();
  const now = useNow();
  const left = secondsLeft(offer.expiresAt, now);
  return (
    <View>
      <Text style={{ color: theme.text, fontSize: big ? 30 : 22, fontWeight: "700", marginBottom: spacing.sm }}>{pujaName(offer.puja, locale)}</Text>
      <Row label={c("jobs.offers.mode")} value={c(`jobs.offers.modes.${offer.mode}`)} />
      <Row label={t("when")} value={formatWhen(offer.scheduledFor, locale)} />
      <Row label={t("duration")} value={`${offer.durationMinutes} ${t("minutes")}`} />
      <Row label={t("address")} value={[offer.area.city, offer.area.pincode].filter(Boolean).join(" ")} />
      {offer.mode === "offline" ? <Text style={{ color: theme.textMuted, fontSize: 14, marginBottom: spacing.sm }}>{c("jobs.offers.addressLater")}</Text> : null}
      {offer.distanceKm !== null ? <Row label={t("distance")} value={`${offer.distanceKm.toFixed(1)} ${t("km")}`} /> : null}
      <Text accessibilityLiveRegion="polite" style={{ color: left <= 30 ? theme.danger : theme.accent, fontSize: big ? 34 : 22, fontWeight: "700", marginTop: spacing.sm }}>
        {t("timeLeft")}: {formatCountdown(left)}
      </Text>
    </View>
  );
}

export function OfferCard({ offer, children }: { offer: Offer; children?: React.ReactNode }) {
  return (
    <Card>
      <OfferSummary offer={offer} />
      {children}
    </Card>
  );
}

void useI18n;
