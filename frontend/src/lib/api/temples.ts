/**
 * Public temples, chadawa and temple-puja booking API (Phase 7, docs/PHASE7_CONTRACT.md "Endpoints").
 * Response shapes (they mirror the real 7a and 7b DTOs) are in lib/temples/types.ts.
 *
 * Money-creating POSTs (`quotes`, `pay`, `book`) take an `Idempotency-Key`; callers pass it
 * (lib/bookings/idempotency.ts) so a retry of one attempt reuses the same key.
 */
import { createBlobGetter, createSender, enc, query, type ApiOptions } from "./send";
import type {
  BookSlotInput,
  ChadawaPage,
  ChadawaQuote,
  ChadawaQuoteInput,
  ChadawaVerifyInput,
  FakeCaptureAnswer,
  ChadawaView,
  OfferingList,
  SplitOrder,
  TempleBookingPage,
  TempleBookingVerifyInput,
  TempleBookingView,
  TempleDetail,
  TemplePage,
  TemplePujaList,
  TempleSlotList,
} from "@/lib/temples/types";

const key = (idempotencyKey: string) => ({ "Idempotency-Key": idempotencyKey });

export function createTemplesApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const getBlob = createBlobGetter(options);
  return {
    // Public, cacheable.
    list: (
      params: { city?: string; deity?: string; q?: string; cursor?: string | null } = {},
    ) => send<TemplePage>("GET", `/temples${query(params)}`),
    get: (slug: string) => send<TempleDetail>("GET", `/temples/${enc(slug)}`),
    offerings: (slug: string) =>
      send<OfferingList>("GET", `/temples/${enc(slug)}/offerings`),
    /** 7b. A 404/501 from an older server means "no temple pujas": callers hide the section. */
    pujas: (slug: string) => send<TemplePujaList>("GET", `/temples/${enc(slug)}/pujas`),
    slots: (pujaId: string, params: { from?: string; to?: string } = {}) =>
      send<TempleSlotList>("GET", `/temple-pujas/${enc(pujaId)}/slots${query(params)}`),

    // Chadawa (customer).
    quote: (input: ChadawaQuoteInput, idempotencyKey: string) =>
      send<ChadawaQuote>("POST", "/chadawa/quotes", { json: input }, key(idempotencyKey)),
    pay: (quoteId: string, idempotencyKey: string) =>
      send<SplitOrder>(
        "POST",
        `/chadawa/quotes/${enc(quoteId)}/pay`,
        { json: {} },
        key(idempotencyKey),
      ),
    verify: (input: ChadawaVerifyInput) =>
      send<ChadawaView>("POST", "/chadawa/verify", { json: input }),
    offeringsMine: (params: { cursor?: string | null } = {}) =>
      send<ChadawaPage>("GET", `/me/offerings${query(params)}`),
    offering: (id: string) => send<ChadawaView>("GET", `/me/offerings/${enc(id)}`),
    /** The receipt PDF (owner only); needs the bearer token, so it is fetched, not linked. */
    receipt: (id: string) => getBlob(`/me/offerings/${enc(id)}/receipt`),

    // Temple puja bookings (customer, 7b).
    book: (slotId: string, input: BookSlotInput, idempotencyKey: string) =>
      send<TempleBookingView>(
        "POST",
        `/temple-pujas/slots/${enc(slotId)}/book`,
        { json: input },
        key(idempotencyKey),
      ),
    payBooking: (bookingId: string, idempotencyKey: string) =>
      send<SplitOrder>(
        "POST",
        `/temple-bookings/${enc(bookingId)}/pay`,
        { json: {} },
        key(idempotencyKey),
      ),
    verifyBooking: (input: TempleBookingVerifyInput) =>
      send<TempleBookingView>("POST", "/temple-bookings/verify", { json: input }),
    bookingsMine: (params: { cursor?: string | null } = {}) =>
      send<TempleBookingPage>("GET", `/me/temple-bookings${query(params)}`),
    bookingMine: (id: string) =>
      send<TempleBookingView>("GET", `/me/temple-bookings/${enc(id)}`),
    /** Dev FakePaymentProvider only; works for chadawa and temple orders. Callers re-read the offering or booking after it. */
    fakeCapture: (orderId: string) =>
      send<FakeCaptureAnswer>("POST", "/payments/fake/capture", { json: { orderId } }),
  };
}

export type TemplesApi = ReturnType<typeof createTemplesApi>;
export const templesApi: TemplesApi = createTemplesApi();
