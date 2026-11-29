import { describe, expect, it, vi } from "vitest";
import { createAdminTemplesApi } from "./admin-temples";
import { createTemplesApi } from "./temples";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function setup(respond: (r: Request) => Response | Promise<Response> = () => json({})) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (request: Request) => {
    calls.push(request);
    return respond(request);
  });
  const options = {
    baseUrl: "https://api.example.test",
    fetch: fetchMock as unknown as typeof fetch,
    getToken: async () => "tok",
    requestId: () => "req-1",
  };
  return { api: createTemplesApi(options), admin: createAdminTemplesApi(options), calls };
}

describe("temples API (customer)", () => {
  it("sends Idempotency-Key on quote, pay and book, and not on reads or verify", async () => {
    const { api, calls } = setup();
    await api.quote({ templeId: "t1", offeringId: "o1", amountPaise: 50_100 }, "k-quote");
    await api.pay("q 1", "k-pay");
    await api.book("s1", { viewingMode: "live" }, "k-book");
    await api.payBooking("b1", "k-bpay");
    await api.verify({
      quoteId: "q1",
      razorpayOrderId: "o",
      razorpayPaymentId: "p",
      razorpaySignature: "s",
    });
    await api.offeringsMine();
    expect(calls.map((c) => c.headers.get("Idempotency-Key"))).toEqual([
      "k-quote",
      "k-pay",
      "k-book",
      "k-bpay",
      null,
      null,
    ]);
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/chadawa/quotes");
    expect(calls[1]!.url).toBe(
      "https://api.example.test/api/v1/chadawa/quotes/q%201/pay",
    );
    expect(calls[2]!.url).toBe(
      "https://api.example.test/api/v1/temple-pujas/slots/s1/book",
    );
    expect(calls[3]!.url).toBe("https://api.example.test/api/v1/temple-bookings/b1/pay");
    expect(calls[4]!.url).toBe("https://api.example.test/api/v1/chadawa/verify");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok");
  });

  it("builds the public and cursor URLs from the contract", async () => {
    const { api, calls } = setup();
    await api.list({ city: "Varanasi", deity: "shiva", q: "kashi", cursor: "c1" });
    await api.get("kashi vishwanath");
    await api.offerings("kashi");
    await api.pujas("kashi");
    await api.slots("p1", { from: "2026-12-01", to: "2026-12-31" });
    await api.offeringsMine({ cursor: "c2" });
    await api.bookingMine("b1");
    expect(
      calls.map((c) => c.url.replace("https://api.example.test/api/v1", "")),
    ).toEqual([
      "/temples?city=Varanasi&deity=shiva&q=kashi&cursor=c1",
      "/temples/kashi%20vishwanath",
      "/temples/kashi/offerings",
      "/temples/kashi/pujas",
      "/temple-pujas/p1/slots?from=2026-12-01&to=2026-12-31",
      "/me/offerings?cursor=c2",
      "/me/temple-bookings/b1",
    ]);
  });

  it("downloads the receipt PDF with the bearer token", async () => {
    const { api, calls } = setup(() => new Response("%PDF-1.4", { status: 200 }));
    const blob = await api.receipt("o1");
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/me/offerings/o1/receipt");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok");
    expect(await blob.text()).toBe("%PDF-1.4");
  });
});

