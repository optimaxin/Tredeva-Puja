/**
 * Identity API (Phase 2): hand-written types and functions that mirror
 * docs/PHASE2_CONTRACT.md exactly. src/lib/api/schema.d.ts is generated later from the
 * backend's OpenAPI document; until then this module is the typed surface.
 *
 * A thin fetch wrapper (instead of openapi-fetch) because the generated `paths` type does not
 * know these routes yet. It reuses the shared auth middleware, so every request carries
 * X-Request-Id and `Authorization: Bearer <Firebase ID token>` exactly like the rest of the app.
 */
import type { Permission } from "@/lib/permissions";
import {
  createAuthMiddleware,
  getApiBaseUrl,
  type AuthMiddlewareOptions,
} from "./client";

// ---------------------------------------------------------------------------------------
// Types (contract "Types")
// ---------------------------------------------------------------------------------------

export const ROLES = [
  "customer",
  "pandit",
  "admin",
  "super_admin",
  "temple_admin",
  "staff",
] as const;
export type Role = (typeof ROLES)[number];

/** What the API accepts for users.locale (backend LOCALES). Which of them the site offers is NEXT_PUBLIC_ENABLED_LOCALES. */
export const API_LOCALES = ["en", "hi", "te", "ta", "bn", "mr", "gu"] as const;
export type ApiLocale = (typeof API_LOCALES)[number];

export interface Me {
  id: string;
  firebaseUid: string;
  displayName: string | null;
  /** Decrypted for the owner only. */
  email: string | null;
  /** E.164, decrypted for the owner only. */
  phone: string | null;
  photoUrl: string | null;
  locale: ApiLocale;
  roles: Role[];
  /**
   * Feature permissions (Phase 3 addendum): [] for customers, every permission for admin and
   * super_admin, the ticked ones for staff. A UI hint; the API re-reads them from the database.
   */
  permissions: Permission[];
  /** True once the phone number was verified by OTP. Set only by the API; nothing clears it. */
  phoneVerified: boolean;
  /**
   * True for an account an admin created with a temporary password, until the owner changes it
   * (Phase 3 addendum 2). While set, the API answers /pandit/* with 403 PASSWORD_CHANGE_REQUIRED.
   */
  mustChangePassword: boolean;
  /** When the phone was first verified, or null. */
  phoneVerifiedAt: string | null;
  createdAt: string;
}

export interface Address {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt: string;
}

/** `isDefault` is optional on input and defaults to false. */
export type AddressInput = Omit<Address, "id" | "createdAt" | "isDefault"> & {
  isDefault?: boolean;
};

export const FAMILY_RELATIONS = [
  "self",
  "spouse",
  "father",
  "mother",
  "son",
  "daughter",
  "brother",
  "sister",
  "grandparent",
  "other",
] as const;
export type FamilyRelation = (typeof FAMILY_RELATIONS)[number];

export interface FamilyMember {
  id: string;
  name: string;
  relation: FamilyRelation;
  gotra: string | null;
  /** YYYY-MM-DD */
  dateOfBirth: string | null;
  nakshatra: string | null;
  createdAt: string;
}

export type FamilyMemberInput = Omit<FamilyMember, "id" | "createdAt">;

export interface UpdateMeInput {
  displayName?: string;
  locale?: ApiLocale;
}

// ---------------------------------------------------------------------------------------
// Limits and field rules (contract "Types" and "Endpoints")
// ---------------------------------------------------------------------------------------

export const MAX_ADDRESSES = 20;
export const MAX_FAMILY_MEMBERS = 30;
export const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;

export const ADDRESS_LIMITS = {
  label: 40,
  line1: 200,
  line2: 200,
  landmark: 120,
  city: 80,
  state: 80,
} as const;

/** POST /geo/geocode: what the API needs to find an address on the map. */
export type GeocodeInput = Pick<
  AddressInput,
  "line1" | "line2" | "landmark" | "city" | "state" | "pincode"
>;

export interface GeocodeResult {
  found: boolean;
  latitude: number | null;
  longitude: number | null;
  /** address: a building or house point, street: a street, area: PIN code or locality only. */
  precision: "address" | "street" | "area" | null;
  /** True when the pin is only roughly right and the user should check it. */
  approximate: boolean;
  confidence: number | null;
  matchedTitle: string | null;
}

