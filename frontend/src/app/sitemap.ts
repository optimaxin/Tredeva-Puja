import type { MetadataRoute } from "next";
import { alternateLanguages, locales } from "@/i18n/locales";
import { getCategories, getDeities, getFestivals, getPujaSlugs } from "@/lib/catalog/api";
import { indexablePaths } from "@/lib/indexable";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { getAppUrl } from "@/lib/site";
import { getPlans } from "@/lib/subscriptions/api";
import { getAllVideos } from "@/lib/library/api";
import { getAllTemples } from "@/lib/temples/api";

// Rebuilt at most every 5 minutes, like the catalog pages themselves.
export const revalidate = 300;

type Entry = { path: string; lastModified?: Date; priority: number };

function entriesFor(e: Entry, base: string): MetadataRoute.Sitemap {
  const langs = alternateLanguages(e.path);
  const languages = Object.fromEntries(
    Object.entries(langs).map(([l, p]) => [l, `${base}${p}`]),
  );
  return locales.map((locale) => ({
    url: `${base}${langs[locale]}`,
    lastModified: e.lastModified ?? new Date(),
    changeFrequency: "weekly" as const,
    priority: e.priority,
    alternates: { languages },
  }));
}

// Only public, indexable pages: the static ones from src/lib/indexable.ts, plus every published catalog page.
// Sample/staging builds (SHOW_SAMPLE_CONTENT) are noindex, so they list no catalog pages either.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = getAppUrl().origin;
  const entries: Entry[] = indexablePaths().map((path) => ({
    path,
    priority: path === "/" ? 1 : 0.7,
  }));

  if (!SHOW_SAMPLE_CONTENT) {
    const [pujas, categories, deities, festivals] = await Promise.all([
      getPujaSlugs(),
      getCategories(),
      getDeities(),
      getFestivals(),
    ]);
    if (pujas.items.length > 0) {
      entries.push({ path: "/pujas", priority: 0.9 });
      for (const p of pujas.items) {
        entries.push({
          path: `/pujas/${p.slug}`,
          lastModified: new Date(p.updatedAt),
          priority: 0.8,
        });
      }
      for (const c of categories.items.filter((c) => c.pujaCount > 0)) {
        entries.push({ path: `/puja-category/${c.slug}`, priority: 0.6 });
      }
      for (const d of deities.items.filter((d) => d.pujaCount > 0)) {
        entries.push({ path: `/deity/${d.slug}`, priority: 0.6 });
      }
    }
    // Real temples only (never fixtures): the list page once at least one is bookable, then each detail page.
    const temples = await getAllTemples();
    if (temples.status === "ok" && temples.data.length > 0) {
      entries.push({ path: "/temples", priority: 0.8 });
      for (const t of temples.data)
        entries.push({ path: `/temples/${t.slug}`, priority: 0.7 });
    }
    // Published library videos only (metadata is public; playback is gated separately).
    const videos = await getAllVideos();
    if (videos.status === "ok" && videos.data.length > 0) {
      entries.push({ path: "/library", priority: 0.8 });
      for (const v of videos.data)
        entries.push({ path: `/library/${v.slug}`, priority: 0.7 });
    }
    // The premium page once an admin has synced at least one plan (until then it is an empty shell).
    const plans = await getPlans();
    if (plans.status === "ok" && plans.data.length > 0)
      entries.push({ path: "/premium", priority: 0.6 });
    if (festivals.items.length > 0) {
      entries.push({ path: "/festivals", priority: 0.6 });
      for (const f of festivals.items) {
        entries.push({ path: `/festivals/${f.slug}`, priority: 0.5 });
      }
    }
  }

  return entries.flatMap((e) => entriesFor(e, base));
}
