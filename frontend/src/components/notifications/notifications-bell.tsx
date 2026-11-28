"use client";

import { BellIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { Link } from "@/i18n/navigation";
import { notificationsApi } from "@/lib/api/notifications";
import { useAuth } from "@/lib/firebase";
import { syncPushToken } from "@/lib/push/register";
import { useSession } from "@/lib/session";
import { useUnreadCount } from "./use-notifications";

/** Where the bell leads: pandit-only accounts have their own list inside the pandit portal. */
export const notificationsPath = (roles: readonly string[]): string =>
  roles.includes("pandit") &&
  !roles.some((r) => r === "customer" || r === "admin" || r === "super_admin")
    ? "/pandit/notifications"
    : "/account/notifications";

function BellLink({ href }: { href: string }) {
  const t = useTranslations("notifications");
  const unread = useUnreadCount();
  // When this browser already allows notifications, keep its push token registered (no prompt).
  useEffect(() => {
    void syncPushToken(notificationsApi);
  }, []);
  return (
    <Link
      href={href}
      data-notifications-bell=""
      aria-label={unread > 0 ? t("bellUnread", { count: unread }) : t("bell")}
      className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-full text-on-dark transition-colors duration-200 hover:text-gold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
    >
      <BellIcon aria-hidden="true" className="size-6" />
      {unread > 0 ? (
        <span
          aria-hidden="true"
          data-testid="bell-count"
          className="absolute top-1 right-0.5 inline-flex min-w-5 items-center justify-center rounded-pill bg-saffron px-1 font-ui text-xs font-semibold text-indigo-deep"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}

/** Header bell with the unread count (signed-in users only; renders nothing otherwise). */
export function NotificationsBell() {
  const { user } = useAuth();
  const { status, roles } = useSession();
  if (!user || status !== "authenticated") return null;
  return <BellLink href={notificationsPath(roles)} />;
}
