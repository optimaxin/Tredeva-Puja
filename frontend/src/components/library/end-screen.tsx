"use client";

import { CalendarHeartIcon, PackageIcon, RotateCcwIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { videoTitle } from "@/lib/library/format";
import type { RelatedAnswer } from "@/lib/library/types";
import { VideoCardView } from "./video-card";

/**
 * After the video ends: watch again, the upsell hooks from GET .../related (a live session for
 * this puja, samagri) and the next videos. Plain links, no tracking.
 */
export function EndScreen({
  related,
  onReplay,
}: {
  related: RelatedAnswer | null;
  onReplay: () => void;
}) {
  const t = useTranslations("library.end");
  const locale = useLocale();
  const upsell = related?.upsell ?? {};
  const next = related?.items.slice(0, 3) ?? [];
  return (
    <div
      data-testid="end-screen"
      className="absolute inset-0 z-20 overflow-y-auto bg-indigo-deep/95 p-4 sm:p-6"
    >
      <div className="surface-dark mx-auto flex max-w-3xl flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
          <Button variant="secondary" size="sm" onClick={onReplay}>
            <RotateCcwIcon aria-hidden="true" className="size-5" />
            {t("watchAgain")}
          </Button>
        </div>
        {upsell.bookLive || upsell.samagri ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {upsell.bookLive ? (
              <Hook
                icon={
                  <CalendarHeartIcon aria-hidden="true" className="size-7 text-gold" />
                }
                title={t("bookLive.title")}
                body={t("bookLive.body")}
                cta={t("bookLive.cta")}
                href={`/pujas/${upsell.bookLive.pujaTypeSlug}/book`}
                testId="upsell-live"
              />
            ) : null}
            {upsell.samagri ? (
              <Hook
                icon={<PackageIcon aria-hidden="true" className="size-7 text-gold" />}
                title={t("samagri.title")}
                body={t("samagri.body")}
                cta={t("samagri.cta")}
                href={`/pujas/${upsell.samagri.pujaTypeSlug}`}
                testId="upsell-samagri"
              />
            ) : null}
          </div>
        ) : null}
        {next.length > 0 ? (
          <section aria-labelledby="end-next" className="flex flex-col gap-3">
            <h3 id="end-next" className="type-label text-ctx-muted">
              {t("next")}
            </h3>
            <ul className="grid gap-3 sm:grid-cols-3">
              {next.map((v) => (
                <li key={v.slug}>
                  <VideoCardView video={v} compact title={videoTitle(v, locale)} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function Hook({
  icon,
  title,
  body,
  cta,
  href,
  testId,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  cta: string;
  href: string;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-col items-start gap-2 rounded-lg border border-dark-border bg-dark-surface-elevated p-4"
    >
      {icon}
      <p className="type-h3 text-ctx-heading">{title}</p>
      <p className="type-body-sm text-ctx-body">{body}</p>
      <Button asChild size="sm">
        <Link href={href}>{cta}</Link>
      </Button>
    </div>
  );
}
