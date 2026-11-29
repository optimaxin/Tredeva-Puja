"use client";

import { CheckCircle2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { ChadawaView } from "@/lib/temples/types";
import { ChadawaLines } from "./chadawa-lines";
import { ReceiptPanel } from "./receipt-panel";

/** The screen after a verified payment: the reference, what was sent, and where the receipt is. */
export function ChadawaSuccess({ view }: { view: ChadawaView }) {
  const t = useTranslations("chadawa.success");
  return (
    <Card className="flex max-w-3xl flex-col gap-6" data-testid="chadawa-success">
      <div className="flex items-start gap-4">
        <CheckCircle2Icon
          aria-hidden="true"
          className="size-10 shrink-0 text-success-ink"
        />
        <div className="flex flex-col gap-2">
          <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
          <p className="type-body text-ctx-body">{t("lead")}</p>
          <p className="type-body-sm text-ctx-muted" data-testid="success-reference">
            {t("reference", { reference: view.reference })}
          </p>
        </div>
      </div>
      <ChadawaLines view={view} />
      <ReceiptPanel view={view} />
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild variant="primary-light">
          <Link href={`/account/offerings/${view.id}`}>{t("viewOffering")}</Link>
        </Button>
        <Button asChild variant="secondary-light">
          <Link href="/chadava">{t("again")}</Link>
        </Button>
      </div>
    </Card>
  );
}
