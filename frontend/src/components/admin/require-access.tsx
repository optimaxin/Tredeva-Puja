"use client";

import { LockIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import {
  isFullAccess,
  hasPermission,
  permissionMessageKey,
  type Permission,
} from "@/lib/permissions";
import { useSession } from "@/lib/session";

/** A clear "you can't open this" state (never an error banner). */
export function NoAccess({ needs }: { needs?: readonly Permission[] }) {
  const t = useTranslations("admin.access");
  const labels = useTranslations("permissions.items");
  return (
    <Card className="flex flex-col items-start gap-4" data-testid="no-access">
      <LockIcon aria-hidden="true" className="size-8 text-ctx-accent" />
      <h1 className="type-h2 text-ctx-heading">{t("title")}</h1>
      <p className="type-body text-ctx-body">
        {needs && needs.length > 0 ? t("body") : t("adminOnly")}
      </p>
      {needs && needs.length > 0 ? (
        <p className="type-body-sm text-ctx-muted">
          {t("needs", {
            features: needs
              .map((p) =>
                labels(`${permissionMessageKey(p)}.label` as "pandits_view.label"),
              )
              .join(", "),
          })}
        </p>
      ) : null}
      <Button asChild variant="secondary-light" size="sm">
        <Link href="/admin">{t("back")}</Link>
      </Button>
    </Card>
  );
}

/**
 * Page-level guard for the admin area. Children mount (and fetch) only when the user may use
 * the section; otherwise a no-access state shows. UX only: the API enforces.
 */
export function RequireAccess({
  permission,
  adminOnly = false,
  children,
}: {
  permission?: Permission | readonly Permission[];
  adminOnly?: boolean;
  children: ReactNode;
}) {
  const { roles, permissions } = useSession();
  const needs =
    permission === undefined
      ? []
      : typeof permission === "string"
        ? [permission]
        : permission;
  const allowed = adminOnly ? isFullAccess(roles) : hasPermission(permissions, needs);
  if (allowed) return <>{children}</>;
  return <NoAccess needs={adminOnly ? [] : needs} />;
}
