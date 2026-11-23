"use client";

import { useTranslations } from "next-intl";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import type { PanditStatus } from "@/lib/pandit-constants";

const VARIANT: Record<PanditStatus, NonNullable<BadgeProps["variant"]>> = {
  pending: "neutral",
  documents_submitted: "gold",
  interview_scheduled: "gold",
  trial_puja: "gold",
  approved: "success",
  rejected: "error",
  suspended: "warning",
  deactivated: "error",
};

/** Status chip used on the pandit dashboard and in the admin queue. */
export function StatusBadge({ status }: { status: PanditStatus }) {
  const t = useTranslations("pandit.status");
  return <Badge variant={VARIANT[status]}>{t(status)}</Badge>;
}
