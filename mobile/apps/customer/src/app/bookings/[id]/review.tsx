import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { isApiError } from "@tredeva/shared";
import { Badge, Body, Button, Card, Chip, ErrorState, Field, H1, H2, Loading, Row, Screen } from "../../../components/ui";
import { Stars, SuccessNote } from "../../../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../../../hooks/use-account";
import { errorMessage, useApi, useQuery } from "../../../hooks/use-customer";
import { groupTags, toggleTag } from "../../../lib/booking-account";
import { pick } from "../../../lib/format";
import { STATUS_TONE } from "../../../lib/status";
import { formatDateTimeIst } from "../../../lib/time";
import { REVIEW_TEXT_MAX, type ReviewTag, type ReviewView } from "../../../lib/types-account";
import { space, useDesign } from "../../../lib/design";

/** Rate a completed puja: one review per booking, within 14 days (the API enforces the window). */
export default function ReviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookingId = String(id);
  const router = useRouter();
  const api = useAccountApi();
  const bookings = useApi().bookings;
  const { t, locale } = useTA();
  const q = useQuery(async () => {
    const [booking, tags, review] = await Promise.all([
      bookings.get(bookingId),
      api.reviews.tags(),
      // 404 = no review yet, which is the normal case here.
      api.reviews.get(bookingId).catch((e: unknown) => {
        if (isApiError(e) && e.status === 404) return null;
        throw e;
      }),
    ]);
    return { booking, tags, review };
  }, [api, bookings, bookingId]);
  const [saved, setSaved] = useState<ReviewView | null>(null);
  const title = <ScreenTitle title={t("reviews.pageTitle")} />;

  if (q.loading && !q.data) return <Screen>{title}<Loading label={t("reviews.loading")} /></Screen>;
  if (!q.data) return <Screen>{title}<ErrorState message={`${t("reviews.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} /></Screen>;
  const { booking, tags } = q.data;
  const review = saved ?? q.data.review;
  const canWrite = booking.status === "completed";
  return (
    <Screen>
      {title}
      <Body muted small>{t("reviews.lead")}</Body>
      {saved ? <SuccessNote message={t("reviews.thanks")} /> : null}
      {review ? (
        <ExistingReview review={review} tags={tags} />
      ) : canWrite ? (
        <ReviewForm bookingId={booking.id} code={booking.code} name={pick(locale, booking.pujaType.nameEn, booking.pujaType.nameHi)} tags={tags} onSaved={setSaved} />
      ) : (
        <Card>
          <Badge title={t(`booking.status.${booking.status}`)} tone={STATUS_TONE[booking.status] ?? "neutral"} />
          <Body>{t("reviews.notYet")}</Body>
        </Card>
      )}
      <Button variant="secondary" title={t("reviews.back")} onPress={() => router.back()} />
    </Screen>
  );
}

function ExistingReview({ review, tags }: { review: ReviewView; tags: ReviewTag[] }) {
  const { t, locale } = useTA();
  const labelOf = (key: string) => { const tag = tags.find((x) => x.key === key); return tag ? pick(locale, tag.labelEn, tag.labelHi) : key; };
  return (
    <Card>
      <H2>{t("reviews.yours")}</H2>
      <Stars value={review.rating} label={(n) => t("reviews.starsLabel", { count: n })} />
      {review.tags.length > 0 ? <Row wrap>{review.tags.map((k) => <Badge key={k} title={labelOf(k)} tone="neutral" />)}</Row> : null}
      {review.text ? <Body>{review.text}</Body> : null}
      <Body small muted>{t("reviews.writtenOn", { date: formatDateTimeIst(review.createdAt, locale) })}</Body>
    </Card>
  );
}

function ReviewForm({ bookingId, code, name, tags, onSaved }: { bookingId: string; code: string; name: string; tags: ReviewTag[]; onSaved: (r: ReviewView) => void }) {
  const api = useAccountApi();
  const { t, locale } = useTA();
  const { c } = useDesign();
  const [rating, setRating] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const groups = groupTags(tags);

  async function submit() {
    setShown(true);
    if (rating < 1) return;
    setBusy(true);
    setError(null);
    try {
      const trimmed = text.trim();
      onSaved(await api.reviews.create(bookingId, { rating, tags: picked, ...(trimmed ? { text: trimmed } : {}) }));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  const group = (heading: string, list: ReviewTag[]) => list.length === 0 ? null : (
    <View style={{ gap: space.sm }}>
      <Body bold>{heading}</Body>
      <Row wrap>{list.map((tag) => <Chip key={tag.key} title={pick(locale, tag.labelEn, tag.labelHi)} selected={picked.includes(tag.key)} onPress={() => setPicked((p) => toggleTag(p, tag.key))} />)}</Row>
    </View>
  );
  return (
    <Card style={{ gap: space.lg }}>
      <View>
        <H1>{name}</H1>
        <Body small muted>{t("reviews.code", { code })}</Body>
      </View>
      <View>
        <Body bold>{t("reviews.rating")}</Body>
        <Stars value={rating} onChange={setRating} label={(n) => t("reviews.starsLabel", { count: n })} />
        {shown && rating < 1 ? <Body small style={{ color: c.error }}>{t("reviews.ratingRequired")}</Body> : null}
      </View>
      {group(t("reviews.goodTags"), groups.positive)}
      {group(t("reviews.concernTags"), groups.negative)}
      {group(t("reviews.otherTags"), groups.other)}
      <Field label={t("reviews.text")} value={text} onChangeText={setText} multiline maxLength={REVIEW_TEXT_MAX} />
      <Body small muted>{t("reviews.textHint", { max: REVIEW_TEXT_MAX })}</Body>
      <Body small muted>{t("reviews.pointsNote")}</Body>
      {error ? <ErrorState message={errorMessage(t, error)} /> : null}
      <Button title={busy ? t("reviews.sending") : t("reviews.submit")} busy={busy} onPress={() => void submit()} />
    </Card>
  );
}
