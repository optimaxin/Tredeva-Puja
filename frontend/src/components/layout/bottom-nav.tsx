"use client";

import {
  FlameIcon,
  FlowerIcon,
  HouseIcon,
  LandmarkIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { useAuth } from "@/lib/firebase";
import { cn } from "@/lib/utils";
import { isActivePath, shouldShowBottomNav } from "./nav-links";
import { UserAvatar } from "./user-avatar";
import { useSession } from "@/lib/session";

type BottomKey = "home" | "pujas" | "chadava" | "temples" | "profile" | "signIn";

interface BottomItem {
  href: string;
  key: BottomKey;
  Icon: LucideIcon;
  /** Render the account avatar instead of the icon. */
  avatar?: boolean;
}

const baseItems: BottomItem[] = [
  { href: "/", key: "home", Icon: HouseIcon },
  { href: "/pujas", key: "pujas", Icon: FlameIcon },
  { href: "/chadava", key: "chadava", Icon: FlowerIcon },
  { href: "/temples", key: "temples", Icon: LandmarkIcon },
];

/**
 * The last slot is the account area: "Account" with the user's avatar when signed in, "Sign in"
 * when signed out. While auth is still resolving it shows "Account" (the account pages gate
 * themselves), so signed-in users never see a "Sign in" flash.
 */
function accountItem(signedIn: boolean, resolving: boolean): BottomItem {
  return signedIn || resolving
    ? { href: "/account", key: "profile", Icon: UserRoundIcon, avatar: signedIn }
    : { href: "/sign-in", key: "signIn", Icon: UserRoundIcon };
}

/**
 * Height of the bar content (without the safe area): room for the icon plus a label of up to
 * two lines. Hindi is set larger, so it gets a taller bar. The bar and the in-flow spacer read
 * the same `--bn-h`, so they can never disagree.
 */
const BAR_HEIGHT_VAR = "[--bn-h:5.25rem] [html:lang(hi)_&]:[--bn-h:6rem]";
const BAR_HEIGHT = cn(BAR_HEIGHT_VAR, "h-(--bn-h)");

/**
 * Mobile bottom navigation (design.md §9): Home, Pujas, Chadava, Temple Pujas, Account
 * (profile and bookings). Labels are the full names and wrap to two lines, never truncated.
 * 84px (96px in Hindi) + safe area, frosted indigo-deep, active item gold with a glow dot. Hidden at
 * >= 768px and on routes outside BOTTOM_NAV_SHOW_ON. It renders an in-flow spacer so
 * the footer is never covered. `forceVisible` (gallery/tests) renders it regardless of route
 * and viewport, without the spacer.
 */
export function BottomNav({ forceVisible = false }: { forceVisible?: boolean }) {
  const t = useTranslations("nav.bottom");
  const pathname = usePathname();
  const { user, loading, enabled } = useAuth();
  const { me } = useSession();
  if (!forceVisible && !shouldShowBottomNav(pathname)) return null;

  const items = [...baseItems, accountItem(user !== null, enabled && loading)];

  // The longest matching prefix wins, so only one item is ever active.
  const activeHref = items
    .filter((i) => isActivePath(pathname, i.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <>
      <nav
        aria-label={t("label")}
        className={cn(
          "surface-dark pb-safe fixed inset-x-0 bottom-0 z-[900] border-t border-dark-border bg-indigo-deep/90 backdrop-blur-[20px]",
          !forceVisible && "md:hidden",
        )}
      >
        <ul className={cn("mx-auto grid max-w-xl grid-cols-5", BAR_HEIGHT)}>
          {items.map(({ href, key, Icon, avatar }) => {
            const active = href === activeHref;
            return (
              <li key={href} className="min-w-0">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex h-full min-h-11 flex-col items-center justify-start gap-1 px-0.5 pt-2.5 pb-3 font-ui text-[0.875rem] leading-tight font-medium transition-colors duration-200",
                    "[html:lang(hi)_&]:text-base [html:lang(hi)_&]:leading-snug",
                    active ? "text-gold" : "text-on-dark-muted hover:text-on-dark",
                  )}
                >
                  {avatar ? (
                    <UserAvatar me={me} className="size-6 text-sm" />
                  ) : (
                    <Icon aria-hidden="true" className="size-6 stroke-[1.75]" />
                  )}
                  {/* Never truncated: the full name wraps to two balanced lines ("Temple / Pujas"). */}
                  <span className="max-w-full text-center text-balance [overflow-wrap:anywhere]">
                    {t(key)}
                  </span>
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1 h-1 w-1 rounded-full bg-gold shadow-[0_0_8px_2px_rgb(201_168_76/0.6)]"
                    />
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {/* Spacer so page content/footer can scroll clear of the fixed bar. */}
      {forceVisible ? null : (
        <div
          aria-hidden="true"
          className={cn(
            "bg-indigo-deep pb-[env(safe-area-inset-bottom)] md:hidden",
            BAR_HEIGHT_VAR,
            "box-content h-(--bn-h)",
          )}
        />
      )}
    </>
  );
}
