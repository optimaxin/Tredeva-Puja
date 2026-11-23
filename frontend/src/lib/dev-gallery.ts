/**
 * The component gallery at /[locale]/dev/design is a developer tool. It 404s in production
 * builds unless ENABLE_DESIGN_GALLERY=1 is set at runtime (used for visual review of a
 * production build only). Never set it on a public deployment.
 */
export function isDesignGalleryEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NODE_ENV !== "production" || env.ENABLE_DESIGN_GALLERY === "1";
}
