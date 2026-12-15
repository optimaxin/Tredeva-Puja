import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/catalog/json-ld";
import { VideoDetailView } from "@/components/library/video-detail-view";
import { routing } from "@/i18n/routing";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getRelatedServer, getVideo } from "@/lib/library/api";
import { isoDuration, pickText, videoTitle } from "@/lib/library/format";
import { getAppUrl } from "@/lib/site";

// ISR (5 min). Videos published after the build render on first request, then refresh.
export const revalidate = 300;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/library/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const r = await getVideo(slug);
  if (r.status !== "ok") return {};
  const video = r.data;
  const t = await getTranslations({ locale, namespace: "library.meta" });
  const title = videoTitle(video, locale);
  const own = pickText(video.descriptionEn, video.descriptionHi, locale);
  return catalogMetadata({
    locale,
    path: `/library/${video.slug}`,
    title: t("videoTitle", { title }),
    description: own ? own.slice(0, 200) : t("videoDescription", { title }),
    imageUrl: video.posterUrl,
  });
}

export default async function Page({ params }: PageProps<"/[locale]/library/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const r = await getVideo(slug);
  if (r.status === "notfound") notFound();
  // A transient API failure must not be cached as a 404: throw so ISR keeps the last good page.
  if (r.status === "unavailable") throw new Error("Library API unavailable");
  const video = r.data;

  const [related, tb, t] = await Promise.all([
    getRelatedServer(slug),
    getTranslations({ locale, namespace: "pages.breadcrumb" }),
    getTranslations({ locale, namespace: "library.hero" }),
  ]);
  const base = getAppUrl().origin;
  const title = videoTitle(video, locale);
  const pageUrl = `${base}/${locale}/library/${video.slug}`;

  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: tb("home"), url: `${base}/${locale}` },
          { name: t("crumb"), url: `${base}/${locale}/library` },
          { name: title, url: pageUrl },
        ])}
      />
      {/* Real facts only; the URL of the stream is never in the page source. */}
      {video.publishedAt ? (
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "VideoObject",
            name: title,
            description:
              pickText(video.descriptionEn, video.descriptionHi, locale) || title,
            ...(video.posterUrl ? { thumbnailUrl: video.posterUrl } : {}),
            uploadDate: video.publishedAt,
            duration: isoDuration(video.durationSeconds),
            isAccessibleForFree: video.access === "free",
            url: pageUrl,
          }}
        />
      ) : null}
      <VideoDetailView
        video={video}
        more={related.status === "ok" ? related.data.items : []}
      />
    </>
  );
}
