/**
 * Temple portal API (docs/TEMPLE_PORTAL_CONTRACT.md, "Endpoints"). Everything under `/temple/*`
 * resolves the temple from the caller's active membership on the server: no temple id is ever
 * sent. Response shapes are in lib/temple-portal/types.ts (ASSUMED markers there). Exports and the
 * receipt are binary and fetched with the bearer token (never linked).
 */
import { createBlobGetter, createSender, enc, query, type ApiOptions } from "./send";
import type {
  Bucket,
  CreateRequestInput,
  DateRange,
  OfferingPatch,
  OfferingStatsResult,
  Overview,
  Page,
  PortalBookingRow,
  PortalChadawaDetail,
  PortalChadawaRow,
  PortalOffering,
  PortalPuja,
  PortalRequest,
  PortalSettlements,
  PortalSlot,
  PujaStatsResult,
  RequestStatus,
  Roster,
  SlotCreateBody,
  SlotPatch,
  TempleMe,
  Timeseries,
  TimeseriesMetric,
} from "@/lib/temple-portal/types";
import type {
  ChadawaStatus,
  TempleBookingStatus,
  TransferStatus,
} from "@/lib/temples/types";

export interface ChadawaFilters {
  status?: ChadawaStatus | "";
  transferStatus?: TransferStatus | "";
  offeringId?: string;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string | null;
}

export interface BookingFilters {
  status?: TempleBookingStatus | "";
  pujaId?: string;
  slotId?: string;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string | null;
}

export interface SlotFilters extends Partial<DateRange> {
  pujaId?: string;
  status?: string;
}

export type ExportKind = "chadawa" | "bookings" | "settlements";

export function createTemplePortalApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const getBlob = createBlobGetter(options);
  return {
    me: () => send<TempleMe>("GET", "/temple/me"),

    stats: {
      overview: (range: DateRange, compare: boolean) =>
        send<Overview>(
          "GET",
          `/temple/stats/overview${query({ ...range, compare: compare ? "true" : undefined })}`,
        ),
      timeseries: (range: DateRange, metric: TimeseriesMetric, bucket: Bucket) =>
        send<Timeseries>(
          "GET",
          `/temple/stats/timeseries${query({ ...range, metric, bucket })}`,
        ),
      offerings: (range: DateRange) =>
        send<OfferingStatsResult>("GET", `/temple/stats/offerings${query({ ...range })}`),
      pujas: (range: DateRange) =>
        send<PujaStatsResult>("GET", `/temple/stats/pujas${query({ ...range })}`),
    },

    chadawa: {
      list: (f: ChadawaFilters = {}) =>
        send<Page<PortalChadawaRow>>(
          "GET",
          `/temple/chadawa/transactions${query({ ...f, q: f.q?.trim() })}`,
        ),
      get: (id: string) =>
        send<PortalChadawaDetail>("GET", `/temple/chadawa/transactions/${enc(id)}`),
      /** The receipt PDF (manager and owner; paid transactions of this temple). */
      receipt: (transactionId: string) =>
        getBlob(`/temple/chadawa/receipts/${enc(transactionId)}`),
    },

    bookings: {
      list: (f: BookingFilters = {}) =>
        send<Page<PortalBookingRow>>(
          "GET",
          `/temple/bookings${query({ ...f, q: f.q?.trim() })}`,
        ),
    },

    pujas: {
      list: () => send<{ items: PortalPuja[] }>("GET", "/temple/pujas"),
      update: (id: string, body: { isActive: boolean }) =>
        send<PortalPuja>("PATCH", `/temple/pujas/${enc(id)}`, { json: body }),
      createSlot: (pujaId: string, body: SlotCreateBody) =>
        send<PortalSlot>("POST", `/temple/pujas/${enc(pujaId)}/slots`, { json: body }),
    },

    slots: {
      list: (f: SlotFilters = {}) =>
        send<{ items: PortalSlot[] }>("GET", `/temple/slots${query({ ...f })}`),
      update: (id: string, body: SlotPatch) =>
        send<PortalSlot>("PATCH", `/temple/slots/${enc(id)}`, { json: body }),
      roster: (id: string) => send<Roster>("GET", `/temple/slots/${enc(id)}/roster`),
    },

    offerings: {
      list: () => send<{ items: PortalOffering[] }>("GET", "/temple/offerings"),
      update: (id: string, body: OfferingPatch) =>
        send<PortalOffering>("PATCH", `/temple/offerings/${enc(id)}`, { json: body }),
    },

    settlements: {
      get: (range: DateRange) =>
        send<PortalSettlements>("GET", `/temple/settlements${query({ ...range })}`),
    },

    /** CSV as a Blob. `path` comes from lib/temple-portal/csv.ts (exportPath). */
    exportCsv: (path: string) => getBlob(path),

    requests: {
      create: (input: CreateRequestInput) =>
        send<PortalRequest>("POST", "/temple/requests", { json: input }),
      list: (params: { status?: RequestStatus | ""; cursor?: string | null } = {}) =>
        send<Page<PortalRequest> | { items: PortalRequest[] }>(
          "GET",
          `/temple/requests${query({ ...params })}`,
        ),
      get: (id: string) => send<PortalRequest>("GET", `/temple/requests/${enc(id)}`),
      withdraw: (id: string) =>
        send<PortalRequest>("POST", `/temple/requests/${enc(id)}/withdraw`, { json: {} }),
    },
  };
}

export type TemplePortalApi = ReturnType<typeof createTemplePortalApi>;
export const templePortalApi: TemplePortalApi = createTemplePortalApi();
