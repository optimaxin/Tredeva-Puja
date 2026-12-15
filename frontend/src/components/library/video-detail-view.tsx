import { useLocale, useTranslations } from "next-intl";
import { Breadcrumbs } from "@/components/catalog/breadcrumbs";
import { Badge } from "@/components/ui/badge";
import { Section } from "@/components/ui/section";
import { pickText, videoTitle } from "@/lib/library/format";
import { durationMinutes } from "@/lib/library/player/format";
import type { VideoCard, VideoDetail } from "@/lib/library/types";
import { VideoCardView } from "./video-card";
import { VideoPlayerSection } from "./video-player";

/** /library/[slug]: header, the player section, the description and more videos. */
export function VideoDetailView({
  video,
  more,
}: {
  video: VideoDetail;
  more: VideoCard[];
}) {
  const t = useTranslations("library");
  const td = useTranslations("library.difficulty");
  const locale = useLocale();
  const title = videoTitle(video, locale);
  const description = pickText(video.descriptionEn, video.descriptionHi, locale);
  return (
    <>
      <Section
        variant="dark"
        gradient
        size="compact"
        underNav
        innerClassName="flex flex-col gap-4 pb-4"
      >
        <Breadcrumbs
          items={[{ label: t("detail.crumb"), href: "/library" }, { label: title }]}
        />
        <h1 className="max-w-3xl type-h1 [overflow-wrap:anywhere] text-ctx-heading">
          {title}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={video.access === "premium" ? "gold" : "glass"}>
            {video.access === "premium" ? t("card.premium") : t("card.free")}
          </Badge>
          <Badge variant="glass">{td(video.difficulty)}</Badge>
          <Badge variant="glass">
            {t("card.minutes", { minutes: durationMinutes(video.durationSeconds) })}
          </Badge>
          {video.deity ? (
            <Badge variant="glass">
              {pickText(video.deity.nameEn, video.deity.nameHi, locale)}
            </Badge>
          ) : null}
          {video.festival ? (
            <Badge variant="glass">
              {pickText(video.festival.nameEn, video.festival.nameHi, locale)}
            </Badge>
          ) : null}
        </div>
      </Section>

      <Section
        variant="ivory"
        size="compact"
        className="pb-24"
        innerClassName="flex flex-col gap-10"
      >
        <VideoPlayerSection video={video} />
        {description ? (
          <section
            aria-labelledby="about-title"
            className="flex max-w-[680px] flex-col gap-3"
          >
            <h2 id="about-title" className="type-h3 text-ctx-heading">
              {t("detail.about")}
            </h2>
            <p className="type-body whitespace-pre-line text-ctx-body">{description}</p>
          </section>
        ) : null}
        {more.length > 0 ? (
          <section aria-labelledby="more-title" className="flex flex-col gap-4">
            <h2 id="more-title" className="type-h3 text-ctx-heading">
              {t("detail.more")}
            </h2>
            <ul className="grid gap-6 min-[640px]:grid-cols-2 lg:grid-cols-3">
              {more.slice(0, 6).map((v) => (
                <li key={v.slug}>
                  <VideoCardView video={v} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </Section>
    </>
  );
}
