"use client";

import { ClockIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { useNow } from "@/components/bookings/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/field";
import { useRouter } from "@/i18n/navigation";
import {
  REJECT_NOTE_MAX,
  REJECT_REASONS,
  type Offer,
  type PanditJobsApi,
  type RejectReason,
} from "@/lib/api/pandit-jobs";
import { errorCode } from "@/lib/api/bookings";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { formatCountdown, offerFraction, secondsLeft } from "@/lib/pandit/jobs";

type Api = Pick<PanditJobsApi, "accept" | "reject">;

/** One live offer: a 60 s countdown driven by `expiresAt`, accept, and reject with a reason. */
export function OfferCard({
  offer,
  api,
  onGone,
}: {
  offer: Offer;
  api: Api;
  /** Called when the offer is no longer actionable (accepted, rejected, expired, taken). */
  onGone: (offerId: string) => void;
}) {
  const t = useTranslations("jobs.offers");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const router = useRouter();
  const now = useNow(true, 1000);
  const left = secondsLeft(offer.expiresAt, now);
  const expired = left <= 0;
  const [busy, setBusy] = useState<"accept" | "reject" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState<RejectReason>("busy");
  const [note, setNote] = useState("");
  const name = pickText(offer.puja.nameEn, offer.puja.nameHi, locale);

  async function accept() {
    setBusy("accept");
    setError(null);
    try {
      const job = await api.accept(offer.id);
      onGone(offer.id);
      router.push(`/pandit/jobs/${job.bookingId}`);
    } catch (e) {
      setError(e);
      const code = errorCode(e);
      if (
        code === "OFFER_EXPIRED" ||
        code === "OFFER_TAKEN" ||
        code === "PANDIT_UNAVAILABLE"
      )
        setTimeout(() => onGone(offer.id), 4000);
    } finally {
      setBusy(null);
    }
  }

  async function reject(event: FormEvent) {
    event.preventDefault();
    setBusy("reject");
    setError(null);
    try {
      await api.reject(offer.id, { reason, note });
      onGone(offer.id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="flex flex-col gap-4" data-testid={`offer-${offer.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">{name}</h3>
          <p className="type-body-sm text-ctx-muted">
            {formatDateTimeIst(offer.scheduledFor, locale)} ·{" "}
            {t("duration", { minutes: offer.durationMinutes })}
          </p>
        </div>
        <Badge variant={expired ? "neutral" : "warning"}>
          <ClockIcon aria-hidden="true" />
          <span data-testid="offer-countdown" aria-hidden={!expired || undefined}>
            {expired ? t("expired") : formatCountdown(left)}
          </span>
        </Badge>
      </div>
      <progress
        className="h-2 w-full overflow-hidden rounded-pill accent-[var(--gold,#c9a227)]"
        max={1}
        value={offerFraction(left)}
        aria-label={t("timeLeft", { seconds: left })}
      />
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 type-body">
        <dt className="text-ctx-muted">{t("mode")}</dt>
        <dd>{t(`modes.${offer.mode}`)}</dd>
        <dt className="text-ctx-muted">{t("area")}</dt>
        <dd>
          {offer.area.city}
          {offer.area.pincode ? ` ${offer.area.pincode}` : ""}
        </dd>
        {offer.distanceKm !== null ? (
          <>
            <dt className="text-ctx-muted">{t("distance")}</dt>
            <dd>{t("km", { km: Math.round(offer.distanceKm * 10) / 10 })}</dd>
          </>
        ) : null}
      </dl>
      <p className="type-body-sm text-ctx-muted">{t("addressLater")}</p>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      {rejecting ? (
        <form
          onSubmit={reject}
          className="flex flex-col gap-4"
          aria-label={t("rejectTitle")}
        >
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-2 type-label text-ctx-heading">
              {t("rejectTitle")}
            </legend>
            {REJECT_REASONS.map((r) => (
              <label
                key={r}
                className="flex min-h-11 cursor-pointer items-center gap-3 type-body"
              >
                <input
                  type="radio"
                  name={`reason-${offer.id}`}
                  value={r}
                  checked={reason === r}
                  onChange={() => setReason(r)}
                  className="size-5 accent-[var(--gold,#c9a227)]"
                />
                {t(`reasons.${r}`)}
              </label>
            ))}
          </fieldset>
          <Field label={t("note")} hint={t("noteHint", { max: REJECT_NOTE_MAX })}>
            {(p) => (
              <Textarea
                {...p}
                value={note}
                maxLength={REJECT_NOTE_MAX}
                rows={2}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              type="submit"
              variant="primary-light"
              loading={busy === "reject"}
              loadingLabel={t("rejecting")}
              disabled={busy !== null}
            >
              {t("rejectConfirm")}
            </Button>
            <Button
              type="button"
              variant="secondary-light"
              onClick={() => setRejecting(false)}
              disabled={busy !== null}
            >
              {t("back")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            variant="primary-light"
            onClick={() => void accept()}
            loading={busy === "accept"}
            loadingLabel={t("accepting")}
            disabled={expired || busy !== null}
          >
            {t("accept")}
          </Button>
          <Button
            variant="secondary-light"
            onClick={() => setRejecting(true)}
            disabled={expired || busy !== null}
          >
            {t("reject")}
          </Button>
        </div>
      )}
    </Card>
  );
}
