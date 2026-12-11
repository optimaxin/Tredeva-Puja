import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@tredeva/shared";
import {
  checkCustomAmount, cleanNames, distinctCities, distinctDeities, filterTempleChoices, filterTemples, groupSlotsByDay,
  isConsistentQuote, isPayable, isSlotBookable, offeringAmount, parseRupeesToPaise, quoteFromError, serializeNameList,
  serializeNames, templeName,
} from "./temple-logic";
import { formatDateRange, formatDuration, paragraphs, primaryMode } from "./catalog-logic";
import { activeFilterCount, EMPTY_FILTERS, filtersToParams, hasActiveFilters, sanitizeFilters } from "./library-filters";
import { perMonthPaise, pollUntilPremium, startSubscription, yearlySavingPercent } from "./premium-logic";
import { FAKE_PROVIDER_KEY_ID, payChadawa, payTempleBooking, takeSplitPayment } from "./split-pay";
import { applyFamilyMember, confirmedPolicy, initialMode, isNotBookable, isSlotError, knownFlags, priceChanged, quoteAddsUp } from "./booking-extras";
import { createInputFor, emptyDraft } from "./booking-draft";
import type { Quote } from "./types";
import { createIdempotencyKeys } from "./idempotency";
import { CheckoutUnavailableError } from "./razorpay";
import { DEFAULT_WEB_URL, webLink } from "./web-link";
import type { ChadawaQuote, Offering, SplitOrder, TempleSlot, TempleSummary } from "./types-discover";

const offering = (o: Partial<Offering> = {}): Offering => ({
  id: "o1", slug: "o", name: "Aarti", nameHi: null, description: null, descriptionHi: null, amountPaise: null, minPaise: 10_100, maxPaise: 500_000, ...o,
});
const temple = (t: Partial<TempleSummary> = {}): TempleSummary => ({
  id: "t1", slug: "kashi", name: "Kashi Vishwanath", nameHi: "काशी विश्वनाथ", legalName: "Trust", city: "Varanasi", state: "UP",
  deitySlugs: ["shiva"], description: "Ancient jyotirlinga", descriptionHi: null, images: [], latitude: null, longitude: null, ...t,
});

describe("rupees and custom amounts", () => {
  it("parses rupees to integer paise", () => {
    expect(parseRupeesToPaise("501")).toBe(50_100);
    expect(parseRupeesToPaise("1,100")).toBe(110_000);
    expect(parseRupeesToPaise("251.5")).toBe(25_150);
    expect(parseRupeesToPaise("251.55")).toBe(25_155);
    expect(parseRupeesToPaise("0")).toBeNull();
    expect(parseRupeesToPaise("12.345")).toBeNull();
    expect(parseRupeesToPaise("-5")).toBeNull();
    expect(parseRupeesToPaise("abc")).toBeNull();
    expect(parseRupeesToPaise("1000000000")).toBeNull();
  });
  it("checks a custom amount against the offering's inclusive min and max", () => {
    const o = offering();
    expect(checkCustomAmount("", o)).toEqual({ ok: false, problem: "empty" });
    expect(checkCustomAmount("1x", o)).toEqual({ ok: false, problem: "format" });
    expect(checkCustomAmount("100", o)).toEqual({ ok: false, problem: "below" });
    expect(checkCustomAmount("101", o)).toEqual({ ok: true, paise: 10_100 });
    expect(checkCustomAmount("5000", o)).toEqual({ ok: true, paise: 500_000 });
    expect(checkCustomAmount("5000.01", o)).toEqual({ ok: false, problem: "above" });
  });
  it("uses the fixed amount, ignoring typed text", () => {
    expect(offeringAmount(offering({ amountPaise: 25_100 }), "999")).toBe(25_100);
    expect(offeringAmount(offering(), "")).toBeNull();
    expect(offeringAmount(offering(), "200")).toBe(20_000);
  });
});

