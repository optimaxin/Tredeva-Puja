"use client";

import { ShieldCheckIcon, ShieldXIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Card } from "@/components/ui/card";
import {
  parseKitPayload,
  verifyApi,
  type VerifyApi,
  type VerifyResult,
} from "@/lib/api/samagri";
import { formatDate } from "@/components/pandit/format";
import { pickText } from "@/lib/catalog/format";

/**
 * /verify/[code]: anyone who scans the QR on a kit sees whether it is a genuine Tredeva kit. The
 * answer is VALID with the kit contents, or one neutral "not valid" answer (never why).
 */
export function VerifyView({
  code,
  api = verifyApi,
}: {
  code: string;
  api?: Pick<VerifyApi, "verify">;
}) {
  const t = useTranslations("verify");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  // The QR holds `TK1.<code>.<signature>`; the page takes either that or the bare code.
  const lookup = parseKitPayload(code)?.code ?? code;
  const load = useCallback(() => api.verify(lookup), [api, lookup]);
  const { state, reload } = useResource<VerifyResult>(load);

  if (state.status === "loading") return <ListSkeleton rows={2} label={t("checking")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  if (!state.data.valid)
    return (
      <Card className="flex flex-col gap-3" data-testid="verify-invalid">
        <h2 className="flex items-center gap-2 type-h2 text-ctx-heading">
          <ShieldXIcon aria-hidden="true" className="size-7 text-ctx-error" />
          {t("invalid.title")}
        </h2>
        <p className="type-body text-ctx-body">{t("invalid.body")}</p>
      </Card>
    );
  const { kit, pickupPoint, issuedAt } = state.data.data;
  return (
    <Card className="flex flex-col gap-4" data-testid="verify-valid">
      <h2 className="flex items-center gap-2 type-h2 text-ctx-heading">
        <ShieldCheckIcon aria-hidden="true" className="size-7 text-success" />
        {t("valid.title")}
      </h2>
      <p className="type-body text-ctx-body">{t("valid.body")}</p>
      <p className="type-h3 text-ctx-heading">
        {pickText(kit.nameEn, kit.nameHi, locale)}
      </p>
      <ul
        className="flex flex-col gap-1 type-body-sm text-ctx-body"
        aria-label={t("items")}
      >
        {kit.items.map((i, n) => (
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
      <p className="type-body-sm text-ctx-muted">
        {t("valid.meta", { city: pickupPoint.city, date: formatDate(issuedAt, locale) })}
      </p>
    </Card>
  );
}
