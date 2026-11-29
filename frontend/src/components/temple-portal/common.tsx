"use client";

import { DownloadIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { formatMoney } from "@/lib/bookings/money";
import { saveBlob } from "@/lib/temple-portal/download";
import type { PendingRef, RequestStatus } from "@/lib/temple-portal/types";
import { Link } from "@/i18n/navigation";
import type { LoadState } from "./use-load";
import { useTemplePortal } from "./portal-context";

/** Money as text, in rupees, Indian grouping. */
export function Money({ paise }: { paise: number }) {
  return <span className="whitespace-nowrap tabular-nums">{formatMoney(paise)}</span>;
}

export function DateTime({ iso }: { iso: string | null | undefined }) {
  const locale = useLocale();
  if (!iso) return <span aria-hidden="true">–</span>;
  return <time dateTime={iso}>{formatDateTimeIst(iso, locale)}</time>;
}

type Variant = NonNullable<BadgeProps["variant"]>;
const STATUS_VARIANT: Record<string, Variant> = {
  paid: "success",
  confirmed: "success",
  processed: "success",
  open: "success",
  approved: "success",
  active: "success",
  created: "neutral",
  held: "warning",
  pending: "warning",
  closed: "neutral",
  withdrawn: "neutral",
  failed: "error",
  rejected: "error",
  cancelled: "neutral",
  expired: "neutral",
  refunded: "warning",
  reversed: "warning",
  full: "neutral",
};

/** A status as a labelled badge (the text always says it: colour is never the only channel). */
export function StatusBadge({
  group,
  value,
}: {
  group:
    "chadawaStatus" | "transferStatus" | "bookingStatus" | "slotStatus" | "requestStatus";
  value: string;
}) {
  const t = useTranslations(`templePortal.${group}`);
  const label = t.has(value as never) ? t(value as never) : value;
  return <Badge variant={STATUS_VARIANT[value] ?? "neutral"}>{label}</Badge>;
}

/** Wraps a LoadState: skeleton, error with retry, or the content. */
export function LoadBoundary<T>({
  state,
  onRetry,
  rows = 2,
  children,
}: {
  state: LoadState<T>;
  onRetry: () => void;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  const t = useTranslations("templePortal.common");
  const describe = useIdentityErrorMessage();
  if (state.status === "loading")
    return <ListSkeleton rows={rows} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={onRetry} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  return <>{children(state.data)}</>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Card variant="cream" data-testid="empty-state">
      <p className="type-body text-ctx-body">{children}</p>
    </Card>
  );
}

/**
 * Explains why write controls are missing or disabled: a viewer has read-only access; a
 * suspended temple can still read but not change anything. Renders nothing when writes are allowed.
 */
export function WriteNotice() {
  const t = useTranslations("templePortal.writeNotice");
  const { caps } = useTemplePortal();
  if (!caps.blockedReason) return null;
  return (
    <p
      data-testid="write-notice"
      className="rounded-lg border border-ctx-line bg-cream p-4 type-body-sm text-ctx-body"
    >
      {t(caps.blockedReason)}
    </p>
  );
}

/** Explains that a decision needs an administrator, next to the form that files the request. */
export function ApprovalNote({ children }: { children?: ReactNode }) {
  const t = useTranslations("templePortal.common");
  return (
    <p className="rounded-lg border border-gold/40 bg-gold/10 p-3 type-body-sm text-ctx-body">
      {children ?? t("needsApproval")}
    </p>
  );
}

/** Pending requests on a target, as links to the requests page. */
export function PendingRequests({ refs }: { refs: PendingRef[] | undefined }) {
  const t = useTranslations("templePortal");
  const { caps } = useTemplePortal();
  if (!refs || refs.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t("common.pendingRequests")}>
      {refs.map((r) => (
        <li key={r.id}>
          {caps.canDecide ? (
            <Link
              href={`/temple-portal/requests/${r.id}`}
              className="inline-flex min-h-11 items-center"
            >
              <Badge variant="warning">
                {t("common.pendingRequest", { kind: t(`requestKind.${r.kind}`) })}
              </Badge>
            </Link>
          ) : (
            // Viewers may not open requests (the API refuses): a label, not a dead link.
            <Badge variant="warning">
              {t("common.pendingRequest", { kind: t(`requestKind.${r.kind}`) })}
            </Badge>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A button that fetches a binary (CSV, receipt PDF) with the bearer token and saves it. Not
 * rendered for viewers (they may not download): `caps.canExport` gates it in the caller too.
 */
export function DownloadButton({
  label,
  filename,
  fetchBlob,
  variant = "secondary-light",
  size = "sm",
}: {
  label: string;
  filename: string;
  fetchBlob: () => Promise<Blob>;
  variant?: "secondary-light" | "ghost";
  size?: "sm" | "md";
}) {
  const t = useTranslations("templePortal.common");
  const describe = useIdentityErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      saveBlob(await fetchBlob(), filename);
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col gap-2">
      <Button
        type="button"
        variant={variant}
        size={size}
        loading={busy}
        loadingLabel={t("downloading")}
        onClick={() => void run()}
      >
        <DownloadIcon aria-hidden="true" className="size-4" />
        {label}
      </Button>
      {error ? (
        <span role="alert" className="type-body-sm text-ctx-error">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/** "Load more" for a paged list. */
export function LoadMore({
  hasMore,
  busy,
  error,
  onClick,
}: {
  hasMore: boolean;
  busy: boolean;
  error: unknown;
  onClick: () => void;
}) {
  const t = useTranslations("templePortal.common");
  const describe = useIdentityErrorMessage();
  if (!hasMore && !error) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      {hasMore ? (
        <Button
          variant="secondary-light"
          onClick={onClick}
          loading={busy}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}

export type { RequestStatus };
