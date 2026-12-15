"use client";

import {
  BanknoteIcon,
  BookOpenIcon,
  CalendarCheckIcon,
  ClipboardListIcon,
  InboxIcon,
  FlowerIcon,
  GiftIcon,
  PackageIcon,
  PhoneCallIcon,
  StarIcon,
  GraduationCapIcon,
  LandmarkIcon,
  LayoutDashboardIcon,
  LinkIcon,
  LibraryIcon,
  CrownIcon,
  VideoIcon,
  ReceiptTextIcon,
  RouteIcon,
  ScrollTextIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TagIcon,
  TicketIcon,
  UserCheckIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Section } from "@/components/ui/section";
import { Link, usePathname } from "@/i18n/navigation";
import { visibleNavItems, type AdminNavKey } from "@/lib/admin/nav";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

const ICONS: Record<AdminNavKey, LucideIcon> = {
  dashboard: LayoutDashboardIcon,
  hiring: ClipboardListIcon,
  pandits: UserCheckIcon,
  catalog: BookOpenIcon,
  bookings: CalendarCheckIcon,
  refunds: WalletIcon,
  pricing: TagIcon,
  dispatch: RouteIcon,
  trust: ShieldAlertIcon,
  temples: LandmarkIcon,
  templeBookings: TicketIcon,
  templeRequests: InboxIcon,
  chadawa: FlowerIcon,
  settlements: ReceiptTextIcon,
  library: LibraryIcon,
  subscriptions: CrownIcon,
  reviews: StarIcon,
  reviewCalls: PhoneCallIcon,
  payouts: BanknoteIcon,
  rewards: GiftIcon,
  samagri: PackageIcon,
  liveSessions: VideoIcon,
  training: GraduationCapIcon,
  policies: ScrollTextIcon,
  users: UsersIcon,
  staff: ShieldCheckIcon,
};

/**
 * Sidebar layout for /admin (a top scroller on phones). The area gate is done by the layout;
 * the menu shows only the sections this person's role and features allow.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations("admin");
  const pathname = usePathname();
  const { roles, permissions } = useSession();
  const items = visibleNavItems({ roles, permissions });
  return (
    <Section
      variant="ivory"
      underNav
      size="compact"
      innerClassName="flex flex-col gap-6 lg:flex-row"
    >
      <nav
        aria-label={t("nav.label")}
        className="lg:sticky lg:top-24 lg:w-56 lg:shrink-0 lg:self-start"
      >
        <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
          {items.map(({ href, key, exact }) => {
            const Icon = ICONS[key];
            const active = exact ? pathname === href : pathname.startsWith(href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-lg px-4 font-ui text-base font-medium whitespace-nowrap transition-colors",
                    active
                      ? "bg-gold/15 text-ctx-heading"
                      : "text-ctx-body hover:bg-ctx-line hover:text-ctx-heading",
                  )}
                >
                  <Icon aria-hidden="true" className="size-5" />
                  {t(`nav.${key}`)}
                </Link>
              </li>
            );
          })}
          {/* Open to everyone in the admin area, so it sits outside the permission-gated sections. */}
          <li className="lg:mt-3 lg:border-t lg:border-ctx-line lg:pt-3">
            <Link
              href="/admin/links"
              aria-current={pathname.startsWith("/admin/links") ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg px-4 font-ui text-base font-medium whitespace-nowrap transition-colors",
                pathname.startsWith("/admin/links")
                  ? "bg-gold/15 text-ctx-heading"
                  : "text-ctx-body hover:bg-ctx-line hover:text-ctx-heading",
              )}
            >
              <LinkIcon aria-hidden="true" className="size-5" />
              {t("nav.links")}
            </Link>
          </li>
        </ul>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </Section>
  );
}