describe("chadava quote", () => {
  const q = (p: Partial<ChadawaQuote> = {}): ChadawaQuote => ({
    quoteId: "q", offeringPaise: 50_000, feePaise: 2_500, feeGstPaise: 450, totalPaise: 52_500, currency: "INR",
    expiresAt: new Date(Date.now() + 60_000).toISOString(), ...p,
  });
  it("is consistent only when total = offering + fee in whole paise", () => {
    expect(isConsistentQuote(q())).toBe(true);
    expect(isConsistentQuote(q({ totalPaise: 52_000 }))).toBe(false);
    expect(isConsistentQuote(q({ offeringPaise: 0, totalPaise: 2_500 }))).toBe(false);
    expect(isConsistentQuote(q({ feePaise: 0.5, totalPaise: 50_000.5 }))).toBe(false);
    expect(isConsistentQuote(q({ feePaise: -1, totalPaise: 49_999 }))).toBe(false);
  });
  it("is payable only while unexpired", () => {
    expect(isPayable(q(), Date.now())).toBe(true);
    expect(isPayable(q({ expiresAt: new Date(Date.now() - 1).toISOString() }), Date.now())).toBe(false);
    expect(isPayable(q({ totalPaise: 1 }), Date.now())).toBe(false);
  });
  it("reads the fresh quote of a QUOTE_EXPIRED error", () => {
    const fresh = q({ quoteId: "q2" });
    const err = new ApiError({ status: 409, code: "QUOTE_EXPIRED", message: "x", details: { quote: { ...fresh, feeGstPaise: undefined } } });
    expect(quoteFromError(err)?.quoteId).toBe("q2");
    expect(quoteFromError(new ApiError({ status: 409, code: "QUOTE_EXPIRED", message: "x" }))).toBeNull();
    expect(quoteFromError(new ApiError({ status: 409, code: "OTHER", message: "x", details: { quote: fresh } }))).toBeNull();
    expect(quoteFromError(new Error("x"))).toBeNull();
  });
});

describe("sankalp names", () => {
  it("trims, collapses spaces, de-duplicates case-insensitively and caps at 10 names of 80 chars", () => {
    expect(cleanNames(["  Ram  Kumar ", "ram kumar", "", "Sita"])).toEqual(["Ram Kumar", "Sita"]);
    expect(cleanNames(Array.from({ length: 12 }, (_, i) => `N${i}`))).toHaveLength(10);
    expect(cleanNames(["a".repeat(100)])[0]).toHaveLength(80);
  });
  it("serialises chadava names as one string of at most 300 characters", () => {
    expect(serializeNames([])).toBeUndefined();
    expect(serializeNames(["Ram", "Sita"])).toBe("Ram, Sita");
    const long = Array.from({ length: 10 }, (_, i) => `${i}${"x".repeat(78)}`);
    const out = serializeNames(long)!;
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.split(", ")).toHaveLength(3);
  });
  it("serialises temple booking names as an array", () => {
    expect(serializeNameList([" ", ""])).toBeUndefined();
    expect(serializeNameList(["Ram", "ram", "Sita"])).toEqual(["Ram", "Sita"]);
  });
});

describe("temple directory", () => {
  const list = [temple(), temple({ id: "t2", slug: "d", name: "Dwarkadhish", nameHi: null, city: "Dwarka", state: "GJ", deitySlugs: ["krishna"], description: null })];
  it("filters by city, deity and free text", () => {
    expect(filterTemples(list, { city: "Dwarka", deity: "", q: "" }).map((t) => t.slug)).toEqual(["d"]);
    expect(filterTemples(list, { city: "", deity: "shiva", q: "" }).map((t) => t.slug)).toEqual(["kashi"]);
    expect(filterTemples(list, { city: "", deity: "", q: "jyotirlinga" }).map((t) => t.slug)).toEqual(["kashi"]);
    expect(filterTemples(list, { city: "", deity: "", q: "  GJ " }).map((t) => t.slug)).toEqual(["d"]);
    expect(filterTemples(list, { city: "", deity: "", q: "zzz" })).toEqual([]);
  });
  it("lists distinct sorted cities and deities", () => {
    expect(distinctCities(list)).toEqual(["Dwarka", "Varanasi"]);
    expect(distinctDeities(list)).toEqual(["krishna", "shiva"]);
  });
  it("names the temple in the active language with an English fallback", () => {
    expect(templeName(list[0]!, "hi")).toBe("काशी विश्वनाथ");
    expect(templeName(list[1]!, "hi")).toBe("Dwarkadhish");
    expect(templeName(list[0]!, "en")).toBe("Kashi Vishwanath");
  });
  it("filters the chadava temple picker by name, Hindi name and city", () => {
    expect(filterTempleChoices(list, "dwarka")).toHaveLength(1);
    expect(filterTempleChoices(list, "काशी")).toHaveLength(1);
    expect(filterTempleChoices(list, "  ")).toHaveLength(2);
  });
});

