/** Locale-aware date helpers for the pandit and admin areas (Asia/Kolkata wall clock). */
const tag = (locale: string) => (locale === "hi" ? "hi-IN" : "en-IN");

export function formatDateTime(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(tag(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

export function formatDate(value: string, locale: string): string {
  // A bare YYYY-MM-DD is a calendar date: format it in UTC so it never shifts with the zone.
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const d = new Date(bare ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat(tag(locale), {
    dateStyle: "medium",
    timeZone: bare ? "UTC" : "Asia/Kolkata",
  }).format(d);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