/** GET /geo/pincodes/:pincode: the state and the places ("City / Village" options) of a PIN code. */
export interface PincodeInfo {
  pincode: string;
  /** One of the 36 names in lib/india-states, or null when it could not be matched. */
  state: string | null;
  district: string | null;
  /** Unique, sorted post-office/locality names, plus the district. */
  places: string[];
  source: "cache" | "indiapost" | "aws";
}

export const FAMILY_LIMITS = { name: 100, gotra: 60, nakshatra: 40 } as const;
export const DISPLAY_NAME_MAX = 80;

// ---------------------------------------------------------------------------------------
// Errors (contract "Error codes" and the error envelope)
// ---------------------------------------------------------------------------------------

/** Codes the contract defines. */
export const API_ERROR_CODES = [
  "UNAUTHENTICATED",
  "TOKEN_REVOKED",
  "FORBIDDEN",
  "USER_NOT_FOUND",
  "ADDRESS_NOT_FOUND",
  "FAMILY_MEMBER_NOT_FOUND",
  "VALIDATION_ERROR",
  "ADDRESS_LIMIT",
  "AUTH_NOT_CONFIGURED",
  "GEOCODING_NOT_CONFIGURED",
  "GEOCODING_UNAVAILABLE",
  "PINCODE_NOT_FOUND",
  "PINCODE_LOOKUP_UNAVAILABLE",
  /** 403: a booking endpoint was called without a verified phone. */
  "PHONE_NOT_VERIFIED",
  /** 400 from POST /me/phone/verify: the ID token carries no OTP-backed phone yet. */
  "PHONE_TOKEN_MISSING",
  "MERGE_TOKEN_INVALID",
  "MERGE_SAME_ACCOUNT",
  "ACCOUNT_MERGE_CONFLICT",
  "ACCOUNT_MERGE_FAILED",
  // Phase 3 (docs/PHASE3_CONTRACT.md)
  "APPLICATION_NOT_FOUND",
  "APPLICATION_INCOMPLETE",
  "APPLICATION_LOCKED",
  "INVALID_TRANSITION",
  "STATE_CHANGED",
  "APPROVAL_PREREQUISITES_UNMET",
  "NOT_APPROVED",
  "NO_SCHEDULE",
  "ALREADY_PANDIT_OR_CLOSED",
  "DOCUMENT_NOT_FOUND",
  "DOCUMENT_LIMIT",
  "UNSUPPORTED_FILE_TYPE",
  "FILE_TOO_LARGE",
  "STORAGE_NOT_CONFIGURED",
  "QUIZ_ATTEMPTS_EXHAUSTED",
  "MODULE_NOT_FOUND",
  "POLICY_NOT_FOUND",
  "DUPLICATE_IDENTITY",
  "STORAGE_UNAVAILABLE",
  // Phase 3 addendum: staff access and content management
  "ALREADY_STAFF",
  "ALREADY_ADMIN",
  "STAFF_NOT_FOUND",
  "SLUG_TAKEN",
  "INVALID_CURSOR",
  // Phase 3 addendum 2: public hiring form and admin-issued accounts
  "HIRING_REQUIRED",
  "CAPTCHA_FAILED",
  "DUPLICATE_APPLICATION",
  "EMAIL_IN_USE",
  "DOCUMENTS_NOT_ACCEPTED",
  "PASSWORD_CHANGE_REQUIRED",
  // Login-only email + password: POST /auth/session refuses an email that has no account here
  "PASSWORD_SIGNUP_DISABLED",
  // Phase 4: puja catalog (docs/PHASE4_CONTRACT.md)
  "PUJA_NOT_FOUND",
  "CATEGORY_NOT_FOUND",
  "DEITY_NOT_FOUND",
  "FESTIVAL_NOT_FOUND",
  "PUBLISH_REQUIREMENTS_UNMET",
  "IN_USE",
  // Phase 5: bookings and payments (docs/PHASE5_CONTRACT.md)
  "SLOT_UNAVAILABLE",
  "QUOTE_EXPIRED",
  "PUJA_NOT_BOOKABLE",
  "ADDRESS_NOT_SERVICEABLE",
  "LEAD_TIME_TOO_SHORT",
  "PAYMENT_SIGNATURE_INVALID",
  "PAYMENT_AMOUNT_MISMATCH",
  "ALREADY_PAID",
  "NOT_CANCELLABLE",
  "REFUND_EXCEEDS_CAPTURED",
  "PANDIT_UNAVAILABLE",
  "CONFIG_PLACEHOLDER",
  "PAYMENTS_NOT_CONFIGURED",
  // Emitted by the 5a backend, not in the contract's list
  "PANDIT_NOT_FOUND",
  "PAYMENT_NOT_FOUND",
  "CITY_BAND_NOT_FOUND",
  "CITY_BAND_EXISTS",
  "FESTIVAL_SURGE_NOT_FOUND",
  "BAD_REFERENCE",
  "CONFIG_MISSING",
  "IDEMPOTENCY_KEY_REQUIRED",
  "IDEMPOTENCY_KEY_INVALID",
  "IDEMPOTENCY_UNAVAILABLE",
  "IDEMPOTENCY_KEY_IN_FLIGHT",
  "IDEMPOTENCY_KEY_REUSED",
  // 404 for a booking (5a); refunds and invoices (5c, `refunds/`, `invoices/`)
  "BOOKING_NOT_FOUND",
  "REFUND_NOT_FOUND",
  "REFUND_NOT_PENDING",
  "NOTHING_TO_REFUND",
  "INVOICE_NOT_AVAILABLE",
  // Phase 6: dispatch, jobs, tracking, chat, calls, trust (docs/PHASE6_CONTRACT.md)
  "OFFER_NOT_FOUND",
  "OFFER_EXPIRED",
  "OFFER_TAKEN",
  "JOB_NOT_FOUND",
  "OTP_INVALID",
  "OTP_LOCKED",
  /** Emitted by the 6a backend, not in the contract's list (per-pandit hourly limit). */
  "OTP_RATE_LIMITED",
  "PANDIT_NOT_APPROVED",
  "TRACKING_NOT_ACTIVE",
  "CHAT_CLOSED",
  "CHAT_RATE_LIMITED",
  "CALL_NOT_ALLOWED",
  "CALLS_NOT_CONFIGURED",
  "FLAG_NOT_FOUND",
  "DISPATCH_NOT_AVAILABLE",
  // Phase 7: temples, chadawa, temple pujas (docs/PHASE7_CONTRACT.md, "Errors")
  "TEMPLE_NOT_BOOKABLE",
  "TEMPLE_NOT_READY",
  "OFFERING_AMOUNT_INVALID",
  "TRANSFER_REVERSAL_FAILED",
  "SLOT_FULL",
  "SLOT_CLOSED",
  "STREAM_URL_REJECTED",
  "LINKED_ACCOUNT_ERROR",
  // Phase 7 slice 7a (real backend codes)
  "TEMPLE_NOT_FOUND",
  "TEMPLE_SLUG_TAKEN",
  "OFFERING_NOT_FOUND",
  "OFFERING_SLUG_TAKEN",
  "CHADAWA_QUOTE_NOT_FOUND",
  "CHADAWA_NOT_FOUND",
  "RECEIPT_NOT_AVAILABLE",
  "CHADAWA_NOT_REFUNDABLE",
  "LINKED_ACCOUNT_EXISTS",
  "LINKED_ACCOUNT_MISSING",
  "ROUTE_NOT_CONFIGURED",
  "ROUTE_UNAVAILABLE",
  "TEMPLE_DOCUMENT_NOT_FOUND",
  "BANK_NOT_ON_FILE",
  "BANK_HOLDER_MISMATCH",
  "OFFERING_IN_USE",
  // Phase 7 slice 7b (temple pujas, bookings, settlements)
  "TEMPLE_PUJA_NOT_FOUND",
  "TEMPLE_SLOT_NOT_FOUND",
  "TEMPLE_BOOKING_NOT_FOUND",
  "HOLD_EXPIRED",
  "TOO_MANY_HOLDS",
  "VIEWING_MODE_NOT_OFFERED",
  "TEMPLE_PUJA_EXISTS",
  "TEMPLE_PUJA_IN_USE",
  "SLOT_HAS_BOOKINGS",
  "SLOT_CAPACITY_BELOW_BOOKED",
  "BOOKING_NOT_REFUNDABLE",
  "BOOKING_NOT_CANCELLABLE",
  "SETTLEMENT_TOO_LARGE",
  // Phase 8: live video, library, subscriptions (PUBLISH_REQUIREMENTS_UNMET is shared with the catalog).
  "LIVE_NOT_OPEN",
  "LIVE_NOT_ONLINE_BOOKING",
  "LIVE_ALREADY_STARTED",
  "LIVE_NOT_CONFIGURED",
  "RECORDING_NOT_AVAILABLE",
  "VIDEO_NOT_FOUND",
  "VIDEO_NOT_READY",
  "PREMIUM_REQUIRED",
  "UPLOAD_TOO_LARGE",
  "UPLOAD_TYPE_UNSUPPORTED",
  "MARKERS_INVALID",
  "BOOKMARK_LIMIT",
  "LIBRARY_NOT_CONFIGURED",
  "PLAN_NOT_AVAILABLE",
  "SUBSCRIPTION_EXISTS",
  "SUBSCRIPTION_NOT_FOUND",
  "SUBSCRIPTIONS_NOT_CONFIGURED",
  // Phase 8a additions
  "LIVE_RECORDING_DISABLED",
  "RECORDING_STORAGE_UNAVAILABLE",
  "LIVE_SESSION_NOT_FOUND",
  // Temple portal (docs/TEMPLE_PORTAL_CONTRACT.md "Error codes")
  "TEMPLE_ACCESS_DENIED",
  "TEMPLE_SUSPENDED",
  "PORTAL_USER_EXISTS",
  "PORTAL_USER_NOT_FOUND",
  "TEMPLE_REQUEST_NOT_FOUND",
  "TEMPLE_REQUEST_LIMIT",
  "TEMPLE_REQUEST_DUPLICATE",
  "TEMPLE_REQUEST_NOT_PENDING",
  "TEMPLE_REQUEST_NOT_APPLICABLE",
  "SLOT_NOT_EDITABLE",
  "SLOT_OVERLAP",
  "EXPORT_TOO_LARGE",
  "RANGE_TOO_LARGE",
  // Phase 9 (reviews, payouts, trust v1, rewards, samagri)
  "REVIEW_NOT_FOUND",
  "REVIEW_NOT_ALLOWED",
  "REVIEW_WINDOW_CLOSED",
  "REVIEW_EXISTS",
  "REVIEW_CALL_NOT_FOUND",
  "REVIEW_CALL_NOT_PENDING",
  "REVIEW_CALL_NOT_IN_PROGRESS",
  "REVIEW_CALL_NOT_YOURS",
  "PAYOUT_NOT_FOUND",
  "PAYOUT_BATCH_NOT_FOUND",
  "DEDUCTION_NOT_FOUND",
  "NOTHING_TO_PAY",
  "BATCH_NOT_DRAFT",
  "PAYOUT_NOT_RETRYABLE",
  "DEDUCTION_NOT_OPEN",
  "PAYOUTS_NOT_CONFIGURED",
  "PENALTY_NOT_FOUND",
  "MYSTERY_SHOP_NOT_FOUND",
  "SELF_APPROVAL",
  "FLAG_NOT_REVIEWED",
  "FLAG_NOT_ABOUT_PANDIT",
  "PENALTY_EXISTS",
  "PENALTY_NOT_PROPOSED",
  "MYSTERY_SHOP_NOT_ASSIGNED",
  "NOT_YOUR_SHOP",
  "SHOPPER_NOT_FOUND",
  "REFERRAL_CODE_INVALID",
  "REFERRAL_SELF",
  "REFERRAL_ALREADY_APPLIED",
  "REFERRAL_WINDOW_CLOSED",
  "REFERRAL_NOT_ELIGIBLE",
  "PANDIT_PROFILE_NOT_FOUND",
  "TIER_NOT_FOUND",
  "TIER_THRESHOLD_TAKEN",
  "INSUFFICIENT_POINTS",
  "KIT_SIGNING_NOT_CONFIGURED",
  "KIT_NOT_FOUND",
  "KIT_SKU_TAKEN",
  "KIT_NOT_ACTIVE",
  "PICKUP_POINT_NOT_FOUND",
  "PICKUP_POINT_INACTIVE",
  "PUJA_TYPE_NOT_FOUND",
  "INSUFFICIENT_STOCK",
  "KIT_UNIT_NOT_FOUND",
  "KIT_UNIT_NOT_VOIDABLE",
  "KIT_INVALID",
  "KIT_ALREADY_TAKEN",
  "KIT_MISMATCH",
  "BOOKING_HAS_KIT",
  "BOOKING_NOT_SCANNABLE",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Client-side codes for failures that never produced a contract envelope. */
export type ClientErrorCode =
  "NETWORK_ERROR" | "RATE_LIMITED" | "SERVER_ERROR" | "UNKNOWN";

export type IdentityErrorCode = ApiErrorCode | ClientErrorCode;

/** Shape of every error body: `{ error: { code, message, requestId, details? } }`. */
export interface ErrorEnvelope {
  error: { code: string; message: string; requestId?: string; details?: unknown };
}

/**
 * Thrown by every function in this module. `message` is the server's message (English, for
 * logs); show users a translation keyed by `code` (messages `identityErrors.*`).
 */
export class IdentityApiError extends Error {
  readonly status: number;
  readonly code: IdentityErrorCode;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(init: {
    status: number;
    code: IdentityErrorCode;
    message: string;
    requestId?: string;
    details?: unknown;
  }) {
    super(init.message);
    this.name = "IdentityApiError";
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.details = init.details;
  }
}

export function isIdentityApiError(error: unknown): error is IdentityApiError {
  return error instanceof IdentityApiError;
}

const KNOWN_CODES: ReadonlySet<string> = new Set(API_ERROR_CODES);

function codeFromStatus(status: number): IdentityErrorCode {
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN";
  if (status === 429) return "RATE_LIMITED";
  if (status === 503) return "AUTH_NOT_CONFIGURED";
  if (status >= 500) return "SERVER_ERROR";
  return "UNKNOWN";
}

/**
 * Turns a non-2xx response into an IdentityApiError. Prefers the contract envelope; falls
 * back to a code derived from the HTTP status when the body is missing, not JSON, or carries
 * a code this client does not know (still keeping the server's message and request id).
 */
export async function parseErrorResponse(response: Response): Promise<IdentityApiError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const envelope =
    body && typeof body === "object" && "error" in body
      ? (body as { error?: unknown }).error
      : undefined;
  if (envelope && typeof envelope === "object") {
    const e = envelope as Record<string, unknown>;
    const code =
      typeof e.code === "string" && KNOWN_CODES.has(e.code)
        ? (e.code as ApiErrorCode)
        : codeFromStatus(response.status);
    return new IdentityApiError({
      status: response.status,
      code,
      message:
        typeof e.message === "string" && e.message
          ? e.message
          : `HTTP ${response.status}`,
      requestId:
        typeof e.requestId === "string"
          ? e.requestId
          : (response.headers.get("X-Request-Id") ?? undefined),
      details: e.details,
    });
  }
  return new IdentityApiError({
    status: response.status,
    code: codeFromStatus(response.status),
    message: `HTTP ${response.status}`,
    requestId: response.headers.get("X-Request-Id") ?? undefined,
  });
}

