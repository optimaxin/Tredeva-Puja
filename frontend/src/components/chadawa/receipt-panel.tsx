"use client";

import { DownloadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { templesApi, type TemplesApi } from "@/lib/api/temples";
import { saveBlob } from "@/lib/bookings/download";
import type { ChadawaView } from "@/lib/temples/types";

export type ReceiptState = "preparing" | "ready";

/** Whether the receipt PDF exists yet. (Whether it was e-mailed is only known to admins.) */
export function receiptState(view: Pick<ChadawaView, "receipt">): ReceiptState {
  return view.receipt.available ? "ready" : "preparing";
}

/**
 * The receipt: its number, a hint on where it is (it is e-mailed when made; customers cannot resend, so if
 * the e-mail has not arrived they download it here or ask support), and the owner-only PDF download.
 */
export function ReceiptPanel({
  view,
  api = templesApi,
}: {
  view: ChadawaView;
  api?: Pick<TemplesApi, "receipt">;
}) {
  const t = useTranslations("chadawa.receipt");
  const describe = useIdentityErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (view.status !== "paid") return null;
  const state = receiptState(view);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      saveBlob(await api.receipt(view.id), `offering-receipt-${view.reference}.pdf`);
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={`receipt-${view.id}`}
      className="flex flex-col gap-3"
      data-testid="receipt-panel"
    >
      <h3 id={`receipt-${view.id}`} className="type-h3 text-ctx-heading">
        {t("title")}
      </h3>
      {view.receipt.number ? (
        <p className="type-body-sm text-ctx-muted">
          {t("number", { number: view.receipt.number })}
        </p>
      ) : null}
      <p className="type-body text-ctx-body" data-testid="receipt-hint">
        {state === "ready" ? t("ready") : t("preparing")}
      </p>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      {state !== "preparing" ? (
        <Button
          variant="secondary-light"
          size="sm"
          className="self-start"
          onClick={() => void download()}
          loading={busy}
          loadingLabel={t("downloading")}
        >
          <DownloadIcon aria-hidden="true" className="size-4" />
          {t("download")}
        </Button>
      ) : null}
    </section>
  );
}
