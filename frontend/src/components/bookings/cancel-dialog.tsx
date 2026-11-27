"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  bookingsApi as defaultApi,
  type BookingDetail,
  type BookingsApi,
  type CancelPreview,
  type RefundPreview,
} from "@/lib/api/bookings";
import { IdentityApiError } from "@/lib/api/identity";
import { formatBps, formatMoney } from "@/lib/bookings/money";

export const CANCEL_REASON_MAX = 500;

/** Shown when the preview says `canCancel: false` (the same copy as a 409 NOT_CANCELLABLE). */
const NOT_CANCELLABLE = new IdentityApiError({
  status: 409,
  code: "NOT_CANCELLABLE",
  message: "Not cancellable",
});

type PreviewState =
  | { status: "loading" }
  | { status: "ready"; preview: CancelPreview }
  | { status: "error"; error: unknown };

/** What a cancel would refund right now, in words. Exported for tests. */
export function RefundPreviewText({ preview }: { preview: RefundPreview }) {
  const t = useTranslations("booking.detail.cancel");
  if (preview.capturedPaise <= 0)
    return <p data-testid="refund-none">{t("nothingCharged")}</p>;
  if (preview.amountPaise <= 0) return <p data-testid="refund-none">{t("noRefund")}</p>;
  return (
    <div className="flex flex-col gap-1" data-testid="refund-preview">
      <p className="type-h3 text-ctx-heading">
        {t("refundAmount", { amount: formatMoney(preview.amountPaise) })}
      </p>
      <p className="type-body-sm text-ctx-muted">
        {t("refundShare", {
          percent: formatBps(preview.percentBps),
          paid: formatMoney(preview.capturedPaise),
        })}
      </p>
      {preview.requiresApproval ? (
        <p className="type-body-sm text-ctx-muted">{t("needsApproval")}</p>
      ) : null}
      <p className="type-body-sm text-ctx-muted">{t("refundWhere")}</p>
    </div>
  );
}

/**
 * Confirm dialog for cancelling a booking: shows the refund the policy gives right now (from
 * GET /bookings/:id/cancel-preview) before anything is cancelled, and asks for a reason.
 */
export function CancelDialog({
  booking,
  open,
  onOpenChange,
  onCancelled,
  api = defaultApi,
}: {
  booking: BookingDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCancelled: (booking: BookingDetail) => void;
  api?: Pick<BookingsApi, "cancelPreview" | "cancel">;
}) {
  const t = useTranslations("booking.detail.cancel");
  const describe = useIdentityErrorMessage();
  const [preview, setPreview] = useState<PreviewState>({ status: "loading" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api.cancelPreview(booking.id).then(
      (p) => !cancelled && setPreview({ status: "ready", preview: p }),
      (e: unknown) => !cancelled && setPreview({ status: "error", error: e }),
    );
    return () => {
      cancelled = true;
    };
  }, [open, api, booking.id]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.cancel(booking.id, reason.trim());
      onCancelled(result.booking);
      onOpenChange(false);
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) {
          setPreview({ status: "loading" });
          setReason("");
          setError(null);
        }
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="bottom"
        closeLabel={t("close")}
        className="surface-light rounded-t-2xl sm:rounded-2xl mx-auto max-h-[90dvh] max-w-lg overflow-y-auto bg-warm-white p-2 text-ink sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
      >
        <SheetHeader>
          <SheetTitle>{t("title", { code: booking.code })}</SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 type-body text-ctx-body">
          <h3 className="type-label text-ctx-heading">{t("previewTitle")}</h3>
          {preview.status === "loading" ? (
            <p role="status" className="text-ctx-muted">
              {t("loadingPreview")}
            </p>
          ) : null}
          {preview.status === "error" ? (
            <ErrorNotice>{describe(preview.error)}</ErrorNotice>
          ) : null}
          {preview.status === "ready" ? (
            preview.preview.canCancel ? (
              <RefundPreviewText preview={preview.preview.refundPreview} />
            ) : (
              <p data-testid="not-cancellable">{describe(NOT_CANCELLABLE)}</p>
            )
          ) : null}

          <Field label={t("reasonLabel")} hint={t("reasonHint")} required>
            {(p) => (
              <Textarea
                {...p}
                value={reason}
                maxLength={CANCEL_REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        </div>
        <SheetFooter className="sm:flex-row sm:justify-end">
          <Button
            variant="secondary-light"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {t("keep")}
          </Button>
          <Button
            variant="primary-light"
            onClick={confirm}
            loading={busy}
            loadingLabel={t("cancelling")}
            disabled={
              preview.status !== "ready" ||
              !preview.preview.canCancel ||
              reason.trim().length === 0
            }
          >
            {t("confirm")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