/**
 * Best-effort extraction of per-field messages from `VALIDATION_ERROR.details`. The contract
 * leaves `details` open, so this accepts `{ field: "msg" | ["msg"] }`, `[{ field|path, message }]`
 * and `{ fieldErrors: {...} }`. Returns {} when nothing usable is found.
 */
export function fieldErrorsFromDetails(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (field: unknown, message: unknown) => {
    const key = Array.isArray(field) ? field.join(".") : field;
    const msg = Array.isArray(message) ? message[0] : message;
    if (
      typeof key === "string" &&
      key &&
      typeof msg === "string" &&
      msg &&
      !(key in out)
    ) {
      out[key] = msg;
    }
  };
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object") {
          const i = item as Record<string, unknown>;
          add(i.field ?? i.path ?? i.property, i.message ?? i.messages);
        }
      }
    } else if (value && typeof value === "object") {
      const v = value as Record<string, unknown>;
      if ("fieldErrors" in v) return visit(v.fieldErrors);
      for (const [k, val] of Object.entries(v)) add(k, val);
    }
  };
  visit(details);
  return out;
}

// ---------------------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------------------

export interface IdentityApiOptions extends AuthMiddlewareOptions {
  baseUrl?: string;
  /** Injectable for tests. Defaults to the global fetch (resolved at call time). */
  fetch?: typeof fetch;
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";

export function createIdentityApi(options: IdentityApiOptions = {}) {
  const { baseUrl = getApiBaseUrl(), fetch: fetchImpl, ...middlewareOptions } = options;
  const middleware = createAuthMiddleware(middlewareOptions);

  async function send<T>(method: Method, path: string, body?: unknown): Promise<T> {
    const url = `${baseUrl}/api/v1${path}`;
    let request = new Request(url, {
      method,
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    // The middleware only uses `request`; it returns the same request with headers added.
    const decorated = await middleware.onRequest!({ request } as never);
    if (decorated instanceof Request) request = decorated;

    let response: Response;
    try {
      response = await (fetchImpl ?? fetch)(request);
    } catch (cause) {
      throw new IdentityApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: cause instanceof Error ? cause.message : "Network error",
      });
    }
    if (!response.ok) throw await parseErrorResponse(response);
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new IdentityApiError({
        status: response.status,
        code: "UNKNOWN",
        message: "Response was not valid JSON",
        requestId: response.headers.get("X-Request-Id") ?? undefined,
      });
    }
  }