describe("temple slots", () => {
  const slot = (id: string, startsAt: string, p: Partial<TempleSlot> = {}): TempleSlot => ({
    id, startsAt, endsAt: startsAt, capacity: 10, seatsLeft: 3, status: "open", ...p,
  });
  it("groups by IST calendar day in time order", () => {
    // 19:00Z is 00:30 IST the next day.
    const days = groupSlotsByDay([slot("c", "2026-12-10T19:00:00Z"), slot("b", "2026-12-10T05:00:00Z"), slot("a", "2026-12-10T03:00:00Z")]);
    expect([...days.keys()]).toEqual(["2026-12-10", "2026-12-11"]);
    expect(days.get("2026-12-10")!.map((s) => s.id)).toEqual(["a", "b"]);
  });
  it("is bookable only when open with seats left", () => {
    expect(isSlotBookable(slot("a", "2026-12-10T03:00:00Z"))).toBe(true);
    expect(isSlotBookable(slot("a", "2026-12-10T03:00:00Z", { seatsLeft: 0 }))).toBe(false);
    expect(isSlotBookable(slot("a", "2026-12-10T03:00:00Z", { status: "full" }))).toBe(false);
    expect(isSlotBookable(slot("a", "2026-12-10T03:00:00Z", { status: "closed" }))).toBe(false);
  });
});

describe("catalog format", () => {
  it("formats durations", () => {
    expect(formatDuration(90, "en")).toBe("1 hr 30 min");
    expect(formatDuration(120, "en")).toBe("2 hr");
    expect(formatDuration(45, "en")).toBe("45 min");
    expect(formatDuration(60, "hi")).toContain("घंटे");
  });
  it("formats date ranges", () => {
    expect(formatDateRange("2026-11-12", "2026-11-12", "en")).toMatch(/12 Nov(ember)? 2026/);
    expect(formatDateRange("2026-11-12", "2026-11-14", "en")).toMatch(/^12 – 14 Nov(ember)? 2026$/);
    expect(formatDateRange("2026-10-30", "2026-11-02", "en")).toMatch(/^30 Oct – 2 Nov(ember)? 2026$/);
  });
  it("prefers the offline mode and splits paragraphs", () => {
    expect(primaryMode([{ mode: "online" }, { mode: "offline" }])?.mode).toBe("offline");
    expect(primaryMode([])).toBeNull();
    expect(paragraphs("a\n\nb\n\n\n c ")).toEqual(["a", "b", "c"]);
    expect(paragraphs(null)).toEqual([]);
  });
});

describe("library filters", () => {
  it("sanitises unknown difficulty/access and caps the search", () => {
    const f = sanitizeFilters({ q: "x".repeat(150), difficulty: "expert", access: "premium", deity: " shiva " });
    expect(f.q).toHaveLength(100);
    expect(f.difficulty).toBe("");
    expect(f.access).toBe("premium");
    expect(f.deity).toBe("shiva");
  });
  it("builds API params and counts active filters without the text search", () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    const f = { ...EMPTY_FILTERS, q: " om ", access: "free" as const, difficulty: "beginner" as const };
    expect(activeFilterCount(f)).toBe(2);
    expect(filtersToParams(f, "c1")).toEqual({ q: "om", deity: undefined, puja: undefined, festival: undefined, difficulty: "beginner", access: "free", cursor: "c1", limit: 24 });
    expect(filtersToParams(EMPTY_FILTERS).cursor).toBeUndefined();
  });
});

