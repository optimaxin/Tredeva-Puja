import { ImageResponse } from "next/og";
import { getPuja, isRedirect } from "@/lib/catalog/api";
import { SITE_NAME } from "@/lib/site";

export const revalidate = 3600;

/**
 * Fallback OpenGraph card (1200x630) for a puja that has no uploaded photo. The default ImageResponse font has
 * no Devanagari, so the card always shows the English name; pujas with a photo use the photo instead.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const r = await getPuja(slug);
  if (r.status !== "ok" || isRedirect(r.data)) {
    return new Response("Not found", { status: r.status === "notfound" ? 404 : 503 });
  }
  const p = r.data;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          background: "linear-gradient(135deg, #1b1740 0%, #2d2566 100%)",
          color: "#faf6ec",
        }}
      >
        <div style={{ display: "flex", fontSize: 32, color: "#c9a84c", letterSpacing: 4 }}>
          {SITE_NAME.toUpperCase()}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ display: "flex", fontSize: 88, fontWeight: 700, lineHeight: 1.05 }}>
            {p.nameEn}
          </div>
          {p.shortDescriptionEn ? (
            <div style={{ display: "flex", fontSize: 34, color: "#d9d2bd", lineHeight: 1.3 }}>
              {p.shortDescriptionEn.length > 110
                ? `${p.shortDescriptionEn.slice(0, 107)}...`
                : p.shortDescriptionEn}
            </div>
          ) : null}
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
