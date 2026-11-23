"use client";

import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { PROGRESS_STATUSES, type PanditStatus } from "@/lib/pandit-constants";
import { cn } from "@/lib/utils";

/**
 * The verification path as an ordered list. Statuses off the happy path (rejected, suspended,
 * deactivated) are shown by the dashboard as a banner instead; here they leave the list idle.
 */
export function StatusStepper({ status }: { status: PanditStatus }) {
  const t = useTranslations("pandit.status");
  const current = (PROGRESS_STATUSES as readonly string[]).indexOf(status);
  return (
    <ol className="grid gap-3 sm:grid-cols-5" aria-label={t("stepperLabel")}>
      {PROGRESS_STATUSES.map((step, index) => {
        const done = current > index || status === "approved";
        const active = current === index && status !== "approved";
        return (
          <li
            key={step}
            aria-current={active ? "step" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-lg border p-3 sm:flex-col sm:items-start",
              active ? "border-ctx-accent bg-gold/10" : "border-ctx-line",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold",
                done
                  ? "text-white border-success bg-success"
                  : active
                    ? "border-ctx-accent text-ctx-heading"
                    : "border-ctx-line text-ctx-muted",
              )}
            >
              {done ? <CheckIcon className="size-4" /> : index + 1}
            </span>
            <span className="type-body-sm font-medium text-ctx-heading">{t(step)}</span>
            <span className="sr-only">
              {done ? t("done") : active ? t("current") : t("upcoming")}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