describe("premium plans", () => {
  it("shows a yearly plan's monthly equivalent", () => {
    expect(perMonthPaise("yearly", 119_900)).toBe(9_992);
    expect(perMonthPaise("monthly", 14_900)).toBe(14_900);
  });
  it("computes the yearly saving percent, 0 when not cheaper", () => {
    expect(yearlySavingPercent(10_000, 90_000)).toBe(25);
    expect(yearlySavingPercent(10_000, 120_000)).toBe(0);
    expect(yearlySavingPercent(0, 100)).toBe(0);
  });
  it("polls until premium, tolerating blips, and stops at the timeout or when aborted", async () => {
    let n = 0;
    const me = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new Error("blip");
      return { premium: n >= 3, source: "subscription" as const };
    });
    const out = await pollUntilPremium({ me, sleep: async () => undefined, intervalMs: 1, timeoutMs: 1000 });
    expect(out.kind).toBe("premium");
    expect(me).toHaveBeenCalledTimes(3);
    let t = 0;
    const timeout = await pollUntilPremium({ me: async () => ({ premium: false, source: null }), sleep: async () => { t += 10; }, now: () => t, intervalMs: 10, timeoutMs: 35 });
    expect(timeout.kind).toBe("timeout");
    expect((await pollUntilPremium({ me, signal: { aborted: true } })).kind).toBe("aborted");
  });
  it("subscribes, opens checkout in subscription mode and forwards a successful callback as a hint", async () => {
    const api = {
      subscribe: vi.fn(async () => ({ subscriptionId: "s1", providerSubscriptionId: "sub_x", keyId: "rzp_k" })),
      verify: vi.fn(async () => ({ id: "s1", planCode: "premium_monthly", status: "active", currentPeriodEnd: null })),
    };
    const checkout = vi.fn(async () => ({ kind: "success" as const, payment: { razorpayPaymentId: "p", razorpaySubscriptionId: "sub_x", razorpaySignature: "sig" } }));
    const r = await startSubscription({ api, checkout, planCode: "premium_monthly", idempotencyKey: "k1", brandName: "B" });
    expect(api.subscribe).toHaveBeenCalledWith("premium_monthly", "k1");
    expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ key: "rzp_k", subscription_id: "sub_x" }));
    expect(r.kind).toBe("paid-hint");
    expect(api.verify).toHaveBeenCalledWith("s1", expect.objectContaining({ razorpaySignature: "sig" }));
  });
  it("does not verify when the sheet was closed, and ignores a failing verify hint", async () => {
    const api = { subscribe: async () => ({ subscriptionId: "s1", providerSubscriptionId: "sub_x", keyId: "k" }), verify: vi.fn(async () => { throw new Error("x"); }) };
    const closed = await startSubscription({ api, checkout: async () => ({ kind: "closed", failure: null }), planCode: "p", idempotencyKey: "k", brandName: "B" });
    expect(closed).toMatchObject({ kind: "closed", failure: null });
    expect(api.verify).not.toHaveBeenCalled();
    const ok = await startSubscription({ api, checkout: async () => ({ kind: "success", payment: { razorpayPaymentId: "p", razorpaySubscriptionId: "s", razorpaySignature: "g" } }), planCode: "p", idempotencyKey: "k", brandName: "B" });
    expect(ok).toMatchObject({ kind: "paid-hint", verified: null });
  });
});

