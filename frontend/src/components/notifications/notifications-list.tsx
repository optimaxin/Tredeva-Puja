"use client";

import { BellRingIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { AppNotification, NotificationsApi } from "@/lib/api/notifications";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { notificationHref } from "@/lib/notifications";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import type { WhatsappApi } from "@/lib/api/whatsapp";
import { usePush } from "./use-push";
import { WhatsappCard } from "./whatsapp-card";
import { useNotificationList } from "./use-notifications";

function PushCard({ api }: { api?: Pick<NotificationsApi, "registerPushToken"> }) {
  const t = useTranslations("notifications.push");
  const { state, busy, enable } = usePush(api);
  // Unsupported or switched off (no VAPID key): say nothing, in-app notifications still work.
  if (state === "unsupported" || state === "unconfigured" || state === "granted")
    return null;
  return (
    <Card variant="cream" className="flex flex-col gap-3" data-testid="push-card">
      <h2 className="flex items-center gap-2 type-h3 text-ctx-heading">
        <BellRingIcon aria-hidden="true" className="size-6 text-ctx-accent" />
        {t("title")}
      </h2>
      {state === "denied" ? (
        <p className="type-body-sm text-ctx-body">{t("denied")}</p>
      ) : (
        <>
          <p className="type-body-sm text-ctx-body">{t("body")}</p>
          <Button
            variant="primary-light"
            size="sm"
            className="self-start"
            onClick={() => void enable()}
            loading={busy}
            loadingLabel={t("enabling")}
          >
            {t("enable")}
          </Button>
        </>
      )}
    </Card>
  );
}

function Row({
  n,
  href,
  onOpen,
}: {
  n: AppNotification;
  href: string | null;
  onOpen: (n: AppNotification) => void;
}) {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const unread = n.readAt === null;
  const body = (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <span className="type-label [overflow-wrap:anywhere] text-ctx-heading">
          {n.title}
        </span>
        {unread ? <Badge variant="saffron">{t("new")}</Badge> : null}
        {n.priority === "urgent" ? <Badge variant="warning">{t("urgent")}</Badge> : null}
      </span>
      <span className="type-body-sm [overflow-wrap:anywhere] text-ctx-body">
        {n.body}
      </span>
      <span className="type-body-sm text-ctx-muted">
        {formatDateTimeIst(n.createdAt, locale)}
      </span>
    </>
  );
  const cls = cn(
    "flex min-h-11 w-full flex-col gap-1 rounded-lg border p-4 text-start",
    unread ? "border-gold/40 bg-gold/10" : "border-ctx-line bg-transparent",
  );
  return (
    <li data-testid={`notification-${n.id}`} data-unread={unread || undefined}>
      {href ? (
        <Link href={href} className={cls} onClick={() => onOpen(n)}>
          {body}
        </Link>
      ) : (
        <button
          type="button"
          className={cn(cls, "cursor-pointer")}
          onClick={() => onOpen(n)}
        >
          {body}
        </button>
      )}
    </li>
  );
}

/** The notifications page body (customer and pandit): list, read, read all, web-push opt-in. */
export function NotificationsList({
  api,
  pushApi,
  whatsappApi,
}: {
  api?: Pick<NotificationsApi, "list" | "markRead" | "markAllRead">;
  pushApi?: Pick<NotificationsApi, "registerPushToken">;
  whatsappApi?: Pick<WhatsappApi, "get" | "set">;
}) {
  const t = useTranslations("notifications");
  const describe = useIdentityErrorMessage();
  const { roles } = useSession();
  const list = useNotificationList(api);
  const asPandit = roles.includes("pandit") && !roles.includes("customer");

  return (
    <div className="flex flex-col gap-6">
      <PushCard api={pushApi} />
      <WhatsappCard api={whatsappApi} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" aria-live="polite" className="type-body text-ctx-body">
          {list.loading ? t("loading") : t("unreadCount", { count: list.unread })}
        </p>
        <Button
          variant="secondary-light"
          size="sm"
          onClick={() => void list.markAllRead()}
          disabled={list.unread === 0}
        >
          {t("markAll")}
        </Button>
      </div>
      {list.actionError ? <ErrorNotice>{describe(list.actionError)}</ErrorNotice> : null}
      {list.loading ? <ListSkeleton rows={3} label={t("loading")} /> : null}
      {!list.loading && list.error ? (
        <ErrorNotice onRetry={list.reload} retryLabel={t("retry")}>
          {t("loadError")} {describe(list.error)}
        </ErrorNotice>
      ) : null}
      {!list.loading && !list.error && list.items.length === 0 ? (
        <p className="type-body text-ctx-muted" data-testid="notifications-empty">
          {t("empty")}
        </p>
      ) : null}
      {list.items.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {list.items.map((n) => (
            <Row
              key={n.id}
              n={n}
              href={notificationHref(n, asPandit)}
              onOpen={(x) => void list.markRead(x.id)}
            />
          ))}
        </ul>
      ) : null}
      {list.hasMore ? (
        <Button
          variant="secondary-light"
          className="self-center"
          onClick={() => void list.loadMore()}
          loading={list.loadingMore}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
