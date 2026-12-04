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
  const options = getLocaleOptions(current);

  // More than two live languages: a pill no longer fits, so use a no-JS dropdown of native names.
  if (options.length > 2) {
    const active = options.find((o) => o.active) ?? options[0]!;
    return (
      <details
        data-testid="language-switch"
        className={cn("group relative shrink-0", className)}
      >
        <summary
          aria-label={`${t("switchLanguage")}: ${active.label}`}
          className="flex h-11 cursor-pointer list-none items-center gap-2 rounded-pill border border-dark-border bg-dark-surface-elevated px-4 font-ui text-sm font-semibold text-on-dark [&::-webkit-details-marker]:hidden"
        >
          <span lang={active.locale}>{active.label}</span>
          <span aria-hidden="true">▾</span>
        </summary>
        <ul
          aria-label={t("switchLanguage")}
          className="absolute end-0 top-12 z-[1100] min-w-44 overflow-hidden rounded-2xl border border-dark-border bg-dark-surface-elevated py-1 shadow-lg"
        >
          {options.map((option) => (
            <li key={option.locale}>
              <Link
                href={pathname}
                locale={option.locale}
                hrefLang={option.locale}
                lang={option.locale}
                aria-current={option.active ? "true" : undefined}
                data-testid={`language-${option.locale}`}
                className={cn(
                  "flex min-h-11 items-center px-4 font-ui text-sm font-semibold transition-colors duration-200",
                  option.active ? "text-gold" : "text-on-dark hover:text-gold",
                )}
              >
                {option.label}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    );
  }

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
      {options.map((option) => (
        <Link
          key={option.locale}
          href={pathname}
          locale={option.locale}
          hrefLang={option.locale}
          lang={option.locale}
          // WCAG 2.5.3: the accessible name must contain the visible text ("EN"), then the language name.
          aria-label={`${option.locale.toUpperCase()} ${option.label}`}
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
