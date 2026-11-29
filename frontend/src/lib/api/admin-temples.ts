/**
 * Admin temples API (Phase 7). Permissions per docs/PHASE7_CONTRACT.md "Endpoints": `temples.manage`
 * for temples, onboarding, offerings, chadawa config, temple pujas and slots; `chadawa.manage` for
 * chadawa transactions; `temples.settlement` for the settlement report. The API enforces; the UI only
 * gates what it shows. Shapes: lib/temples/types.ts (they mirror the real 7a and 7b DTOs).
 */
import { createBlobGetter, createSender, enc, query, type ApiOptions } from "./send";
import type { ConfigResponse, SaveConfigInput } from "./admin-bookings";
import type {
  AdminChadawaPage,
  AdminChadawaRow,
  AdminTempleBooking,
  AdminTempleBookingPage,
  AdminOffering,
  AdminOfferingFields,
  AdminSlot,
  AdminSlotFields,
  AdminTemplePage,
  AdminTemplePuja,
  AdminTemplePujaFields,
  AdminTempleDetail,
  BankInput,
  ChadawaStatus,
  DocumentKind,
  LinkedAccount,
  LinkedAccountInput,
  TempleOnboarding,
  SettlementReport,
  TempleFields,
  TempleLookup,
  TempleStatus,
  TempleBookingStatus,
} from "@/lib/temples/types";

