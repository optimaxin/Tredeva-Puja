"use client";

import { CameraIcon, CheckCircle2Icon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import {
  panditKitsApi,
  parseKitPayload,
  type PanditKitsApi,
  type ScanResult,
} from "@/lib/api/samagri";
import { pickText } from "@/lib/catalog/format";
import { canScanWithCamera } from "@/lib/samagri/scanner";
import { useQrScanner } from "./use-qr-scanner";

/**
 * /pandit/jobs/[bookingId]/kit: collect the samagri kit for a booking by scanning the QR on it.
 * The camera path needs `BarcodeDetector`; typing or pasting the payload printed under the QR
 * always works. The API checks the signature, the booking and the pickup, not this screen.
 */
export function KitScanView({
  bookingId,
  api = panditKitsApi,
  cameraSupported,
}: {
  bookingId: string;
  api?: Pick<PanditKitsApi, "scan">;
  /** Injectable for tests; defaults to feature detection in the browser. */
  cameraSupported?: boolean;
}) {
  const t = useTranslations("kitScan");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [manual, setManual] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [badFormat, setBadFormat] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const supported = cameraSupported ?? canScanWithCamera();

  async function submit(raw: string) {
    const payload = raw.trim();
    setError(null);
    if (!parseKitPayload(payload)) {
      setBadFormat(true);
      return;
    }
    setBadFormat(false);
    setBusy(true);
    try {
      setResult(await api.scan({ payload, bookingId }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const {
    videoRef,
    state: scanState,
    start: startScan,
    stop: stopScan,
  } = useQrScanner(submit);
  const back = (
    <Link
      href={`/pandit/jobs/${encodeURIComponent(bookingId)}`}
      className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
    >
      ← {t("back")}
    </Link>
  );

  return (
    <PanditShell title={t("title")} lead={t("lead")}>
      <div className="flex flex-col gap-6">
        {back}
        {result ? (
          <Card className="flex flex-col gap-4" data-testid="scan-result">
            <h2 className="flex items-center gap-2 type-h3 text-ctx-heading">
              <CheckCircle2Icon aria-hidden="true" className="size-6 text-success" />
              {result.alreadyCollected ? t("alreadyCollected") : t("collected")}
            </h2>
            <p className="type-body text-ctx-body">
              {pickText(result.kit.nameEn, result.kit.nameHi, locale)}
            </p>
            <ul
              className="flex flex-col gap-1 type-body-sm text-ctx-body"
              aria-label={t("items")}
            >
              {result.kit.items.map((i, n) => (
                <li key={`${i.nameEn}-${n}`} className="flex justify-between gap-3">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {pickText(i.nameEn, i.nameHi, locale)}
                  </span>
                  <span className="text-ctx-muted">
                    {i.qty} {i.unit}
                  </span>
                </li>
              ))}
            </ul>
            <p className="type-body-sm text-ctx-muted">{t("customerNotified")}</p>
          </Card>
        ) : (
          <>
            {supported ? (
              <Card className="flex flex-col gap-4" data-testid="camera-card">
                <h2 className="type-h3 text-ctx-heading">{t("camera.title")}</h2>
                <p className="type-body-sm text-ctx-body">{t("camera.body")}</p>
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  aria-label={t("camera.preview")}
                  className={
                    scanState === "scanning"
                      ? "bg-black aspect-square w-full max-w-sm rounded-lg object-cover"
                      : "hidden"
                  }
                />
                {scanState === "denied" ? (
                  <ErrorNotice>{t("camera.denied")}</ErrorNotice>
                ) : null}
                {scanState === "error" ? (
                  <ErrorNotice>{t("camera.failed")}</ErrorNotice>
                ) : null}
                <div className="flex flex-wrap gap-3">
                  {scanState === "scanning" || scanState === "starting" ? (
                    <Button variant="secondary-light" size="sm" onClick={stopScan}>
                      {t("camera.stop")}
                    </Button>
                  ) : (
                    <Button
                      variant="primary-light"
                      size="sm"
                      onClick={() => void startScan()}
                      loading={busy}
                      loadingLabel={t("checking")}
                    >
                      <CameraIcon aria-hidden="true" className="size-5" />
                      {t("camera.start")}
                    </Button>
                  )}
                </div>
              </Card>
            ) : (
              <p className="type-body-sm text-ctx-muted" data-testid="no-camera">
                {t("camera.unsupported")}
              </p>
            )}

            <Card className="flex flex-col gap-4" data-testid="manual-card">
              <h2 className="type-h3 text-ctx-heading">{t("manual.title")}</h2>
              <p className="type-body-sm text-ctx-body">{t("manual.body")}</p>
              <form
                noValidate
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  setShown(true);
                  void submit(manual);
                }}
              >
                <Field
                  label={t("manual.label")}
                  error={
                    (shown && manual.trim() === "") || badFormat
                      ? t("manual.problem")
                      : undefined
                  }
                  required
                >
                  {(p) => (
                    <Input
                      {...p}
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      value={manual}
                      onChange={(e) => {
                        setManual(e.target.value);
                        setBadFormat(false);
                      }}
                    />
                  )}
                </Field>
                <div>
                  <Button
                    type="submit"
                    variant="primary-light"
                    size="sm"
                    loading={busy}
                    loadingLabel={t("checking")}
                  >
                    {t("manual.submit")}
                  </Button>
                </div>
              </form>
            </Card>
            {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
          </>
        )}
      </div>
    </PanditShell>
  );
}
