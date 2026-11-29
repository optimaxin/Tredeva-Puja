"use client";

import { useLocale, useTranslations } from "next-intl";
import { formatMoney } from "@/lib/bookings/money";
import { pickName, templeName } from "@/lib/temples/format";
import { readNames } from "@/lib/temples/sankalp";
import type { ChadawaView } from "@/lib/temples/types";

/** A finished chadawa: temple, offering, the two amounts on separate lines, the total and the sankalp names. */
export function ChadawaLines({ view }: { view: ChadawaView }) {
  const t = useTranslations("chadawa.view");
  const locale = useLocale();
  const names = readNames(view.sankalpNames);
  return (
    <div className="flex flex-col gap-4" data-testid="chadawa-lines">
      <dl className="grid gap-2 type-body text-ctx-body">
        <div className="flex flex-wrap justify-between gap-x-4">
          <dt className="text-ctx-muted">{t("temple")}</dt>
          <dd className="[overflow-wrap:anywhere]">{templeName(view.temple, locale)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-4">
          <dt className="text-ctx-muted">{t("offering")}</dt>
          <dd className="[overflow-wrap:anywhere]">
            {pickName(view.offering.name, view.offering.nameHi, locale)}
          </dd>
        </div>
        {names.length > 0 ? (
          <div className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-ctx-muted">{t("names")}</dt>
            <dd className="[overflow-wrap:anywhere]">{names.join(", ")}</dd>
          </div>
        ) : null}
      </dl>
      <dl className="flex flex-col gap-2 border-t border-ctx-line pt-3">
        <div
          className="flex items-baseline justify-between gap-4 type-body text-ctx-body"
          data-testid="view-offering"
        >
          <dt>{t("offeringAmount")}</dt>
          <dd className="font-ui tabular-nums">{formatMoney(view.offeringPaise)}</dd>
        </div>
        <div
          className="flex items-baseline justify-between gap-4 type-body text-ctx-body"
          data-testid="view-fee"
        >
          <dt>{t("fee")}</dt>
          <dd className="font-ui tabular-nums">{formatMoney(view.feePaise)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t border-ctx-line pt-3">
          <dt className="type-h3 text-ctx-heading">{t("total")}</dt>
          <dd className="type-numeral text-2xl text-ctx-heading" data-testid="view-total">
            {formatMoney(view.totalPaise)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
