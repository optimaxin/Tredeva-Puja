/**
 * Admin bookings, refunds and pricing API (Phase 5, `bookings.manage`, `bookings.refund`,
 * `pricing.manage`). Mirrors docs/PHASE5_CONTRACT.md "Admin endpoints" and the real backend
 * (`dto/schemas.ts`, `pricing/config.ts`, "Implementation notes (5a)"). Refunds (slice 5c) are
 * built (5c, `refunds/`); the refund routes answer 404 or 501 only against an older server.
 * The pricing config `data` is edited generically (lib/admin/config-form.ts); the typed
 * `PricingConfigData` / `RefundPolicyData` below document what the backend's strict schema accepts.
 */
import type {
  BookingDetail,
  BookingEvent,
  BookingStatus,
  BookingSummary,
  RefundPreview,
} from "./bookings";
import { createSender, enc, query, type ApiOptions } from "./send";

/** List row: the customer summary plus ids and the cancellation fields (no names). */
export interface AdminBookingSummary extends BookingSummary {
  customerId: string;
  panditId: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
}

export interface AdminPayment {
  id: string;
  provider: string;
  status: string;
  amountPaise: number;
  providerOrderId: string;
  providerPaymentId: string | null;
  capturedAt: string | null;
}

export interface AdminEvent extends BookingEvent {
  actorRole: string;
  actorUserId: string | null;
  meta: Record<string, unknown>;
}

/** Street address lines come back as this in admin views (city, state and pincode are real). */
export const HIDDEN_ADDRESS_LINE = "[hidden]";

export interface AdminBookingDetail extends BookingDetail {
  customerId: string;
  panditId: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  payments: AdminPayment[];
  adminEvents: AdminEvent[];
}

/** POST /admin/bookings/:id/cancel. */
export interface AdminCancelResult {
  booking: AdminBookingDetail;
  refundPreview: RefundPreview;
}

export interface AdminBookingQuery {
  status?: BookingStatus;
  q?: string;
  /** YYYY-MM-DD */
  from?: string;
  to?: string;
  cursor?: string | null;
}

export interface AdminBookingPage {
  items: AdminBookingSummary[];
  nextCursor: string | null;
}