describe("split payments", () => {
  const order = (o: Partial<SplitOrder> = {}): SplitOrder => ({ orderId: "ord", keyId: "rzp_live", amountPaise: 52_500, currency: "INR", reference: "CH-1", ...o });
  const quote: ChadawaQuote = { quoteId: "q1", offeringPaise: 50_000, feePaise: 2_500, feeGstPaise: 450, totalPaise: 52_500, currency: "INR", expiresAt: "2099-01-01T00:00:00Z" };
  const view = (status: string) => ({ id: "v", reference: "CH-1", status }) as never;
  const payment = { razorpay_payment_id: "p", razorpay_order_id: "ord", razorpay_signature: "s" };
  const base = { brandName: "B", keys: createIdempotencyKeys(() => "key-1") };

  it("pays a chadava quote: order with an idempotency key, checkout, verify", async () => {
    const api = { pay: vi.fn(async () => order()), verify: vi.fn(async () => view("paid")), fakeCapture: vi.fn(), offeringsMine: vi.fn() };
    const checkout = vi.fn(async () => ({ kind: "success" as const, payment }));
    const r = await payChadawa({ ...base, api, checkout }, quote, "B");
    expect(api.pay).toHaveBeenCalledWith("q1", "key-1");
    expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ key: "rzp_live", amount: 52_500, order_id: "ord" }));
    expect(api.verify).toHaveBeenCalledWith({ quoteId: "q1", razorpayOrderId: "ord", razorpayPaymentId: "p", razorpaySignature: "s" });
    expect(r.kind).toBe("paid");
  });
  it("reports a closed sheet without verifying, and an unavailable native module", async () => {
    const api = { pay: async () => order(), verify: vi.fn(), fakeCapture: vi.fn(), offeringsMine: vi.fn() };
    expect((await payChadawa({ ...base, api, checkout: async () => ({ kind: "closed", failure: "declined" }) }, quote, "")).kind).toBe("closed");
    expect(api.verify).not.toHaveBeenCalled();
    const un = await payChadawa({ ...base, api, checkout: async () => { throw new CheckoutUnavailableError(); } }, quote, "");
    expect(un.kind).toBe("unavailable");
  });
  it("leaves a network failure after payment to the webhook but surfaces a bad signature", async () => {
    const checkout = async () => ({ kind: "success" as const, payment });
    const net = { pay: async () => order(), verify: async () => { throw new Error("offline"); }, fakeCapture: vi.fn(), offeringsMine: vi.fn() };
    expect((await payChadawa({ ...base, api: net, checkout }, quote, "")).kind).toBe("confirming");
    const bad = { ...net, verify: async () => { throw new ApiError({ status: 400, code: "PAYMENT_SIGNATURE_INVALID", message: "x" }); } };
    expect((await payChadawa({ ...base, api: bad, checkout }, quote, "")).kind).toBe("error");
  });
  it("reports a refund when the capture could not be applied", async () => {
    const api = { pay: async () => order(), verify: async () => view("refunded"), fakeCapture: vi.fn(), offeringsMine: vi.fn() };
    expect((await payChadawa({ ...base, api, checkout: async () => ({ kind: "success", payment }) }, quote, "")).kind).toBe("refunded");
  });
  it("returns an error result when creating the order fails (QUOTE_EXPIRED reaches the caller)", async () => {
    const e = new ApiError({ status: 409, code: "QUOTE_EXPIRED", message: "x" });
    const r = await payChadawa({ ...base, api: { pay: async () => { throw e; }, verify: vi.fn(), fakeCapture: vi.fn(), offeringsMine: vi.fn() }, checkout: vi.fn() }, quote, "");
    expect(r).toMatchObject({ kind: "error", error: e });
  });
  it("confirms through the dev provider without opening a sheet", async () => {
    const checkout = vi.fn();
    const r = await takeSplitPayment(
      { ...base, checkout, verify: vi.fn(), fakeConfirm: async () => view("paid"), isDone: (v: { status: string }) => v.status === "paid", isRefunded: () => false },
      order({ keyId: FAKE_PROVIDER_KEY_ID }),
      "d",
    );
    expect(r.kind).toBe("paid");
    expect(checkout).not.toHaveBeenCalled();
  });
  it("pays a held temple booking with one key per booking and confirms on 'confirmed'", async () => {
    const booking = { id: "b1", reference: "TB-1", status: "held" } as never;
    const api = { payBooking: vi.fn(async () => order({ reference: "TB-1" })), verifyBooking: vi.fn(async () => ({ id: "b1", status: "confirmed" }) as never), fakeCapture: vi.fn(), bookingMine: vi.fn() };
    const r = await payTempleBooking({ ...base, api, checkout: async () => ({ kind: "success", payment }) }, booking);
    expect(api.payBooking).toHaveBeenCalledWith("b1", "key-1");
    expect(api.verifyBooking).toHaveBeenCalledWith(expect.objectContaining({ bookingId: "b1" }));
    expect(r.kind).toBe("paid");
  });
});

describe("web links", () => {
  it("builds locale-prefixed web links, falling back to the deployed site", () => {
    expect(webLink("hi", "/become-a-pandit/apply", "https://x.test")).toBe("https://x.test/hi/become-a-pandit/apply");
    expect(webLink("en", "library/x", null)).toBe(`${DEFAULT_WEB_URL}/en/library/x`);
    expect(webLink("mr", "/", "https://x.test")).toBe("https://x.test/en/");
  });
});

