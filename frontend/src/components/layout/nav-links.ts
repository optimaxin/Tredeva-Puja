/**
 * Single source of truth for the header, mobile menu and footer links. Only routes that exist.
 *
 * Chadava (an offering sent to a temple) and Temple Pujas (a puja performed at a temple on
 * your behalf) are two separate products, so each has its own entry and page. The Temple
 * Pujas route stays `/temples` so existing links keep working.
 *
 * `from` is the breakpoint at which the link appears in the desktop bar. "Home" waits for
 * `lg` because the logo is already a home link and the tablet bar is the tightest fit.
 */
export const navLinks = [
  { href: "/", labelKey: "home", from: "lg" },
  { href: "/pujas", labelKey: "pujas", from: "md" },
  { href: "/chadava", labelKey: "chadava", from: "md" },
  { href: "/temples", labelKey: "templePujas", from: "md" },
  { href: "/library", labelKey: "library", from: "lg" },
  { href: "/about", labelKey: "about", from: "md" },
] as const;

export type NavLabelKey = (typeof navLinks)[number]["labelKey"];

/** Account links shown under the main links in the mobile menu when signed in (the bottom bar has one slot). */
export const accountLinks = [
  { href: "/account/bookings", labelKey: "myBookings" },
  { href: "/account/offerings", labelKey: "myOfferings" },
  { href: "/account/temple-bookings", labelKey: "myTempleBookings" },
  { href: "/account/addresses", labelKey: "myAddresses" },
  { href: "/account/family", labelKey: "myFamily" },
  { href: "/account", labelKey: "myAccount" },
] as const;

/** Where the "Book Now" pill points until the booking flow exists. */
export const BOOK_NOW_HREF = "/pujas";

/** True when `pathname` (locale-free) is `href` or inside it. "/" only matches exactly. */
export function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * App-like routes (locale-free path prefixes) where the bar shows on mobile. The cinematic
 * marketing pages (home, about) hide it so the hero stays full-bleed. Flow pages that own the
 * bottom edge (e.g. a sticky "Book now" bar on puja detail, the booking steps) should be
 * listed in BOTTOM_NAV_HIDDEN_ON; it wins over SHOW.
 */
export const BOTTOM_NAV_SHOW_ON = [
  "/pujas",
  "/chadava",
  "/temples",
  "/library",
  "/account",
] as const;
export const BOTTOM_NAV_HIDDEN_ON: readonly string[] = [];
/**
 * Descendant-only hides: "/pujas/" hides the bar on /pujas/<slug> (the puja detail page owns
 * the bottom edge with its sticky "Book now" bar) while /pujas itself keeps it. "/library/"
 * does the same for the video player page, which needs the full screen.
 */
export const BOTTOM_NAV_HIDDEN_UNDER: readonly string[] = ["/pujas/", "/library/"];

export function shouldShowBottomNav(pathname: string): boolean {
  if (BOTTOM_NAV_HIDDEN_ON.some((p) => isActivePath(pathname, p))) return false;
  if (BOTTOM_NAV_HIDDEN_UNDER.some((p) => pathname.startsWith(p))) return false;
  return BOTTOM_NAV_SHOW_ON.some((p) => isActivePath(pathname, p));
}