export function createAdminTemplesApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const getBlob = createBlobGetter(options);
  const base = "/admin/temples";
  return {
    temples: {
      list: (
        params: { status?: TempleStatus; q?: string; cursor?: string | null } = {},
      ) =>
        send<AdminTemplePage>(
          "GET",
          `${base}${query({ ...params, q: params.q?.trim() })}`,
        ),
      get: (id: string) => send<AdminTempleDetail>("GET", `${base}/${enc(id)}`),
      create: (
        input: Partial<TempleFields> &
          Pick<TempleFields, "slug" | "name" | "legalName" | "city" | "state">,
      ) => send<AdminTempleDetail>("POST", base, { json: input }),
      update: (id: string, input: Partial<TempleFields>) =>
        send<AdminTempleDetail>("PATCH", `${base}/${enc(id)}`, { json: input }),
      /**
       * The FILE is the request body (PDF/JPEG/PNG/WebP, at most 5 MB; Content-Type = the file type), like the pandit
       * KYC upload; `kind` and `registrationNo` go in the query. Answers the onboarding view.
       */
      uploadDocument: (
        id: string,
        input: { file: Blob; kind: DocumentKind; registrationNo?: string },
      ) =>
        send<TempleOnboarding>(
          "POST",
          `${base}/${enc(id)}/documents${query({ kind: input.kind, registrationNo: input.registrationNo })}`,
          { raw: input.file, contentType: input.file.type },
        ),
      /** A 5 minute signed URL for the trust document (every call is audited). */
      documentUrl: (id: string) =>
        send<{ url: string; expiresAt: string }>(
          "GET",
          `${base}/${enc(id)}/document-url`,
        ),
      /** The account number is sent once and never comes back. Answers the onboarding view. */
      saveBank: (id: string, input: BankInput) =>
        send<TempleOnboarding>("PUT", `${base}/${enc(id)}/bank`, { json: input }),
      /** The admin attests the account holder name matches the trust's legal name. */
      verifyBank: (id: string) =>
        send<TempleOnboarding>("POST", `${base}/${enc(id)}/bank/verify`, {
          json: { holderMatchesLegalName: true },
        }),
      saveVideo: (id: string, input: { notes: string }) =>
        send<TempleOnboarding>("PUT", `${base}/${enc(id)}/video-verification`, {
          json: input,
        }),
      getLinkedAccount: (id: string) =>
        send<LinkedAccount>("GET", `${base}/${enc(id)}/linked-account`),
      /** Creates the account, or RESUMES a half-done creation (never a second account). 409 TEMPLE_NOT_READY. */
      createLinkedAccount: (id: string, input: LinkedAccountInput) =>
        send<LinkedAccount>("POST", `${base}/${enc(id)}/linked-account`, {
          json: input,
        }),
      refreshLinkedAccount: (id: string) =>
        send<LinkedAccount>("POST", `${base}/${enc(id)}/linked-account/refresh`, {
          json: {},
        }),
      /** 409 TEMPLE_NOT_READY with `details.missing[]`. */
      activate: (id: string) =>
        send<AdminTempleDetail>("POST", `${base}/${enc(id)}/activate`, {
          json: { confirm: true },
        }),
      suspend: (id: string, reason: string) =>
        send<AdminTempleDetail>("POST", `${base}/${enc(id)}/suspend`, {
          json: { reason },
        }),
    },
    offerings: {
      list: (templeId: string) =>
        send<{ items: AdminOffering[] }>("GET", `${base}/${enc(templeId)}/offerings`),
      create: (templeId: string, input: AdminOfferingFields) =>
        send<AdminOffering>("POST", `${base}/${enc(templeId)}/offerings`, {
          json: input,
        }),
      update: (templeId: string, id: string, input: Partial<AdminOfferingFields>) =>
        send<AdminOffering>("PATCH", `${base}/${enc(templeId)}/offerings/${enc(id)}`, {
          json: input,
        }),
      remove: (templeId: string, id: string) =>
        send<void>("DELETE", `${base}/${enc(templeId)}/offerings/${enc(id)}`),
    },
    chadawaConfig: {
      get: () => send<ConfigResponse>("GET", "/admin/chadawa/config"),
      save: (input: SaveConfigInput) =>
        send<ConfigResponse>("PUT", "/admin/chadawa/config", { json: input }),
    },
    chadawa: {
      list: (
        params: { temple?: string; status?: ChadawaStatus; cursor?: string | null } = {},
      ) => send<AdminChadawaPage>("GET", `/admin/chadawa${query(params)}`),
      get: (id: string) => send<AdminChadawaRow>("GET", `/admin/chadawa/${enc(id)}`),
      /** The whole payment only: the transfer is reversed first (502 TRANSFER_REVERSAL_FAILED: nothing refunded). */
      refund: (id: string, reason: string, idempotencyKey?: string) =>
        send<AdminChadawaRow>(
          "POST",
          `/admin/chadawa/${enc(id)}/refund`,
          { json: { reason } },
          idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
        ),
      resendReceipt: (id: string) =>
        send<{ queued: true }>("POST", `/admin/chadawa/${enc(id)}/receipt/resend`, {
          json: {},
        }),
    },
    /** Read-only temple id and name for the filters (any one of temples.manage, temples.settlement, chadawa.manage). */
    lookup: () => send<TempleLookup>("GET", "/admin/temples-lookup"),
    /** Temple puja bookings (`temples.manage`). Cancel is for unpaid holds only; refund reverses the transfer first. */
    bookings: {
      list: (
        params: {
          temple?: string;
          status?: TempleBookingStatus;
          cursor?: string | null;
        } = {},
      ) => send<AdminTempleBookingPage>("GET", `/admin/temple-bookings${query(params)}`),
      get: (id: string) =>
        send<AdminTempleBooking>("GET", `/admin/temple-bookings/${enc(id)}`),
      cancel: (id: string, reason: string) =>
        send<AdminTempleBooking>("POST", `/admin/temple-bookings/${enc(id)}/cancel`, {
          json: { reason },
        }),
      refund: (id: string, reason: string, idempotencyKey?: string) =>
        send<AdminTempleBooking>(
          "POST",
          `/admin/temple-bookings/${enc(id)}/refund`,
          { json: { reason } },
          idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
        ),
    },
    pujas: {
      list: (templeId: string) =>
        send<{ items: AdminTemplePuja[] }>("GET", `${base}/${enc(templeId)}/pujas`),
      create: (templeId: string, input: AdminTemplePujaFields) =>
        send<AdminTemplePuja>("POST", `${base}/${enc(templeId)}/pujas`, { json: input }),
      update: (templeId: string, id: string, input: Partial<AdminTemplePujaFields>) =>
        send<AdminTemplePuja>("PATCH", `${base}/${enc(templeId)}/pujas/${enc(id)}`, {
          json: input,
        }),
      remove: (templeId: string, id: string) =>
        send<void>("DELETE", `${base}/${enc(templeId)}/pujas/${enc(id)}`),
    },
    slots: {
      list: (pujaId: string) =>
        send<{ items: AdminSlot[] }>("GET", `/admin/temple-pujas/${enc(pujaId)}/slots`),
      /** 422 STREAM_URL_REJECTED when the stream link is not an allowed unlisted stream. */
      create: (pujaId: string, input: AdminSlotFields) =>
        send<AdminSlot>("POST", `/admin/temple-pujas/${enc(pujaId)}/slots`, {
          json: input,
        }),
      update: (pujaId: string, id: string, input: Partial<AdminSlotFields>) =>
        send<AdminSlot>("PATCH", `/admin/temple-pujas/${enc(pujaId)}/slots/${enc(id)}`, {
          json: input,
        }),
      remove: (pujaId: string, id: string) =>
        send<void>("DELETE", `/admin/temple-pujas/${enc(pujaId)}/slots/${enc(id)}`),
    },
    settlements: {
      report: (params: { temple: string; from: string; to: string }) =>
        send<SettlementReport>("GET", `/admin/settlements${query(params)}`),
      /** The CSV as a Blob (needs the bearer token; the export is audited). */
      exportCsv: (params: { temple: string; from: string; to: string }) =>
        getBlob(`/admin/settlements/export.csv${query(params)}`),
    },
  };
}

export type AdminTemplesApi = ReturnType<typeof createAdminTemplesApi>;
export const adminTemplesApi: AdminTemplesApi = createAdminTemplesApi();
