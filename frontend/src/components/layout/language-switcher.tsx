"use client";

import { useLocale, useTranslations } from "next-intl";
import { getLocaleOptions, resolveLocale } from "@/i18n/locales";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * EN | HI pill (design.md §5.1). Each half is a real link to the same page in the other
 * locale (next-intl), so it works without JS and keeps the path. The active half is gold.
 * Meant for dark surfaces (header, mobile menu).
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const t = useTranslations("common");
  const current = resolveLocale(useLocale());
  const pathname = usePathname(); // locale-free, e.g. "/pujas"

  return (
    <div
      role="group"
      aria-label={t("switchLanguage")}
      data-testid="language-switch"
      className={cn(
        "inline-flex h-11 shrink-0 items-stretch overflow-hidden rounded-pill border border-dark-border bg-dark-surface-elevated",
        className,
      )}
    >
      {getLocaleOptions(current).map((option) => (
        <Link
          key={option.locale}
          href={pathname}
          locale={option.locale}
          hrefLang={option.locale}
          lang={option.locale}
          aria-label={option.label}
          aria-current={option.active ? "true" : undefined}
          data-testid={`language-${option.locale}`}
          className={cn(
            "flex min-w-11 items-center justify-center rounded-pill px-3.5 font-ui text-sm font-semibold tracking-wide transition-colors duration-200",
            option.active ? "bg-gold text-indigo-deep" : "text-on-dark hover:text-gold",
          )}
        >
          <span lang="en" aria-hidden="true">
            {option.locale.toUpperCase()}
          </span>
        </Link>
      ))}
    </div>
  );
}
