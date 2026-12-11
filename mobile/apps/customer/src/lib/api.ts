import { enc, query, type CallOptions, type Sender } from "@tredeva/shared";
import { createDiscoverApi } from "./api-discover";
import { createAccountApi } from "./api-account";
import type {
  Address, AddressInput, BookingDetail, BookingPage, BookingStatus, CancelPreview, ChatMessage, ChatPage,
  CreateBookingInput, GeocodeResult, NotificationPage, PayOrder, PujaDetail, PujaHit, PujaListPage, Quote,
  QuoteInput, SlotsResponse, TaxonomySummary, VerifyPaymentInput, BookingMode,
} from "./types";

const key = (idempotencyKey: string): CallOptions => ({ idempotencyKey });

/** Every customer endpoint the app calls, over the shared sender (Bearer, envelope, 401 retry). */
export function createCustomerApi(send: Sender) {
  return {
    /** Discovery, temples/chadava, library, premium, kit verification (src/lib/api-discover.ts). */
    discover: createDiscoverApi(send),
    /** Account: addresses CRUD, family, reviews, rewards, subscription, offerings, temple bookings, live info (src/lib/api-account.ts). */
    account: createAccountApi(send),
    catalog: {
      categories: () => send<{ items: TaxonomySummary[] }>("GET", "/catalog/categories").then((r) => r.items),
      pujas: (p: { category?: string; mode?: BookingMode; cursor?: string | null; limit?: number } = {}) =>
        send<PujaListPage>("GET", `/pujas${query({ category: p.category, mode: p.mode, cursor: p.cursor, limit: p.limit ?? 30 })}`),
      search: (q: string) => send<{ items: PujaHit[] }>("GET", `/pujas/search${query({ q })}`).then((r) => r.items),
      puja: (slug: string) => send<PujaDetail | { redirectTo: string }>("GET", `/pujas/${enc(slug)}`),
    },
    bookings: {
      slots: (p: { pujaTypeId: string; mode: BookingMode; date: string; addressId?: string }) =>
        send<SlotsResponse>("GET", `/bookings/slots${query(p)}`),
      quote: (input: QuoteInput) => send<Quote>("POST", "/bookings/quote", input),
      create: (input: CreateBookingInput, idempotencyKey: string) =>
        send<BookingDetail>("POST", "/bookings", input, key(idempotencyKey)),
      pay: (bookingId: string, idempotencyKey: string) =>
        send<PayOrder>("POST", `/bookings/${enc(bookingId)}/pay`, {}, key(idempotencyKey)),
      verify: (input: VerifyPaymentInput) => send<BookingDetail>("POST", "/payments/verify", input),
      list: (p: { status?: BookingStatus; cursor?: string | null; limit?: number } = {}) =>
        send<BookingPage>("GET", `/bookings${query({ status: p.status, cursor: p.cursor, limit: p.limit })}`),
      get: (id: string) => send<BookingDetail>("GET", `/bookings/${enc(id)}`),
      cancelPreview: (id: string) => send<CancelPreview>("GET", `/bookings/${enc(id)}/cancel-preview`),
      cancel: (id: string, reason: string) =>
        send<{ booking: BookingDetail }>("POST", `/bookings/${enc(id)}/cancel`, { reason }),
    },
    addresses: {
      list: () => send<{ items: Address[] }>("GET", "/me/addresses").then((r) => r.items),
      create: (input: AddressInput) => send<Address>("POST", "/me/addresses", input),
      geocode: (a: Pick<AddressInput, "line1" | "line2" | "landmark" | "city" | "state" | "pincode">) =>
        send<GeocodeResult>("POST", "/geo/geocode", a),
    },
    chat: {
      messages: (bookingId: string, p: { cursor?: string | null; limit?: number } = {}) =>
        send<ChatPage>("GET", `/bookings/${enc(bookingId)}/chat/messages${query(p)}`),
      send: (bookingId: string, body: string, clientId: string) =>
        send<ChatMessage>("POST", `/bookings/${enc(bookingId)}/chat/messages`, { body, clientId }),
    },
    notifications: {
      list: (p: { cursor?: string | null; limit?: number } = {}) =>
        send<NotificationPage>("GET", `/me/notifications${query(p)}`),
      markRead: (id: string) => send<void>("POST", `/me/notifications/${enc(id)}/read`, {}),
      markAllRead: () => send<void>("POST", "/me/notifications/read-all", {}),
      /**
       * Contract gap (docs/PHASE11_CONTRACT.md #1): the backend accepts platform "web" only today, so a native
       * registration is rejected (400) until the backend slice adds android/ios. The caller ignores that failure.
       */
      registerPushToken: (token: string, platform: "android" | "ios") =>
        send<void>("POST", "/me/push-tokens", { token, platform }),
      removePushToken: (token: string) => send<void>("DELETE", "/me/push-tokens", { token }),
    },
    me: {
      /** Contract gap #3: DELETE /me is being built by a sibling backend slice. */
      deleteAccount: () => send<void>("DELETE", "/me", { confirm: "DELETE" }),
    },
  };
}
export type CustomerApi = ReturnType<typeof createCustomerApi>;