describe("temples API (admin)", () => {
  it("uploads the trust document as the RAW request body, with kind and registrationNo in the query", async () => {
    const { admin, calls } = setup();
    const file = new Blob(["%PDF-1.4"], { type: "application/pdf" });
    await admin.temples.uploadDocument("t1", {
      file,
      kind: "trust_deed",
      registrationNo: "REG 1/2",
    });
    const req = calls[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe(
      "https://api.example.test/api/v1/admin/temples/t1/documents?kind=trust_deed&registrationNo=REG+1%2F2",
    );
    expect(req.headers.get("Content-Type")).toBe("application/pdf");
    expect(req.headers.get("Authorization")).toBe("Bearer tok");
    expect(await req.text()).toBe("%PDF-1.4");
  });

  it("uses the read-only temples lookup, and the temple booking admin endpoints", async () => {
    const { admin, calls } = setup();
    await admin.lookup();
    await admin.bookings.list({ temple: "t1", status: "held" });
    await admin.bookings.get("b1");
    await admin.bookings.cancel("b1", "no payment");
    await admin.bookings.refund("b1", "dup", "idem-2");
    expect(
      calls.map(
        (c) => `${c.method} ${c.url.replace("https://api.example.test/api/v1", "")}`,
      ),
    ).toEqual([
      "GET /admin/temples-lookup",
      "GET /admin/temple-bookings?temple=t1&status=held",
      "GET /admin/temple-bookings/b1",
      "POST /admin/temple-bookings/b1/cancel",
      "POST /admin/temple-bookings/b1/refund",
    ]);
    expect(calls[4]!.headers.get("Idempotency-Key")).toBe("idem-2");
  });

  it("reads the signed document URL and the linked account", async () => {
    const { admin, calls } = setup();
    await admin.temples.documentUrl("t1");
    await admin.temples.getLinkedAccount("t1");
    await admin.chadawa.get("c1");
    expect(
      calls.map((c) => c.url.replace("https://api.example.test/api/v1", "")),
    ).toEqual([
      "/admin/temples/t1/document-url",
      "/admin/temples/t1/linked-account",
      "/admin/chadawa/c1",
    ]);
  });

  it("sends the bank number once, in the PUT body only", async () => {
    const { admin, calls } = setup();
    await admin.temples.saveBank("t1", {
      holderName: "Trust",
      ifsc: "SBIN0001234",
      accountNumber: "123456789012",
    });
    expect(calls[0]!.method).toBe("PUT");
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/admin/temples/t1/bank");
    expect(calls[0]!.url).not.toContain("123456789012");
    expect(await calls[0]!.json()).toEqual({
      holderName: "Trust",
      ifsc: "SBIN0001234",
      accountNumber: "123456789012",
    });
  });

  it("calls the onboarding, chadawa and settlement endpoints from the contract", async () => {
    const { admin, calls } = setup((r) =>
      r.url.endsWith(".csv") || r.url.includes("export.csv")
        ? new Response("a,b\n")
        : json({}),
    );
    await admin.temples.verifyBank("t1");
    await admin.temples.saveVideo("t1", { notes: "spoke to the trustees" });
    await admin.temples.createLinkedAccount("t1", {
      email: "trust@example.org",
      phone: "9876543210",
      contactName: "Ravi Sharma",
      businessType: "trust",
      category: "ngo",
      subcategory: "religious",
      address: {
        street1: "1 Temple Road",
        city: "Varanasi",
        state: "Uttar Pradesh",
        postalCode: "221001",
      },
    });
    await admin.temples.refreshLinkedAccount("t1");
    await admin.temples.activate("t1");
    await admin.temples.suspend("t1", "why");
    await admin.chadawa.refund("c1", "dup", "idem-1");
    await admin.chadawa.resendReceipt("c1");
    await admin.chadawaConfig.get();
    await admin.slots.create("p1", {
      startsAt: "2026-12-01T01:00:00.000Z",
      endsAt: "2026-12-01T02:00:00.000Z",
      capacity: 10,
      streamUrl: "https://www.youtube.com/embed/abcDEF12345",
      recordingUrl: null,
      status: "open",
    });
    await admin.settlements.report({
      temple: "t1",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    await admin.settlements.exportCsv({
      temple: "t1",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(
      calls.map(
        (c) => `${c.method} ${c.url.replace("https://api.example.test/api/v1", "")}`,
      ),
    ).toEqual([
      "POST /admin/temples/t1/bank/verify",
      "PUT /admin/temples/t1/video-verification",
      "POST /admin/temples/t1/linked-account",
      "POST /admin/temples/t1/linked-account/refresh",
      "POST /admin/temples/t1/activate",
      "POST /admin/temples/t1/suspend",
      "POST /admin/chadawa/c1/refund",
      "POST /admin/chadawa/c1/receipt/resend",
      "GET /admin/chadawa/config",
      "POST /admin/temple-pujas/p1/slots",
      "GET /admin/settlements?temple=t1&from=2026-11-01&to=2026-11-30",
      "GET /admin/settlements/export.csv?temple=t1&from=2026-11-01&to=2026-11-30",
    ]);
    expect(await calls[0]!.json()).toEqual({ holderMatchesLegalName: true });
    expect(await calls[1]!.json()).toEqual({ notes: "spoke to the trustees" });
    expect(await calls[2]!.json()).toMatchObject({
      businessType: "trust",
      address: { postalCode: "221001" },
    });
    expect(await calls[4]!.json()).toEqual({ confirm: true });
    expect(await calls[5]!.json()).toEqual({ reason: "why" });
    expect(calls[6]!.headers.get("Idempotency-Key")).toBe("idem-1");
    expect(calls[7]!.headers.get("Idempotency-Key")).toBeNull();
  });
});
