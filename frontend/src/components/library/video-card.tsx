"use client";

import { CheckIcon, LockIcon, PlayIcon } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Link } from "@/i18n/navigation";
import { durationMinutes } from "@/lib/library/player/format";
import { pickText, videoTitle } from "@/lib/library/format";
import type { VideoCard } from "@/lib/library/types";
import { cn } from "@/lib/utils";

/**
 * A library grid card. The whole card is one link (the title carries it, the rest is stretched
 * over it). A poster is a CDN image; without one the card shows an indigo placeholder.
 */
export function VideoCardView({
  video,
  compact = false,
  title,
}: {
  video: VideoCard;
  compact?: boolean;
  title?: string;
}) {
  const t = useTranslations("library.card");
  const td = useTranslations("library.difficulty");
  const locale = useLocale();
  const heading = title ?? videoTitle(video, locale);
  const progress = video.progress;
  return (
    <article
      className={cn(
        "surface-light relative flex h-full flex-col overflow-hidden rounded-lg border border-ink/[0.06] bg-warm-white shadow-card transition-shadow duration-300 hover:shadow-card-hover",
      )}
    >
      <div className="relative aspect-video overflow-hidden bg-indigo">
        {video.posterUrl ? (
          <Image
            src={video.posterUrl}
            alt=""
            fill
            sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
            className="object-cover"
            unoptimized
          />
        ) : (
          <div aria-hidden="true" className="absolute inset-0 bg-grad-hero" />
        )}
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-indigo-deep/20"
        >
          <span className="flex size-12 items-center justify-center rounded-pill bg-gold/90 text-indigo-deep">
            <PlayIcon className="size-6" />
          </span>
        </span>
        <div className="absolute top-2 left-2 flex gap-2">
          {video.access === "premium" ? (
            <Badge variant="gold" className="bg-indigo-deep/80 text-gold">
              <LockIcon aria-hidden="true" />
              {t("premium")}
            </Badge>
          ) : (
            <Badge variant="glass">{t("free")}</Badge>
          )}
        </div>
        <span className="absolute right-2 bottom-2 rounded-sm bg-indigo-deep/80 px-2 py-0.5 type-label text-on-dark">
          {t("minutes", { minutes: durationMinutes(video.durationSeconds) })}
        </span>
        {progress && progress.positionMs > 0 ? (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-1 bg-on-dark/30"
          >
            <span
              className="block h-full bg-gold"
              style={{
                width: `${progress.completed ? 100 : Math.min(100, Math.round((progress.positionMs / Math.max(1, video.durationSeconds * 1000)) * 100))}%`,
              }}
            />
          </span>
        ) : null}
      </div>
      <div className={cn("flex flex-1 flex-col gap-2", compact ? "p-3" : "p-5")}>
        <h3 className={cn("text-ctx-heading", compact ? "type-label" : "type-h3")}>
          <Link
            href={`/library/${video.slug}`}
            className="[overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-offset-4"
          >
            {heading}
          </Link>
        </h3>
        {!compact ? (
          <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm text-ctx-muted">
            <span>{td(video.difficulty)}</span>
            {video.deity ? (
              <span>{pickText(video.deity.nameEn, video.deity.nameHi, locale)}</span>
            ) : null}
            {progress?.completed ? (
              <span className="inline-flex items-center gap-1 text-success-ink">
                <CheckIcon aria-hidden="true" className="size-4" />
                {t("watched")}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}