describe("booking extras", () => {
  const quote = (total: number, lines = [10_000, 5_000]): Quote => ({
    currency: "INR", lines: lines.map((a, i) => ({ code: `l${i}`, labelEn: "a", labelHi: "b", amountPaise: a })), totalPaise: total,
    taxablePaise: 0, gstPaise: 0, gstBps: 1800, configVersion: 1, flags: [], expiresAt: "2099-01-01T00:00:00Z",
  });
  it("fills sankalp name and gotra from a family member, keeping a typed gotra when the member has none", () => {
    const d = { ...emptyDraft("en"), gotra: "Kashyap" };
    const m = { id: "f1", name: "Sita Devi", relation: "spouse", gotra: null, dateOfBirth: null, nakshatra: null, createdAt: "" };
    expect(applyFamilyMember(d, m)).toEqual({ familyMemberId: "f1", sankalpName: "Sita Devi", gotra: "Kashyap" });
    expect(applyFamilyMember(d, { ...m, gotra: "Bharadwaj" }).gotra).toBe("Bharadwaj");
    expect(applyFamilyMember(d, null)).toEqual({ familyMemberId: null });
  });
  it("sends the family member with the booking", () => {
    const d = { ...emptyDraft("en"), mode: "online" as const, slotStartsAt: "2026-12-12T04:00:00Z", familyMemberId: "f1" };
    expect(createInputFor(d, "p1")).toMatchObject({ familyMemberId: "f1" });
    expect(createInputFor({ ...d, familyMemberId: null }, "p1")?.familyMemberId).toBeUndefined();
  });
  it("flags a quote whose total is not the sum of its lines", () => {
    expect(quoteAddsUp(quote(15_000))).toBe(true);
    expect(quoteAddsUp(quote(14_999))).toBe(false);
  });
  it("detects a changed price only against an earlier quote", () => {
    expect(priceChanged(null, quote(15_000))).toBe(false);
    expect(priceChanged(quote(15_000), quote(15_000))).toBe(false);
    expect(priceChanged(quote(15_000), quote(16_000))).toBe(true);
  });
  it("classifies slot and not-bookable errors", () => {
    const e = (code: string) => new ApiError({ status: 409, code, message: "x" });
    expect(isSlotError(e("SLOT_UNAVAILABLE"))).toBe(true);
    expect(isSlotError(e("LEAD_TIME_TOO_SHORT"))).toBe(true);
    expect(isSlotError(e("ADDRESS_NOT_SERVICEABLE"))).toBe(true);
    expect(isSlotError(e("OTHER"))).toBe(false);
    expect(isSlotError(new Error("x"))).toBe(false);
    expect(isNotBookable(e("PUJA_NOT_BOOKABLE"))).toBe(true);
  });
  it("shows only known flags and only a confirmed refund policy", () => {
    expect(knownFlags(["city_band_default", "weird"])).toEqual(["city_band_default"]);
    const p = { freeCancelHoursBefore: 24, beforeAssignmentBps: 10000, afterAssignmentBps: 5000, afterDispatchBps: 2500, afterStartBps: 0, isPlaceholder: true };
    expect(confirmedPolicy(p)).toBeNull();
    expect(confirmedPolicy({ ...p, isPlaceholder: false })).not.toBeNull();
    expect(confirmedPolicy(null)).toBeNull();
  });
  it("preselects the only bookable mode", () => {
    expect(initialMode([{ mode: "online" as const }])).toBe("online");
    expect(initialMode([{ mode: "online" as const }, { mode: "offline" as const }])).toBeNull();
    expect(initialMode([])).toBeNull();
  });
});

import { deityLabel, humanizeSlug } from "./temple-logic";
describe("deity labels", () => {
  it("humanises an unknown slug and prefers the catalog name", () => {
    expect(humanizeSlug("kashi-vishwanath")).toBe("Kashi Vishwanath");
    expect(deityLabel("shiva", new Map([["shiva", "Lord Shiva"]]))).toBe("Lord Shiva");
    expect(deityLabel("hanuman", new Map())).toBe("Hanuman");
  });
});

