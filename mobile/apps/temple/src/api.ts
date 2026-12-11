import { enc, query, type Sender } from "@tredeva/shared";
import type {
  Bucket,
  CatalogPuja,
  ChadawaStatus,
  CreateRequestInput,
  DateRange,
  OfferingPatch,
  OfferingStat,
  Overview,
  Page,
  PortalBookingRow,
  PortalChadawaRow,
  PortalOffering,
  PortalPuja,
  PortalRequest,
  PortalSettlements,
  PortalSlot,
  PujaStat,
  RequestStatus,
  Roster,
  SlotCreateBody,
  SlotPatch,
  TempleBookingStatus,
  TempleMe,
  Timeseries,
  TimeseriesMetric,
  TransferStatus,
} from "./lib/types";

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
export interface SlotFilters {
  from?: string;
  to?: string;
  pujaId?: string;
  status?: string;
}

/** Text getter for the CSV exports (the sender is JSON-only). Injected by the portal provider with the bearer token. */
export type TextGetter = (path: string) => Promise<string>;

/**
 * Temple portal API (docs/TEMPLE_PORTAL_CONTRACT.md "Endpoints"; mirrors frontend/src/lib/api/temple-portal.ts).
 * Everything under `/temple/*` resolves the temple from the caller's active membership on the server: no temple id
 * is ever sent.
 */
export const templeApi = (send: Sender, getText: TextGetter) => ({
  me: () => send<TempleMe>("GET", "/temple/me"),

  stats: {
    overview: (range: DateRange, compare: boolean) =>
      send<Overview>("GET", `/temple/stats/overview${query({ ...range, compare: compare ? "true" : undefined })}`),
    timeseries: (range: DateRange, metric: TimeseriesMetric, bucket: Bucket) =>
      send<Timeseries>("GET", `/temple/stats/timeseries${query({ ...range, metric, bucket })}`),
    offerings: (range: DateRange) => send<{ items: OfferingStat[] }>("GET", `/temple/stats/offerings${query({ ...range })}`),
    pujas: (range: DateRange) => send<{ items: PujaStat[] }>("GET", `/temple/stats/pujas${query({ ...range })}`),
  },

  chadawa: {
    list: (f: ChadawaFilters = {}) =>
      send<Page<PortalChadawaRow>>("GET", `/temple/chadawa/transactions${query({ ...f, q: f.q?.trim(), limit: 20 })}`),
    get: (id: string) => send<PortalChadawaRow>("GET", `/temple/chadawa/transactions/${enc(id)}`),
  },

  bookings: {
    list: (f: BookingFilters = {}) =>
      send<Page<PortalBookingRow>>("GET", `/temple/bookings${query({ ...f, q: f.q?.trim(), limit: 20 })}`),
  },

  pujas: {
    list: () => send<{ items: PortalPuja[] }>("GET", "/temple/pujas"),
    update: (id: string, body: { isActive: boolean }) => send<PortalPuja>("PATCH", `/temple/pujas/${enc(id)}`, body),
    createSlot: (pujaId: string, body: SlotCreateBody) => send<PortalSlot>("POST", `/temple/pujas/${enc(pujaId)}/slots`, body),
  },

  slots: {
    list: (f: SlotFilters = {}) => send<{ items: PortalSlot[] }>("GET", `/temple/slots${query({ ...f })}`),
    update: (id: string, body: SlotPatch) => send<PortalSlot>("PATCH", `/temple/slots/${enc(id)}`, body),
    roster: (id: string) => send<Roster>("GET", `/temple/slots/${enc(id)}/roster`),
  },

  offerings: {
    list: () => send<{ items: PortalOffering[] }>("GET", "/temple/offerings"),
    update: (id: string, body: OfferingPatch) => send<PortalOffering>("PATCH", `/temple/offerings/${enc(id)}`, body),
  },

  settlements: {
    get: (range: DateRange) => send<PortalSettlements>("GET", `/temple/settlements${query({ ...range })}`),
  },

  /** CSV text (manager and owner). `path` comes from lib/csv.ts (exportPath). */
  exportCsv: (path: string) => getText(path),

  requests: {
    create: (input: CreateRequestInput) => send<PortalRequest>("POST", "/temple/requests", input),
    list: (params: { status?: RequestStatus | ""; cursor?: string | null } = {}) =>
      send<Page<PortalRequest>>("GET", `/temple/requests${query({ ...params, limit: 20 })}`),
    get: (id: string) => send<PortalRequest>("GET", `/temple/requests/${enc(id)}`),
    withdraw: (id: string) => send<PortalRequest>("POST", `/temple/requests/${enc(id)}/withdraw`, {}),
  },

  /** Public catalogue (GET /pujas, cursor) for the "new puja" request picker; a few hundred rows at most. */
  cataloguePujas: async (): Promise<CatalogPuja[]> => {
    const out: CatalogPuja[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const page: { items: CatalogPuja[]; nextCursor: string | null } = await send("GET", `/pujas${query({ limit: 50, cursor })}`);
      out.push(...page.items);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    return out;
  },
});

export type TempleApi = ReturnType<typeof templeApi>;
