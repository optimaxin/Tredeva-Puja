import { enc, query, type Sender } from "@tredeva/shared";
import type { Me } from "@tredeva/shared";
import type {
  AddressFull, AddressPayload, ChadawaPage, ChadawaView, ChargeList, CheckoutPayment, CreatedSubscription,
  CreateReviewInput, FamilyMember, FamilyMemberInput, GeocodeAnswer, GeocodeInput, LiveInfo, MyLoyalty, MyReferral,
  MySubscription, PincodeInfo, Plan, ReviewTag, ReviewView, SubscriptionView, TempleBookingPage, TempleBookingView,
  UpdateMeInput, WhatsappConsent,
} from "./types-account";

/**
 * Account-side endpoints (addresses CRUD, family, reviews, loyalty, referral, subscription, offerings, temple bookings,
 * live video info, WhatsApp consent, profile). Shapes follow backend/src/modules/** and the web clients in
 * frontend/src/lib/api/**. Composed into the app's `api` object (see lib/api.ts) as `api.account`.
 */
export function createAccountApi(send: Sender) {
  const subscriptionKey = (k: string) => ({ idempotencyKey: k });
  return {
    me: {
      update: (input: UpdateMeInput) => send<Me>("PATCH", "/me", input),
    },
    addresses: {
      list: () => send<{ items: AddressFull[] }>("GET", "/me/addresses").then((r) => r.items),
      create: (input: AddressPayload) => send<AddressFull>("POST", "/me/addresses", input),
      update: (id: string, input: Partial<AddressPayload>) => send<AddressFull>("PATCH", `/me/addresses/${enc(id)}`, input),
      remove: (id: string) => send<void>("DELETE", `/me/addresses/${enc(id)}`),
      lookupPincode: (pincode: string) => send<PincodeInfo>("GET", `/geo/pincodes/${enc(pincode)}`),
      geocode: (input: GeocodeInput) => send<GeocodeAnswer>("POST", "/geo/geocode", input),
    },
    family: {
      list: () => send<{ items: FamilyMember[] }>("GET", "/me/family-members").then((r) => r.items),
      create: (input: FamilyMemberInput) => send<FamilyMember>("POST", "/me/family-members", input),
      update: (id: string, input: Partial<FamilyMemberInput>) => send<FamilyMember>("PATCH", `/me/family-members/${enc(id)}`, input),
      remove: (id: string) => send<void>("DELETE", `/me/family-members/${enc(id)}`),
    },
    reviews: {
      tags: () => send<{ items: ReviewTag[] }>("GET", "/reviews/tags").then((r) => r.items),
      /** 409 REVIEW_NOT_ALLOWED | REVIEW_WINDOW_CLOSED | REVIEW_EXISTS. */
      create: (bookingId: string, input: CreateReviewInput) => send<ReviewView>("POST", `/bookings/${enc(bookingId)}/review`, input),
      /** 404 REVIEW_NOT_FOUND (none yet). */
      get: (bookingId: string) => send<ReviewView>("GET", `/bookings/${enc(bookingId)}/review`),
    },
    rewards: {
      loyalty: (p: { cursor?: string | null } = {}) => send<MyLoyalty>("GET", `/me/loyalty${query({ cursor: p.cursor })}`),
      referral: () => send<MyReferral>("GET", "/me/referral"),
      /** Needs a verified phone. 404 REFERRAL_CODE_INVALID, 400 REFERRAL_SELF, 409 REFERRAL_*. */
      applyReferral: (code: string) => send<{ status: "pending"; rewardPoints: number }>("POST", "/me/referral/apply", { code: code.trim() }),
    },
    subscriptions: {
      plans: async (): Promise<Plan[]> => {
        const r = await send<Plan[] | { items: Plan[] }>("GET", "/subscriptions/plans");
        return Array.isArray(r) ? r : r.items;
      },
      me: () => send<MySubscription>("GET", "/subscriptions/me"),
      subscribe: (planCode: string, idempotencyKey: string) => send<CreatedSubscription>("POST", "/subscriptions", { planCode }, subscriptionKey(idempotencyKey)),
      verify: (id: string, payment: CheckoutPayment) => send<SubscriptionView>("POST", `/subscriptions/${enc(id)}/verify`, payment),
      cancel: (id: string, atCycleEnd = true) => send<MySubscription["subscription"]>("POST", `/subscriptions/${enc(id)}/cancel`, { atCycleEnd }),
      charges: () => send<ChargeList>("GET", "/subscriptions/me/charges"),
    },
    offerings: {
      list: (p: { cursor?: string | null } = {}) => send<ChadawaPage>("GET", `/me/offerings${query({ cursor: p.cursor })}`),
      get: (id: string) => send<ChadawaView>("GET", `/me/offerings/${enc(id)}`),
    },
    templeBookings: {
      list: (p: { cursor?: string | null } = {}) => send<TempleBookingPage>("GET", `/me/temple-bookings${query({ cursor: p.cursor })}`),
      get: (id: string) => send<TempleBookingView>("GET", `/me/temple-bookings/${enc(id)}`),
    },
    live: {
      info: (bookingId: string) => send<LiveInfo>("GET", `/bookings/${enc(bookingId)}/live`),
      setRecordingConsent: (bookingId: string, consent: boolean) => send<LiveInfo>("PUT", `/bookings/${enc(bookingId)}/live/recording-consent`, { consent }),
      recording: (bookingId: string) => send<{ url: string; expiresAt: string }>("GET", `/bookings/${enc(bookingId)}/live/recording`),
    },
    whatsapp: {
      get: () => send<WhatsappConsent>("GET", "/me/whatsapp"),
      set: (optIn: boolean) => send<WhatsappConsent>("PUT", "/me/whatsapp", { optIn }),
    },
  };
}
export type AccountApi = ReturnType<typeof createAccountApi>;
