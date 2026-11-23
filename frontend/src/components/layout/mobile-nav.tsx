"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { GrainTexture, Logo, Mandala } from "@/components/art";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { LanguageSwitcher } from "./language-switcher";
import { MenuToggle } from "./menu-toggle";
import { accountLinks, BOOK_NOW_HREF, isActivePath, navLinks } from "./nav-links";
import { useAuth } from "@/lib/firebase";
import { useSignOut } from "@/components/auth/use-sign-out";
import { SignInButton } from "./sign-in-button";

/**
 * Hamburger + full-screen overlay menu (design.md §5.1, mobile only). Built on the Radix
 * dialog (via the Sheet primitive), so focus is trapped inside while open, Esc closes it,
 * focus returns to the hamburger, and the page behind is inert for screen readers.
 */
export function MobileNav() {
  const t = useTranslations();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const signOut = useSignOut();

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("common.openMenu")}
          className="text-on-dark hover:bg-dark-surface-elevated md:hidden"
        >
          <MenuToggle open={open} />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="top"
        showCloseButton={false}
        className="menu-in surface-dark h-dvh gap-0 overflow-y-auto border-0 bg-indigo-deep p-0 text-on-dark data-[side=top]:h-dvh md:hidden"
      >
        <GrainTexture opacity={0.035} />
        <Mandala
          aria-hidden="true"
          className="pointer-events-none absolute -right-1/3 bottom-0 size-[120vw] translate-y-1/3 text-gold opacity-[0.05]"
        />
        <SheetTitle className="sr-only">{t("nav.mobileTitle")}</SheetTitle>
        <SheetDescription className="sr-only">
          {t("nav.mobileDescription")}
        </SheetDescription>

        <div className="relative z-10 flex h-16 shrink-0 items-center justify-between px-5">
          <Logo tone="dark" />
          <SheetClose asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("common.closeMenu")}
              className="text-on-dark hover:bg-dark-surface-elevated"
            >
              <MenuToggle open />
            </Button>
          </SheetClose>
        </div>

        <nav
          aria-label={t("nav.label")}
          className="relative z-10 flex flex-1 flex-col items-center justify-center gap-2 px-5 py-8"
        >
          {navLinks.map((link) => {
            const active = isActivePath(pathname, link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-14 items-center px-4 type-h3 transition-colors duration-200",
                  active ? "text-gold" : "text-on-dark hover:text-gold",
                )}
              >
                <span
                  className={cn(
                    "border-b-2 pb-0.5",
                    active ? "border-gold" : "border-transparent",
                  )}
                >
                  {t(`nav.${link.labelKey}`)}
                </span>
              </Link>
            );
          })}
          {user ? (
            <ul className="mt-4 flex flex-wrap items-center justify-center gap-x-1 border-t border-dark-border pt-4">
              {accountLinks.map((link) => {
                const active = isActivePath(pathname, link.href);
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center px-3 font-ui text-base font-medium transition-colors duration-200",
                        active ? "text-gold" : "text-on-dark-muted hover:text-gold",
                      )}
                    >
                      {t(`nav.${link.labelKey}`)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </nav>

        <div className="relative z-10 flex flex-col items-center gap-4 px-5 pb-[calc(2rem+env(safe-area-inset-bottom))]">
          <Button asChild size="lg" fullWidthMobile className="w-full">
            <Link href={BOOK_NOW_HREF} onClick={() => setOpen(false)}>
              {t("nav.bookNow")}
            </Link>
          </Button>
          <div className="flex items-center gap-3">
            <LanguageSwitcher />
            {user ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  void signOut();
                }}
              >
                {t("auth.signOut")}
              </Button>
            ) : (
              <SignInButton onNavigate={() => setOpen(false)} />
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
