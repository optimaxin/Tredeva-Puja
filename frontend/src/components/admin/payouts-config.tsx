"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  ErrorNotice,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import type { AdminPayoutsApi, PayoutConfigAnswer } from "@/lib/api/payouts";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import {
  bpsToPercentText,
  paiseToRupeeText,
  parseIntIn,
  parsePercentToBps,
  parseRupeesAllowZero,
} from "@/lib/phase9/forms";

const MAX_MIN_PAYOUT = 100_000_000;

/** The versioned payout config: pandit share, hold hours and minimum payout. Each save is a new version. */
export function PayoutsConfigTab({
  config,
  api,
  onSaved,
}: {
  config: PayoutConfigAnswer;
  api: Pick<AdminPayoutsApi, "saveConfig">;
  onSaved: () => Promise<unknown> | void;
}) {
  const t = useTranslations("adminPayouts.config");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const a = config.active.data;
  const [share, setShare] = useState(bpsToPercentText(a.panditShareBps));
  const [hold, setHold] = useState(String(a.holdHours));
  const [min, setMin] = useState(paiseToRupeeText(a.minPayoutPaise));
  const [note, setNote] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const bps = parsePercentToBps(share);
  const hours = parseIntIn(hold, 0, 720);
  const minPaise = parseRupeesAllowZero(min, MAX_MIN_PAYOUT);
  const valid = bps !== null && hours !== null && minPaise !== null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveConfig({
        panditShareBps: bps,
        holdHours: hours,
        minPayoutPaise: minPaise,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      await onSaved();
      setNote("");
      setShown(false);
      setNotice(t("saved"));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-4" data-testid="payout-config">
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <p className="type-body-sm text-ctx-body">{t("body")}</p>
        <form onSubmit={save} noValidate className="grid gap-4 sm:grid-cols-3">
          <Field
            label={t("share")}
            hint={t("shareHint")}
            error={shown && bps === null ? t("problem.share") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={share}
                onChange={(e) => setShare(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("hold")}
            hint={t("holdHint")}
            error={shown && hours === null ? t("problem.hold") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={hold}
                onChange={(e) => setHold(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("min")}
            hint={t("minHint")}
            error={shown && minPaise === null ? t("problem.min") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={min}
                onChange={(e) => setMin(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("note")} className="sm:col-span-3">
            {(p) => (
              <Textarea
                {...p}
                rows={2}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          <div className="sm:col-span-3">
            <Button
              type="submit"
              variant="primary-light"
              size="sm"
              loading={busy}
              loadingLabel={t("saving")}
            >
              {t("save")}
            </Button>
          </div>
        </form>
        {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
        <SuccessNotice message={notice} />
      </Card>
      <section className="flex flex-col gap-3" aria-labelledby="payout-versions">
        <h2 id="payout-versions" className="type-h3 text-ctx-heading">
          {t("versions")}
        </h2>
        <ul className="flex flex-col gap-2" data-testid="config-versions">
          {config.versions.map((v) => (
            <li
              key={v.version}
              className="flex flex-wrap items-center justify-between gap-2 type-body-sm text-ctx-body"
            >
              <span>
                {t("versionRow", {
                  version: v.version,
                  share: bpsToPercentText(v.data.panditShareBps),
                  hours: v.data.holdHours,
                  min: formatMoney(v.data.minPayoutPaise),
                })}{" "}
                · {formatDateTimeIst(v.createdAt, locale)}
              </span>
              <span className="flex gap-2">
                {v.isActive ? <Badge variant="success">{t("active")}</Badge> : null}
                {v.isPlaceholder ? (
                  <Badge variant="warning">{t("placeholder")}</Badge>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
