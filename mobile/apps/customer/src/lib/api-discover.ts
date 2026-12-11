import { enc, isApiError, query, type CallOptions, type Sender } from "@tredeva/shared";
import type {
  Bookmark, BookSlotInput, ChadawaPage, ChadawaQuote, ChadawaQuoteInput, ChadawaVerifyInput, ChadawaView, CheckoutPayment,
  CreatedSubscription, FakeCaptureAnswer, Festival, FestivalSummary, FamilyMember, MySubscription, Offering, Plan,
  PujaFilter, RelatedAnswer, SplitOrder, SubscriptionView, TempleBookingVerifyInput, TempleBookingView, TempleDetail,
  TemplePage, TemplePuja, TempleSlot, VerifyResult, VerifiedKit, VideoDetail, VideoPage,
} from "./types-discover";
import type { PujaListPage, TaxonomySummary } from "./types";
import type { RefundPolicy } from "./booking-extras";

const key = (idempotencyKey: string): CallOptions => ({ idempotencyKey });

/**
 * Discovery, temples/chadava, library, premium and verification endpoints (web parity). Composed into the customer
 * api object as `api.discover` (see api.ts); kept in its own file so the booking api and the account api stay separate.
 */
export function createDiscoverApi(send: Sender) {
  const video = (slug: string) => `/library/videos/${enc(slug)}`;
  return {
    catalog: {
      deities: () => send<{ items: TaxonomySummary[] }>("GET", "/catalog/deities").then((r) => r.items),
      festivals: () => send<{ items: FestivalSummary[] }>("GET", "/catalog/festivals").then((r) => r.items),
      festival: (slug: string) => send<Festival>("GET", `/catalog/festivals/${enc(slug)}`),
      /** One page of pujas for a category / deity / mode filter (the web follows the cursor, 50 at a time). */
      pujas: (f: PujaFilter & { cursor?: string | null; limit?: number } = {}) =>
        send<PujaListPage>("GET", `/pujas${query({ category: f.category, deity: f.deity, mode: f.mode, cursor: f.cursor, limit: f.limit ?? 30 })}`),
      /** Autocomplete: the web asks for 8 hits. */
      search: (q: string) =>
        send<{ items: import("./types").PujaHit[] }>("GET", `/pujas/search${query({ q, limit: 8 })}`).then((r) => r.items),
    },
    booking: {
      /** Public. Percentages are basis points; `isPlaceholder` until the business confirms them. */
      refundPolicy: () => send<RefundPolicy>("GET", "/bookings/refund-policy"),
    },
    family: {
      list: () => send<{ items: FamilyMember[] }>("GET", "/me/family-members").then((r) => r.items),
    },
    temples: {
      list: (p: { cursor?: string | null } = {}) => send<TemplePage>("GET", `/temples${query(p)}`),
      get: (slug: string) => send<TempleDetail>("GET", `/temples/${enc(slug)}`),
      offerings: (slug: string) => send<{ items: Offering[] }>("GET", `/temples/${enc(slug)}/offerings`).then((r) => r.items),
      /** A 404/501 from an older server means "no temple pujas": callers hide the section. */
      pujas: (slug: string) => send<{ items: TemplePuja[] }>("GET", `/temples/${enc(slug)}/pujas`).then((r) => r.items),
      slots: (pujaId: string, p: { from?: string; to?: string } = {}) =>
        send<{ items: TempleSlot[] }>("GET", `/temple-pujas/${enc(pujaId)}/slots${query(p)}`).then((r) => r.items ?? []),

      quote: (input: ChadawaQuoteInput, idempotencyKey: string) => send<ChadawaQuote>("POST", "/chadawa/quotes", input, key(idempotencyKey)),
      pay: (quoteId: string, idempotencyKey: string) => send<SplitOrder>("POST", `/chadawa/quotes/${enc(quoteId)}/pay`, {}, key(idempotencyKey)),
      verify: (input: ChadawaVerifyInput) => send<ChadawaView>("POST", "/chadawa/verify", input),
      offeringsMine: (p: { cursor?: string | null } = {}) => send<ChadawaPage>("GET", `/me/offerings${query(p)}`),

      book: (slotId: string, input: BookSlotInput, idempotencyKey: string) =>
        send<TempleBookingView>("POST", `/temple-pujas/slots/${enc(slotId)}/book`, input, key(idempotencyKey)),
      payBooking: (bookingId: string, idempotencyKey: string) =>
        send<SplitOrder>("POST", `/temple-bookings/${enc(bookingId)}/pay`, {}, key(idempotencyKey)),
      verifyBooking: (input: TempleBookingVerifyInput) => send<TempleBookingView>("POST", "/temple-bookings/verify", input),
      bookingMine: (id: string) => send<TempleBookingView>("GET", `/me/temple-bookings/${enc(id)}`),
      /** Dev FakePaymentProvider only. */
      fakeCapture: (orderId: string) => send<FakeCaptureAnswer>("POST", "/payments/fake/capture", { orderId }),
    },
    library: {
      list: (p: { q?: string; deity?: string; puja?: string; festival?: string; difficulty?: string; access?: string; cursor?: string | null; limit?: number } = {}) =>
        send<VideoPage>("GET", `/library/videos${query(p)}`),
      get: (slug: string) => send<VideoDetail>("GET", video(slug)),
      related: (slug: string) => send<RelatedAnswer>("GET", `${video(slug)}/related`),
      bookmarks: (slug: string) => send<{ items: Bookmark[] }>("GET", `${video(slug)}/bookmarks`).then((r) => r.items),
      continueWatching: () => send<{ items: import("./types-discover").VideoCard[] }>("GET", "/library/me/continue").then((r) => r.items),
    },
    subscriptions: {
      plans: async (): Promise<Plan[]> => {
        const r = await send<Plan[] | { items: Plan[] }>("GET", "/subscriptions/plans");
        return Array.isArray(r) ? r : r.items;
      },
      me: () => send<MySubscription>("GET", "/subscriptions/me"),
      /** Needs a verified phone (PHONE_NOT_VERIFIED) and a required Idempotency-Key. */
      subscribe: (planCode: string, idempotencyKey: string) => send<CreatedSubscription>("POST", "/subscriptions", { planCode }, key(idempotencyKey)),
      verify: (id: string, payment: CheckoutPayment) => send<SubscriptionView>("POST", `/subscriptions/${enc(id)}/verify`, payment),
    },
    kits: {
      /** Public. Anything that is not a genuine live unit is a 404 (KIT_INVALID): a normal "not valid" answer. */
      verify: async (code: string): Promise<VerifyResult> => {
        try {
          return { valid: true, data: await send<VerifiedKit>("GET", `/verify/${enc(code)}`) };
        } catch (e) {
          if (isApiError(e) && e.status === 404) return { valid: false };
          throw e;
        }
      },
    },
  };
}
export type DiscoverApi = ReturnType<typeof createDiscoverApi>;
