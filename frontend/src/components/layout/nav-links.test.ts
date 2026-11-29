import { describe, expect, it } from "vitest";
import { accountLinks, isActivePath, navLinks, shouldShowBottomNav } from "./nav-links";

describe("nav links", () => {
  it("lists Chadava and Temple Pujas as separate products, in order", () => {
    expect(navLinks.map((l) => [l.href, l.labelKey])).toEqual([
      ["/", "home"],
      ["/pujas", "pujas"],
      ["/chadava", "chadava"],
      ["/temples", "templePujas"],
      ["/library", "library"],
      ["/about", "about"],
    ]);
    expect(new Set(navLinks.map((l) => l.href)).size).toBe(navLinks.length);
  });

  it("marks nested routes active, and only the matching product", () => {
    expect(isActivePath("/chadava", "/chadava")).toBe(true);
    expect(isActivePath("/chadava/x", "/chadava")).toBe(true);
    expect(isActivePath("/temples", "/chadava")).toBe(false);
    expect(isActivePath("/pujas/vivah", "/pujas")).toBe(true);
    expect(isActivePath("/pujas", "/")).toBe(false);
  });

  it("keeps bookings reachable from the menu", () => {
    expect(accountLinks.map((l) => l.href)).toContain("/account/bookings");
  });

  it("puts My offerings and temple puja bookings in the account menu", () => {
    const hrefs = accountLinks.map((l) => l.href);
    expect(hrefs).toContain("/account/offerings");
    expect(hrefs).toContain("/account/temple-bookings");
    // The main header bar is untouched (a past bug was overflow at <= 390px).
    expect(navLinks).toHaveLength(6);
  });

  it("shows the bottom bar on the library list but not on the player page", () => {
    expect(shouldShowBottomNav("/library")).toBe(true);
    expect(shouldShowBottomNav("/library/ganesh-puja")).toBe(false);
  });

  it("shows the bottom bar on /chadava like /pujas and /temples", () => {
    for (const p of ["/pujas", "/chadava", "/temples", "/account", "/account/bookings"])
      expect(shouldShowBottomNav(p)).toBe(true);
    expect(shouldShowBottomNav("/")).toBe(false);
    expect(shouldShowBottomNav("/about")).toBe(false);
    expect(shouldShowBottomNav("/pujas/vivah")).toBe(false);
  });
});