import { durationMinutes, formatClock, mantraLines, pickText, sortByStart, videoTitle, watchedPercent } from "./library-logic";
describe("library display", () => {
  it("formats clock positions", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(425_000)).toBe("7:05");
    expect(formatClock(3_723_000)).toBe("1:02:03");
    expect(formatClock(-5)).toBe("0:00");
    expect(formatClock(Number.NaN)).toBe("0:00");
  });
  it("rounds duration to whole minutes, at least one", () => {
    expect(durationMinutes(10)).toBe(1);
    expect(durationMinutes(750)).toBe(13);
  });
  it("falls back to the other language for blank text", () => {
    expect(pickText("Ganesh", "गणेश", "hi")).toBe("गणेश");
    expect(pickText("Ganesh", " ", "hi")).toBe("Ganesh");
    expect(videoTitle({ titleEn: "", titleHi: "गणेश" }, "en")).toBe("गणेश");
  });
  it("sorts markers by start and keeps ties in input order", () => {
    expect(sortByStart([{ startMs: 5, id: "a" }, { startMs: 1, id: "b" }, { startMs: 5, id: "c" }]).map((m) => m.id)).toEqual(["b", "a", "c"]);
  });
  it("prints the Devanagari line first and the meaning only in English mode", () => {
    const m = { id: "1", startMs: 0, endMs: 1, textHi: "ॐ", textEn: "Om", transliteration: "Om " };
    expect(mantraLines(m, "hi")).toEqual({ primary: "ॐ", secondary: ["Om"] });
    expect(mantraLines(m, "en")).toEqual({ primary: "ॐ", secondary: ["Om", "Om"] });
    expect(mantraLines({ ...m, transliteration: undefined, textEn: undefined }, "en").secondary).toEqual([]);
  });
  it("computes watched percent", () => {
    const base = { durationSeconds: 100 };
    expect(watchedPercent(base)).toBe(0);
    expect(watchedPercent({ ...base, progress: { positionMs: 25_000, completed: false } })).toBe(25);
    expect(watchedPercent({ ...base, progress: { positionMs: 1, completed: true } })).toBe(100);
    expect(watchedPercent({ durationSeconds: 0, progress: { positionMs: 1, completed: false } })).toBe(0);
    expect(watchedPercent({ ...base, progress: { positionMs: 999_999, completed: false } })).toBe(100);
  });
});

import { KIT_CODE_RE, lookupCode, parseKitPayload } from "./kit-logic";
describe("kit codes", () => {
  const sig = "A".repeat(86);
  it("reads the code out of a QR payload", () => {
    expect(parseKitPayload(`TK1.ABCDEFGHJKMN.${sig}`)).toEqual({ code: "ABCDEFGHJKMN", signature: sig });
    expect(parseKitPayload(`TK1.ABCDEFGHJKMN.short`)).toBeNull();
    expect(parseKitPayload("ABCDEFGHJKMN")).toBeNull();
  });
  it("looks up the code from a payload or as typed, and knows the alphabet", () => {
    expect(lookupCode(`  TK1.ABCDEFGHJKMN.${sig} `)).toBe("ABCDEFGHJKMN");
    expect(lookupCode(" abc ")).toBe("abc");
    expect(KIT_CODE_RE.test("ABCDEFGHJKMN")).toBe(true);
    expect(KIT_CODE_RE.test("ABCDEFGHJKM0")).toBe(false);
  });
});

import { routeForUrl } from "./deep-link";
describe("deep links to discovery screens", () => {
  const ID = "123e4567-e89b-42d3-a456-426614174000";
  it("maps shared web links, with or without the locale prefix", () => {
    expect(routeForUrl("https://x.test/en/temples/kashi-vishwanath")).toBe("/temples/kashi-vishwanath");
    expect(routeForUrl("https://x.test/hi/festivals/diwali")).toBe("/festivals/diwali");
    expect(routeForUrl("https://x.test/library/ganesh-puja")).toBe("/library/ganesh-puja");
    expect(routeForUrl("https://x.test/en/deity/shiva")).toBe("/deity/shiva");
    expect(routeForUrl("https://x.test/en/puja-category/griha-pravesh")).toBe("/puja-category/griha-pravesh");
    expect(routeForUrl(`https://x.test/en/temples/kashi/book/${ID}`)).toBe(`/temples/kashi/book/${ID}`);
    expect(routeForUrl("tredevacustomer://verify/ABCDEFGHJKMN")).toBe("/verify/ABCDEFGHJKMN");
    expect(routeForUrl("https://x.test/en/chadava/offer?temple=kashi")).toBe("/chadava/offer");
    expect(routeForUrl("https://x.test/en/premium")).toBe("/premium");
    expect(routeForUrl("https://x.test/en/temples")).toBe("/temples");
  });
  it("leaves the existing routes and unknown paths alone", () => {
    expect(routeForUrl("https://x.test/pujas/satyanarayan")).toBe("/pujas/satyanarayan");
    expect(routeForUrl("https://x.test/notifications")).toBe("/notifications");
    expect(routeForUrl("https://x.test/admin")).toBeNull();
    expect(routeForUrl("https://x.test/temples/Bad Slug!")).toBe("/temples");
  });
});
