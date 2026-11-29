"use client";

import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/bookings/money";
import { payloadRows, type PayloadRow } from "@/lib/temple-portal/payload";
import type { PortalRequest } from "@/lib/temple-portal/types";
import { DateTime, StatusBadge } from "./common";

/** A payload field label: the translated name when known, else the raw field name. */
function useFieldLabel() {
  const t = useTranslations("templePortal.payload");
  return (key: string) => (t.has(key as never) ? t(key as never) : key);
}

/** The payload as labelled rows (never raw JSON), shared by the temple's requests and the admin inbox. */
export function PayloadList({ payload }: { payload: Record<string, unknown> }) {
  const t = useTranslations("templePortal.payload");
  const label = useFieldLabel();
  const rows = payloadRows(payload);
  if (rows.length === 0)
    return <p className="type-body-sm text-ctx-muted">{t("none")}</p>;
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[minmax(8rem,12rem)_1fr]">
      {rows.map((row) => (
        <PayloadRowView key={row.key} row={row} label={label(row.key)} />
      ))}
    </dl>
  );
}

function PayloadRowView({ row, label }: { row: PayloadRow; label: string }) {
  const t = useTranslations("templePortal");
  const v = row.value;
  let text: string;
  switch (v.type) {
    case "money":
      text = formatMoney(v.paise);
      break;
    case "number":
      text = String(v.value);
      break;
    case "custom":
      text = t("payload.customAmount");
      break;
    case "modes":
      text = v.modes
        .map((m) =>
          t.has(`requestForm.mode.${m}` as never)
            ? t(`requestForm.mode.${m}` as never)
            : m,
        )
        .join(", ");
      break;
    default:
      text = v.text;
  }
  return (
    <>
      <dt className="type-body-sm text-ctx-muted">{label}</dt>
      <dd className="type-body-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-heading">
        {text}
      </dd>
    </>
  );
}

/** One change request: kind, target, status, the reason, what is being asked, and the decision. */
export function RequestSummary({
  request,
  href,
  actions,
}: {
  request: PortalRequest;
  /** Link the title to the detail page. */
  href?: string;
  actions?: React.ReactNode;
}) {
  const t = useTranslations("templePortal");
  useLocale();
  const title = t(`requestKind.${request.kind}`);
  return (
    <Card className="flex flex-col gap-4" data-testid={`request-${request.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
            {href ? <Link href={href}>{title}</Link> : title}
          </h2>
          {request.targetLabel ? (
            <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-muted">
              {request.targetLabel}
            </p>
          ) : null}
        </div>
        <StatusBadge group="requestStatus" value={request.status} />
      </div>
      <p className="type-body-sm text-ctx-muted">
        {t("requests.filedOn")} <DateTime iso={request.createdAt} />
        {request.requestedByName ? ` · ${request.requestedByName}` : ""}
      </p>
      <div>
        <p className="type-label text-ctx-heading">{t("requests.asked")}</p>
        <PayloadList payload={request.payload} />
      </div>
      <div>
        <p className="type-label text-ctx-heading">{t("requests.reason")}</p>
        <p className="type-body-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
          {request.reason}
        </p>
      </div>
      {request.status === "pending" ? (
        <p className="type-body-sm text-ctx-muted">{t("requests.pendingExplain")}</p>
      ) : null}
      {request.decidedAt ? (
        <div className="rounded-lg bg-cream p-3">
          <p className="type-label text-ctx-heading">
            {t("requests.decidedOn")} <DateTime iso={request.decidedAt} />
          </p>
          {request.decisionNote ? (
            <p className="mt-1 type-body-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
              {request.decisionNote}
            </p>
          ) : null}
        </div>
      ) : null}
      {actions ? <div className="flex flex-wrap gap-3">{actions}</div> : null}
    </Card>
  );
}
