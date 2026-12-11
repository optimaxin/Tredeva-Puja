/** Locale-aware date helpers (Asia/Kolkata wall clock). Port of frontend/src/components/pandit/format.ts. */
const tag = (locale: string) => (locale === "hi" ? "hi-IN" : "en-IN");

export function formatDateTime(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(tag(locale), { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(d);
}

export function formatDate(value: string, locale: string): string {
  // A bare YYYY-MM-DD is a calendar date: format it in UTC so it never shifts with the zone.
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const d = new Date(bare ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat(tag(locale), { dateStyle: "medium", timeZone: bare ? "UTC" : "Asia/Kolkata" }).format(d);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Steps a "HH:MM" choice by `delta` slots within the allowed list, clamped at both ends. */
export function stepTime(options: readonly string[], current: string, delta: number): string {
  const i = options.indexOf(current);
  const from = i === -1 ? 0 : i;
  return options[Math.min(options.length - 1, Math.max(0, from + delta))] ?? current;
}

/** Plain-text view of the small markdown subset policies use (headings, bold, bullets): the mobile app has no markdown renderer. */
export function markdownToPlain(source: string): string {
  return source
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .trim();
}
