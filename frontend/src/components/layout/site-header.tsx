"use client";

import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import { Logo } from "@/components/art";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { LanguageSwitcher } from "./language-switcher";
import { NotificationsBell } from "@/components/notifications/notifications-bell";
import { MobileNav } from "./mobile-nav";
import { BOOK_NOW_HREF, isActivePath, navLinks } from "./nav-links";
import { HeaderAuth } from "./header-auth";

/** Scroll distance (px) after which the nav turns near-solid (design.md §5.1). */
export const NAV_SOLID_AFTER = 100;

function subscribe(onChange: () => void) {
  window.addEventListener("scroll", onChange, { passive: true });
  return () => window.removeEventListener("scroll", onChange);
}
const getSnapshot = () => window.scrollY > NAV_SOLID_AFTER;
const getServerSnapshot = () => false;

/**
 * Fixed top navigation (design.md §5.1): 72px desktop / 64px mobile, frosted indigo-deep
 * (85% + 20px blur) that solidifies (95% + hairline) after 100px of scroll. Pages that
 * start with a non-hero section need `<Section underNav>` to clear it.
 */
export function SiteHeader() {
  const t = useTranslations();
  const pathname = usePathname();
  const scrolled = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return (
    <header
      data-scrolled={scrolled || undefined}
      className={cn(
        "surface-dark fixed inset-x-0 top-0 z-[1000] h-nav backdrop-blur-[20px]",
        "transition-[background-color,box-shadow] duration-300 ease-in-out",
        scrolled ? "bg-indigo-deep/95 shadow-nav-solid" : "bg-indigo-deep/85",
      )}
    >
      <div className="group/hdr container-page flex h-full items-center justify-between gap-4">
        <Link
          href="/"
          aria-label={t("common.homeLinkLabel")}
          className="flex min-h-11 shrink-0 items-center rounded-md"
        >
          {/* Signed in, the bell joins the row: on phones up to 430px the wordmark text would push the
              menu button off-screen, so only the mark stays (the link keeps its aria-label). */}
          <Logo
            tone="dark"
            wordmarkClassName="max-[380px]:text-[1.375rem] max-[350px]:hidden group-has-[[data-notifications-bell]]/hdr:max-[430px]:hidden"
          />
        </Link>

        <nav
          aria-label={t("nav.label")}
          className="ml-auto hidden min-w-0 items-center md:flex"
        >
          {navLinks.map((link) => {
            const active = isActivePath(pathname, link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative min-h-11 items-center px-2.5 font-ui text-[0.9375rem] font-medium whitespace-nowrap transition-colors duration-200 ease-in-out lg:px-3 xl:px-4 xl:text-base [html:lang(hi)_&]:text-base",
                  link.from === "lg" ? "hidden lg:flex" : "flex",
                  active ? "text-gold" : "text-on-dark hover:text-gold",
                )}
              >
                {t(`nav.${link.labelKey}`)}
                <span
                  aria-hidden="true"
                  data-active={active || undefined}
                  className="absolute inset-x-2.5 bottom-1.5 h-0.5 origin-left scale-x-0 rounded-full bg-gold transition-transform duration-300 ease-out group-hover:scale-x-50 data-[active]:scale-x-100 motion-reduce:transition-none lg:inset-x-3 xl:inset-x-4"
                />
              </Link>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2 md:ml-3 lg:gap-3">
          <LanguageSwitcher />
          <NotificationsBell />
          <HeaderAuth className="hidden md:block" />
          <Button asChild size="sm" className="hidden shrink-0 lg:inline-flex">
            <Link href={BOOK_NOW_HREF}>{t("nav.bookNow")}</Link>
          </Button>
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
