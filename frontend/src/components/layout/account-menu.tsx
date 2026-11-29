"use client";

import { useTranslations } from "next-intl";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link } from "@/i18n/navigation";
import { useSignOut } from "@/components/auth/use-sign-out";
import { useSession } from "@/lib/session";
import { UserAvatar } from "./user-avatar";

/** Avatar button with the account menu: profile, addresses, family, bookings, sign out. */
export function AccountMenu() {
  const t = useTranslations("auth.menu");
  const { me, roles } = useSession();
  const signOut = useSignOut();
  const name = me?.displayName?.trim() || t("fallbackName");
  const detail = me?.email ?? me?.phone ?? null;
  const isAdmin = roles.includes("admin") || roles.includes("super_admin");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${t("label")}: ${name}`}
          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full outline-offset-2 transition-shadow duration-200 hover:shadow-[0_0_0_3px_rgb(201_168_76/0.35)] focus-visible:outline-2 focus-visible:outline-gold"
        >
          <UserAvatar me={me} className="size-10" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5 py-2">
          <span className="truncate type-body-sm font-semibold text-foreground">
            {name}
          </span>
          {detail ? (
            <span className="truncate type-body-sm font-normal text-muted-foreground">
              {detail}
            </span>
          ) : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/account">{t("profile")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/account/addresses">{t("addresses")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/account/family">{t("family")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/account/bookings">{t("bookings")}</Link>
        </DropdownMenuItem>
        {isAdmin ? (
          <DropdownMenuItem asChild>
            <Link href="/admin">{t("admin")}</Link>
          </DropdownMenuItem>
        ) : null}
        {roles.includes("pandit") ? (
          <DropdownMenuItem asChild>
            <Link href="/pandit">{t("pandit")}</Link>
          </DropdownMenuItem>
        ) : null}
        {roles.includes("temple_admin") ? (
          <DropdownMenuItem asChild>
            <Link href="/temple-portal">{t("templePortal")}</Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          {t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
