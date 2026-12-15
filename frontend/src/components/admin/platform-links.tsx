"use client";

import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { visibleNavItems } from "@/lib/admin/nav";
import {
  absoluteUrl,
  matchesQuery,
  PLATFORM_LINKS,
  type PlatformLinkGroup,
} from "@/lib/admin/platform-links";
import { useSession } from "@/lib/session";

const GROUPS: readonly PlatformLinkGroup[] = ["customers", "pandits", "temples"];

const subscribe = () => () => undefined;
/** The site's address in the browser; empty while rendering on the server. */
const useOrigin = () =>
  useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );

interface Row {
  key: string;
  href: string;
  label: string;
  description: string;
}

function LinkRow({ row, origin, locale }: { row: Row; origin: string; locale: string }) {
  const t = useTranslations("admin.links");
  const [copied, setCopied] = useState(false);
  const url = absoluteUrl(origin, locale, row.href);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked: the address is shown in full so it can be copied by hand.
    }
  }

  return (
    <li
      className="flex flex-col gap-2 border-t border-ctx-line py-3 first:border-t-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
      data-testid={`link-${row.key}`}
    >
      <div className="min-w-0">
        <p className="type-body font-medium text-ctx-heading">{row.label}</p>
        {row.description ? (
          <p className="type-body-sm text-ctx-body">{row.description}</p>
        ) : null}
        <p className="font-mono text-sm [overflow-wrap:anywhere] text-ctx-muted">
          {origin ? url : `/${locale}${row.href === "/" ? "" : row.href}`}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary-light"
          onClick={() => void copy()}
          aria-label={t("copyLabel", { name: row.label })}
        >
          {copied ? (
            <CheckIcon aria-hidden="true" className="size-4" />
          ) : (
            <CopyIcon aria-hidden="true" className="size-4" />
          )}
          {copied ? t("copied") : t("copy")}
        </Button>
        <Button asChild size="sm" variant="primary-light">
          <Link
            href={row.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("openLabel", { name: row.label })}
          >
            <ExternalLinkIcon aria-hidden="true" className="size-4" />
            {t("open")}
          </Link>
        </Button>
      </div>
    </li>
  );
}

/**
 * One page listing the links of the whole platform (the public forms, sign-in pages and the pandit and
 * temple portals, plus the admin sections this person may open), each with Copy and Open. For handing a
 * link to a pandit, a temple or a colleague without hunting for it.
 */
export function PlatformLinks() {
  const t = useTranslations("admin.links");
  const tn = useTranslations("admin.nav");
  const locale = useLocale();
  const origin = useOrigin();
  const { roles, permissions } = useSession();
  const [query, setQuery] = useState("");

  const sections = useMemo(() => {
    const byGroup = GROUPS.map((group) => ({
      key: group,
      rows: PLATFORM_LINKS.filter((l) => l.group === group).map<Row>((l) => ({
        key: l.id,
        href: l.href,
        label: t(`items.${l.id}.label` as "items.home.label"),
        description: t(`items.${l.id}.description` as "items.home.description"),
      })),
    }));
    const admin = {
      key: "admin" as const,
      rows: visibleNavItems({ roles, permissions }).map<Row>((i) => ({
        key: `admin-${i.key}`,
        href: i.href,
        label: tn(i.key),
        description: "",
      })),
    };
    return [...byGroup, admin]
      .map((s) => ({
        ...s,
        rows: s.rows.filter((r) => matchesQuery([r.label, r.description, r.href], query)),
      }))
      .filter((s) => s.rows.length > 0);
  }, [t, tn, roles, permissions, query]);

  return (
    <div className="flex flex-col gap-6">
      <header className="max-w-2xl">
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 type-lead text-ctx-body">{t("lead")}</p>
      </header>

      <div className="max-w-md">
        <label htmlFor="links-search" className="sr-only">
          {t("search")}
        </label>
        <Input
          id="links-search"
          type="search"
          value={query}
          placeholder={t("search")}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {sections.length === 0 ? (
        <p className="type-body text-ctx-body" data-testid="links-empty">
          {t("none")}
        </p>
      ) : (
        sections.map((section) => (
          <Card
            key={section.key}
            as="section"
            aria-labelledby={`links-${section.key}`}
            className="flex flex-col gap-2"
          >
            <h2 id={`links-${section.key}`} className="type-h3 text-ctx-heading">
              {t(`groups.${section.key}.title`)}
            </h2>
            <p className="type-body-sm text-ctx-muted">
              {t(`groups.${section.key}.hint`)}
            </p>
            <ul>
              {section.rows.map((row) => (
                <LinkRow key={row.key} row={row} origin={origin} locale={locale} />
              ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}