  const id = (value: string) => encodeURIComponent(value);

  return {
    /** POST /auth/session: idempotent; call right after every sign-in. */
    createSession: () => send<Me>("POST", "/auth/session"),
    /** GET /me: 404 USER_NOT_FOUND if createSession was never called. */
    getMe: () => send<Me>("GET", "/me"),
    updateMe: (input: UpdateMeInput) => send<Me>("PATCH", "/me", input),
    /**
     * POST /me/phone/verify: call after linking a phone to the Firebase account and refreshing
     * the ID token. Idempotent. 400 PHONE_TOKEN_MISSING when the token has no OTP-backed phone.
     */
    verifyPhone: () => send<Me>("POST", "/me/phone/verify"),
    /**
     * POST /me/phone/merge: the verified phone belongs to another Firebase account; folds this
     * account into it. `ownerIdToken` is that account's fresh ID token. Returns a custom token to
     * sign in as the surviving account. 409 ACCOUNT_MERGE_CONFLICT when that account already has
     * a profile on this platform.
     */
    mergePhoneAccount: (ownerIdToken: string) =>
      send<{ customToken: string }>("POST", "/me/phone/merge", { ownerIdToken }),
    /**
     * POST /me/password-changed: call right after the Firebase password was changed to clear the
     * "must change password" flag. Returns the updated Me.
     */
    markPasswordChanged: () => send<Me>("POST", "/me/password-changed"),

    listAddresses: async () =>
      (await send<{ items: Address[] }>("GET", "/me/addresses")).items,
    createAddress: (input: AddressInput) => send<Address>("POST", "/me/addresses", input),
    updateAddress: (addressId: string, input: Partial<AddressInput>) =>
      send<Address>("PATCH", `/me/addresses/${id(addressId)}`, input),
    deleteAddress: (addressId: string) =>
      send<void>("DELETE", `/me/addresses/${id(addressId)}`),

    /** GET /geo/pincodes/:pincode: 404 PINCODE_NOT_FOUND, 502 PINCODE_LOOKUP_UNAVAILABLE. */
    lookupPincode: (pincode: string) =>
      send<PincodeInfo>("GET", `/geo/pincodes/${id(pincode)}`),
    /** POST /geo/geocode: coordinates for an address. found=false when nothing matched. */
    geocode: (input: GeocodeInput) => send<GeocodeResult>("POST", "/geo/geocode", input),

    listFamilyMembers: async () =>
      (await send<{ items: FamilyMember[] }>("GET", "/me/family-members")).items,
    createFamilyMember: (input: FamilyMemberInput) =>
      send<FamilyMember>("POST", "/me/family-members", input),
    updateFamilyMember: (memberId: string, input: Partial<FamilyMemberInput>) =>
      send<FamilyMember>("PATCH", `/me/family-members/${id(memberId)}`, input),
    deleteFamilyMember: (memberId: string) =>
      send<void>("DELETE", `/me/family-members/${id(memberId)}`),
  };
}

export type IdentityApi = ReturnType<typeof createIdentityApi>;

/** Shared instance for app code. */
export const identityApi: IdentityApi = createIdentityApi();