export const REFUND_STATUSES = [
  "requested",
  "pending_approval",
  "approved",
  "processing",
  "processed",
  "failed",
  "rejected",
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const isRefundStatus = (value: unknown): value is RefundStatus =>
  typeof value === "string" && (REFUND_STATUSES as readonly string[]).includes(value);

export interface AdminRefund {
  id: string;
  bookingId: string;
  bookingCode: string;
  amountPaise: number;
  reason: string | null;
  status: RefundStatus;
  policySnapshot?: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminRefundQuery {
  status?: RefundStatus;
  cursor?: string | null;
}

export interface AdminRefundPage {
  items: AdminRefund[];
  nextCursor: string | null;
}

/** POST /admin/bookings/:id/refund. `reason` is required; the backend caps the amount at what is still refundable. */
export interface ManualRefundInput {
  amountPaise: number;
  reason: string;
}

/** One saved version of `pricing_config` / `refund_policy` (every save is a new version). */
export interface ConfigVersionMeta {
  version: number;
  isActive: boolean;
  isPlaceholder: boolean;
  note: string | null;
  createdAt: string;
}

/** The active version, with its `data` document. */
export interface VersionedConfig extends ConfigVersionMeta {
  data: Record<string, unknown>;
}

/** GET and PUT answer `{ active, history[] }`. */
export interface ConfigResponse {
  active: VersionedConfig;
  history: ConfigVersionMeta[];
}

export interface PricingConfigData {
  gstBps: number;
  sacCode: string;
  minLeadMinutes: number;
  quoteTtlMinutes: number;
  slotStepMinutes: number;
  /** HH:MM, IST. */
  dayStart: string;
  dayEnd: string;
  travelBufferMinutes: number;
  /** `standard` must be present with premiumBps 0; each tier at most once. */
  tiers: { tier: "standard" | "senior"; premiumBps: number }[];
  /** maxLeadMinutes strictly increasing. */
  urgencyRules: { maxLeadMinutes: number; premiumBps: number }[];
  /** Hours (0-23, IST), not bps; endHour <= startHour wraps past midnight; no overlaps. */
  timeOfDayWindows: {
    code: string;
    startHour: number;
    endHour: number;
    premiumBps: number;
  }[];
}

export interface RefundPolicyData {
  freeCancelHoursBefore: number;
  beforeAssignmentBps: number;
  afterAssignmentBps: number;
  afterDispatchBps: number;
  afterStartBps: number;
  adminApprovalAbovePaise: number;
}

export interface SaveConfigInput {
  data: Record<string, unknown>;
  note?: string;
  /** Clears `is_placeholder` for the new version only when ticked. */
  confirmedByBusiness: boolean;
}

/** `default` is the "unknown city" row: value `*`, at most one active. */
export type CityBandMatch = "pincode_prefix" | "city" | "default";
export const DEFAULT_MATCH_VALUE = "*";

export interface CityBand {
  id: string;
  matchType: CityBandMatch;
  matchValue: string;
  band: "A" | "B" | "C";
  multiplierBps: number;
  active: boolean;
}
/** POST body: no `active` (new rows are active). */
export type CityBandCreate = Pick<
  CityBand,
  "matchType" | "matchValue" | "band" | "multiplierBps"
>;
/** PATCH body: the match cannot change. */
export type CityBandPatch = Partial<Pick<CityBand, "band" | "multiplierBps" | "active">>;

export interface FestivalSurge {
  id: string;
  name: string;
  /** YYYY-MM-DD */
  startsOn: string;
  endsOn: string;
  multiplierBps: number;
  /** At most one of the two is set (puja or category, never both); neither means every puja. */
  pujaTypeId: string | null;
  categoryId: string | null;
  active: boolean;
}
/** POST body: no `active` (new surges are active). */
export type FestivalSurgeCreate = Omit<FestivalSurge, "id" | "active">;
export type FestivalSurgePatch = Partial<Omit<FestivalSurge, "id">>;

/** An auspicious window of one puja: slots starting inside it are highlighted and priced `premiumBps` higher. */
export interface ShubhMuhurat {
  id: string;
  pujaTypeId: string;
  nameEn: string;
  nameHi: string | null;
  /** ISO instants; the window is [startsAt, endsAt). */
  startsAt: string;
  endsAt: string;
  /** 600 = +6 % */
  premiumBps: number;
  active: boolean;
}
export type ShubhMuhuratCreate = Omit<ShubhMuhurat, "id" | "active">;
/** PATCH body: the puja cannot change. */
export type ShubhMuhuratPatch = Partial<Omit<ShubhMuhurat, "id" | "pujaTypeId">>;

export function createAdminBookingsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const pricing = "/admin/pricing";
  const crud = <T extends { id: string }, C, P>(path: string) => ({
    list: async () => (await send<{ items: T[] }>("GET", path)).items,
    create: (input: C) => send<T>("POST", path, { json: input }),
    update: (id: string, input: P) =>
      send<T>("PATCH", `${path}/${enc(id)}`, { json: input }),
    remove: (id: string) => send<void>("DELETE", `${path}/${enc(id)}`),
  });
  return {
    bookings: {
      list: (params: AdminBookingQuery = {}) =>
        send<AdminBookingPage>(
          "GET",
          `/admin/bookings${query({
            status: params.status,
            q: params.q?.trim(),
            from: params.from,
            to: params.to,
            cursor: params.cursor,
          })}`,
        ),
      get: (id: string) => send<AdminBookingDetail>("GET", `/admin/bookings/${enc(id)}`),
      assign: (id: string, panditId: string) =>
        send<AdminBookingDetail>("POST", `/admin/bookings/${enc(id)}/assign`, {
          json: { panditId },
        }),
      cancel: (id: string, reason: string) =>
        send<AdminCancelResult>("POST", `/admin/bookings/${enc(id)}/cancel`, {
          json: { reason },
        }),
      /** Refund by hand (`bookings.refund`). 201 with the refund row; the key makes a double click safe. */
      refund: (id: string, input: ManualRefundInput, idempotencyKey?: string) =>
        send<AdminRefund>(
          "POST",
          `/admin/bookings/${enc(id)}/refund`,
          { json: input },
          idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
        ),
    },
    refunds: {
      list: (params: AdminRefundQuery = {}) =>
        send<AdminRefundPage>(
          "GET",
          `/admin/refunds${query({ status: params.status, cursor: params.cursor })}`,
        ),
      approve: (id: string) =>
        send<AdminRefund>("POST", `/admin/refunds/${enc(id)}/approve`, { json: {} }),
      reject: (id: string, reason: string) =>
        send<AdminRefund>("POST", `/admin/refunds/${enc(id)}/reject`, {
          json: { reason },
        }),
    },
    pricing: {
      getConfig: () => send<ConfigResponse>("GET", `${pricing}/config`),
      saveConfig: (input: SaveConfigInput) =>
        send<ConfigResponse>("PUT", `${pricing}/config`, { json: input }),
      getRefundPolicy: () => send<ConfigResponse>("GET", `${pricing}/refund-policy`),
      saveRefundPolicy: (input: SaveConfigInput) =>
        send<ConfigResponse>("PUT", `${pricing}/refund-policy`, { json: input }),
      cityBands: crud<CityBand, CityBandCreate, CityBandPatch>(`${pricing}/city-bands`),
      festivalSurges: crud<FestivalSurge, FestivalSurgeCreate, FestivalSurgePatch>(
        `${pricing}/festival-surges`,
      ),
      shubhMuhurats: crud<ShubhMuhurat, ShubhMuhuratCreate, ShubhMuhuratPatch>(
        `${pricing}/shubh-muhurats`,
      ),
    },
  };
}

export type AdminBookingsApi = ReturnType<typeof createAdminBookingsApi>;

export const adminBookingsApi: AdminBookingsApi = createAdminBookingsApi();
