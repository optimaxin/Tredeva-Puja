import { useRouter } from "expo-router";
import { useState } from "react";
import { Modal, Text, TextInput, View } from "react-native";
import { isApiError } from "@tredeva/shared";
import { radii, spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { REJECT_NOTE_MAX, type Offer, type RejectReason } from "../api";
import { errorKey } from "../lib/error-keys";
import { useOffers } from "../state/offers";
import { useStrings, type StringKey } from "../strings";
import { OfferSummary } from "./offer-card";
import { Banner, BigButton } from "./ui";

const REASONS: { reason: RejectReason; key: StringKey }[] = [
  { reason: "busy", key: "reasonBusy" },
  { reason: "too_far", key: "reasonTooFar" },
  { reason: "personal", key: "reasonPersonal" },
  { reason: "other", key: "reasonOther" },
];

/**
 * Full-screen overlay over whatever screen is open: the offer, a countdown, a big Accept and a Decline that asks why.
 * It appears with the alarm sound (offers context) and stays until answered, dismissed or expired.
 */
export function OfferAlertHost() {
  const { alerting, accept, decline, dismissAlert } = useOffers();
  return alerting ? <OfferAlertModal offer={alerting} accept={accept} decline={decline} dismiss={dismissAlert} /> : null;
}

function OfferAlertModal({
  offer,
  accept,
  decline,
  dismiss,
}: {
  offer: Offer;
  accept: (o: Offer) => Promise<{ bookingId: string }>;
  decline: (o: Offer, r: RejectReason, note?: string) => Promise<void>;
  dismiss: () => void;
}) {
  const theme = useTheme();
  const router = useRouter();
  const { t } = useStrings();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={dismiss}>
      <View style={{ flex: 1, backgroundColor: theme.background, padding: spacing.xl, paddingTop: spacing.xxl * 1.5, justifyContent: "space-between" }}>
        <View>
          <Text accessibilityRole="header" style={{ color: theme.accent, fontSize: 18, fontWeight: "700", marginBottom: spacing.md }}>
            {t("offerTitle")}
          </Text>
          <OfferSummary offer={offer} big />
          {error ? <Banner tone="error">{t(error as StringKey)}</Banner> : null}
        </View>
        {asking ? (
          <View>
            <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700", marginBottom: spacing.md }}>{t("declineWhy")}</Text>
            <TextInput
              accessibilityLabel={t("declineNote")}
              placeholder={t("declineNote")}
              placeholderTextColor={theme.textMuted}
              value={note}
              onChangeText={(v) => setNote(v.slice(0, REJECT_NOTE_MAX))}
              maxLength={REJECT_NOTE_MAX}
              style={{ minHeight: 56, fontSize: 17, color: theme.text, borderColor: theme.border, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.lg, marginBottom: spacing.md, backgroundColor: theme.surface }}
            />
            {REASONS.map((r) => (
              <BigButton key={r.reason} variant="secondary" label={t(r.key)} busy={busy} onPress={() => void run(() => decline(offer, r.reason, note))} />
            ))}
            <BigButton variant="secondary" label={t("cancel")} onPress={() => setAsking(false)} />
          </View>
        ) : (
          <View>
            <BigButton
              label={t("accept")}
              busy={busy}
              onPress={() =>
                void run(async () => {
                  const job = await accept(offer);
                  router.push({ pathname: "/job/[bookingId]", params: { bookingId: job.bookingId } });
                })
              }
            />
            <BigButton variant="danger" label={t("decline")} disabled={busy} onPress={() => setAsking(true)} />
            <BigButton variant="secondary" label={t("close")} disabled={busy} onPress={dismiss} />
          </View>
        )}
      </View>
    </Modal>
  );
}
