/**
 * Maps an incoming URL (custom scheme `tredevacustomer://bookings/<id>` or a universal link on the web domain) to an
 * expo-router path. expo-router resolves the same files natively; this exists for notification taps, which carry the
 * `data` of the push (`{ bookingId }` / `{ url }`) and must navigate without a URL.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,100}$/;

export function routeForUrl(url: string): string | null {
  const raw = url.trim();
  const web = /^https?:\/\/[^/]+(\/[^?#]*)?/i.exec(raw);
  // tredevacustomer://bookings/<id>: the "host" is the first path segment.
  const custom = /^[a-z][a-z0-9+.-]*:\/\/([^?#]*)/i.exec(raw);
  const path = web ? (web[1] ?? "/") : custom ? `/${custom[1]}` : raw.split(/[?#]/)[0]!;
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "bookings" && parts[1] && UUID.test(parts[1])) {
    const sub = parts[2];
    return sub === "track" || sub === "chat" ? `/bookings/${parts[1]}/${sub}` : `/bookings/${parts[1]}`;
  }
  if ((parts[0] === "pujas" || parts[0] === "puja") && parts[1] && SLUG.test(parts[1])) return `/pujas/${parts[1]}`;
  // Public web pages that exist natively too (shared links, QR codes on kits). The locale prefix (/en, /hi) is dropped.
  const [head, second, third, fourth] = parts[0] === "en" || parts[0] === "hi" ? parts.slice(1) : parts;
  if ((head === "puja-category" || head === "deity" || head === "festivals" || head === "temples" || head === "library") && second && SLUG.test(second)) {
    if (head === "temples" && third === "book" && fourth && UUID.test(fourth)) return `/temples/${second}/book/${fourth}`;
    return `/${head}/${second}`;
  }
  if (head === "verify" && second) return `/verify/${encodeURIComponent(second)}`;
  if (head === "chadava" && second === "offer") return "/chadava/offer";
  if (head === "temples" || head === "festivals" || head === "library" || head === "chadava" || head === "premium" || head === "about" || head === "become-a-pandit") return `/${head}`;
  if (parts[0] === "notifications") return "/notifications";
  return null;
}

/** Route for a notification tap from its `data` payload. */
export function routeForNotificationData(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  if (typeof data.url === "string") {
    const r = routeForUrl(data.url);
    if (r) return r;
  }
  if (typeof data.bookingId === "string" && UUID.test(data.bookingId)) return `/bookings/${data.bookingId}`;
  return null;
}
