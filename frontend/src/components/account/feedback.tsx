"use client";

import { useTranslations } from "next-intl";
import { useCallback, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { isIdentityApiError } from "@/lib/api/identity";
import { permissionMessageKey, requiredPermissionsFromDetails } from "@/lib/permissions";
import { cn } from "@/lib/utils";

/** Translates any thrown value into a user-facing message (messages `identityErrors.*`). */
export function useIdentityErrorMessage(): (error: unknown) => string {
  const t = useTranslations("identityErrors");
  const features = useTranslations("permissions.items");
  return useCallback(
    (error: unknown) => {
      let text = t(isIdentityApiError(error) ? error.code : "UNKNOWN");
      // A 403 from a feature check says which feature is missing: name it.
      if (isIdentityApiError(error) && error.code === "FORBIDDEN") {
        const needed = requiredPermissionsFromDetails(error.details);
        if (needed.length > 0) {
          text = t("FORBIDDEN_NEEDS", {
            features: needed
              .map((p) =>
                features(`${permissionMessageKey(p)}.label` as "pandits_view.label"),
              )
              .join(", "),
          });
        }
      }
      // Development only: the API says why it rejected a token. Never shown in production builds.
      const reason =
        process.env.NODE_ENV !== "production" && isIdentityApiError(error)
          ? (error.details as { reason?: unknown } | undefined)?.reason
          : undefined;
      return typeof reason === "string" ? `${text} [dev: ${reason}]` : text;
    },
    [t, features],
  );
}

/** Blocking error: announced immediately (role="alert"), optional retry. */
export function ErrorNotice({
  children,
  onRetry,
  retryLabel,
  className,
}: {
  children: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-error/30 bg-error/10 p-4 type-body-sm text-error-ink sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <p>{children}</p>
      {onRetry ? (
        <Button variant="secondary-light" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Polite success message. The live region is always mounted (and only its text changes) so
 * screen readers reliably announce it.
 */
export function SuccessNotice({ message }: { message: string | null }) {
  return (
    <div role="status" aria-live="polite" className={message ? "" : "sr-only"}>
      {message ? (
        <p className="rounded-lg border border-success/30 bg-success/10 p-4 type-body-sm text-success-ink">
          {message}
        </p>
      ) : null}
    </div>
  );
}

/** Shimmering placeholder rows while a list loads. The region is aria-busy. */
export function ListSkeleton({ rows = 2, label }: { rows?: number; label: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <p className="sr-only" role="status">
        {label}
      </p>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="skeleton h-32 rounded-lg" />
      ))}
    </div>
  );
}
