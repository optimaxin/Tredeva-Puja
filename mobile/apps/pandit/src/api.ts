import { enc, query, type Sender } from "@tredeva/shared";

/** Response shapes of the /pandit/* endpoints used by this app (mirrors backend dispatch/dto/schemas.ts and payouts). */
export interface PujaCard {
  slug: string;
  nameEn: string;
  nameHi: string;
}
export interface Offer {
  id: string;
  bookingId: string;
  status: "offered" | "accepted" | "rejected" | "expired" | "cancelled" | "failed";
  expiresAt: string;
  puja: PujaCard;
  mode: "offline" | "online";
  scheduledFor: string;
  durationMinutes: number;
  area: { city: string; pincode: string | null };
  distanceKm: number | null;
}
export interface JobSummary {
  bookingId: string;
  code: string;
  status: string;
  puja: PujaCard;
  mode: "offline" | "online";
  scheduledFor: string;
  durationMinutes: number;
  city: string;
  customerFirstName: string;
}
export interface JobDetail extends JobSummary {
  address: {
    line1: string;
    line2: string | null;
    landmark: string | null;
    city: string;
    state: string;
    pincode: string;
    latitude: number | null;
    longitude: number | null;
  } | null;
  sankalpName: string | null;
  gotra: string | null;
  language: string;
  notes: string | null;
  canDepart: boolean;
  canArrive: boolean;
  canStart: boolean;
  canComplete: boolean;
  chatOpen: boolean;
  callAvailable: boolean;
  otp: { locked: boolean; attemptsLeft: number } | null;
}
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
export interface EarningItem {
  id: string;
  bookingCode: string | null;
  pujaName: string | null;
  kind: string;
  amountPaise: number;
  status: string;
  payableAt: string;
  createdAt: string;
}
export interface Earnings extends Page<EarningItem> {
  pendingPaise: number;
  paidPaise: number;
  deductionsOpenPaise: number;
  nextBatchAt: string;
}
export interface PayoutItem {
  id: string;
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
  status: string;
  utr: string | null;
  createdAt: string;
}
export interface Availability {
  isOnline: boolean;
}
export interface KitScanResult {
  [k: string]: unknown;
}

export type RejectReason = "busy" | "too_far" | "personal" | "other";
export type JobScope = "today" | "upcoming" | "past";

export const panditApi = (send: Sender) => ({
  offers: () => send<{ items: Offer[] }>("GET", "/pandit/jobs/offers"),
  accept: (offerId: string) => send<JobDetail>("POST", `/pandit/jobs/offers/${enc(offerId)}/accept`, {}),
  reject: (offerId: string, reason: RejectReason) =>
    send<void>("POST", `/pandit/jobs/offers/${enc(offerId)}/reject`, { reason }),
  jobs: (scope: JobScope, cursor?: string | null) =>
    send<Page<JobSummary>>("GET", `/pandit/jobs${query({ scope, cursor, limit: 30 })}`),
  job: (bookingId: string) => send<JobDetail>("GET", `/pandit/jobs/${enc(bookingId)}`),
  act: (bookingId: string, action: "depart" | "arrive" | "complete") =>
    send<JobDetail>("POST", `/pandit/jobs/${enc(bookingId)}/${action}`, {}),
  start: (bookingId: string, otp: string) => send<JobDetail>("POST", `/pandit/jobs/${enc(bookingId)}/start`, { otp }),
  /** Contract shape for the batched upload (backend endpoint is a sibling slice): idempotent per `ts`. */
  uploadLocations: (bookingId: string, pings: { lat: number; lng: number; accuracy?: number; ts: number }[]) =>
    send<void>("POST", `/pandit/jobs/${enc(bookingId)}/locations`, {
      points: pings.map(({ ts, ...p }) => ({ ...p, recordedAt: new Date(ts).toISOString() })),
    }),
  scanKit: (bookingId: string, payload: string) =>
    send<KitScanResult>("POST", "/pandit/kits/scan", { bookingId, payload }),
  availability: () => send<Availability>("GET", "/pandit/availability"),
  setOnline: (online: boolean) => send<unknown>("PUT", "/pandit/availability/online", { online }),
  earnings: (cursor?: string | null) => send<Earnings>("GET", `/pandit/earnings${query({ cursor, limit: 20 })}`),
  payouts: (cursor?: string | null) => send<Page<PayoutItem>>("GET", `/pandit/earnings/payouts${query({ cursor, limit: 20 })}`),
  registerPush: (token: string, platform: string) => send<void>("POST", "/me/push-tokens", { token, platform }),
  unregisterPush: (token: string) => send<void>("DELETE", "/me/push-tokens", { token }),
  deleteAccount: () => send<void>("DELETE", "/me", { confirm: "DELETE" }),
});

export type PanditApi = ReturnType<typeof panditApi>;
