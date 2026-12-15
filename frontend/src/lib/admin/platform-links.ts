/**
 * Every entry point of the platform that someone may need to hand to a pandit, a temple, a customer or a
 * colleague: the public forms, the sign-in pages and the portals. The admin sections come from `ADMIN_NAV`
 * (filtered by what the signed-in person may open), so they are not repeated here.
 *
 * Paths have no locale prefix; the page adds the visitor's language. Routes with an id in them are left out:
 * they cannot be shared without one.
 */
export type PlatformLinkGroup = "customers" | "pandits" | "temples";

export interface PlatformLink {
  /** Message key under `admin.links.items`. */
  id: string;
  href: string;
  group: PlatformLinkGroup;
}

export const PLATFORM_LINKS: readonly PlatformLink[] = [
  // Customers and the public site
  { id: "home", href: "/", group: "customers" },
  { id: "pujas", href: "/pujas", group: "customers" },
  { id: "templePujas", href: "/temples", group: "customers" },
  { id: "chadava", href: "/chadava", group: "customers" },
  { id: "festivals", href: "/festivals", group: "customers" },
  { id: "library", href: "/library", group: "customers" },
  { id: "premium", href: "/premium", group: "customers" },
  { id: "about", href: "/about", group: "customers" },
  { id: "signIn", href: "/sign-in", group: "customers" },
  { id: "account", href: "/account", group: "customers" },
  { id: "myBookings", href: "/account/bookings", group: "customers" },
  // Pandits
  { id: "becomePandit", href: "/become-a-pandit", group: "pandits" },
  { id: "panditApply", href: "/become-a-pandit/apply", group: "pandits" },
  { id: "panditStatus", href: "/become-a-pandit/status", group: "pandits" },
  { id: "panditSignIn", href: "/pandit/sign-in", group: "pandits" },
  { id: "panditPortal", href: "/pandit", group: "pandits" },
  { id: "panditJobs", href: "/pandit/jobs", group: "pandits" },
  { id: "panditAvailability", href: "/pandit/availability", group: "pandits" },
  { id: "panditEarnings", href: "/pandit/earnings", group: "pandits" },
  { id: "panditBank", href: "/pandit/bank", group: "pandits" },
  { id: "panditTraining", href: "/pandit/training", group: "pandits" },
  // Temples
  { id: "templeSignIn", href: "/temple-portal/sign-in", group: "temples" },
  { id: "templePortal", href: "/temple-portal", group: "temples" },
  { id: "templePujasPortal", href: "/temple-portal/pujas", group: "temples" },
  { id: "templeSlots", href: "/temple-portal/slots", group: "temples" },
  { id: "templeBookings", href: "/temple-portal/bookings", group: "temples" },
  { id: "templeRequests", href: "/temple-portal/requests", group: "temples" },
  { id: "templeChadawa", href: "/temple-portal/chadawa", group: "temples" },
  { id: "templeOfferings", href: "/temple-portal/offerings", group: "temples" },
  { id: "templeSettlements", href: "/temple-portal/settlements", group: "temples" },
];

/** The full address of `href` in `locale` on `origin`, as it would be pasted into a message. */
export function absoluteUrl(origin: string, locale: string, href: string): string {
  return `${origin}/${locale}${href === "/" ? "" : href}`;
}

/** Whether a link matches what was typed in the search box (label, description or path). */
export function matchesQuery(parts: readonly string[], query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === "" || parts.some((p) => p.toLowerCase().includes(q));
}
