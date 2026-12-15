/**
 * Live video API (Phase 8a, docs/PHASE8_CONTRACT.md "Endpoints > Live video"). The customer and
 * the pandit share shapes under different prefixes:
 *   customer  /bookings/:id/live...
 *   pandit    /pandit/jobs/:bookingId/live...
 * Only `token` and `recording-consent` have /pandit/jobs/:bookingId/live twins; `GET .../live` and
 * `network-check` are shared: both participants call the /bookings/:id/live paths (8a).
 */
import type {
  LiveInfo,
  LiveToken,
  NetworkCheckAnswer,
  NetworkMeasurement,
  AdminLiveDetail,
  AdminLivePage,
  LiveState,
  RecordingAnswer,
} from "@/lib/live/types";
import { createSender, enc, query, type ApiOptions } from "./send";

export type LiveRole = "customer" | "pandit";

export const liveBase = (role: LiveRole, bookingId: string): string =>
  role === "pandit"
    ? `/pandit/jobs/${enc(bookingId)}/live`
    : `/bookings/${enc(bookingId)}/live`;

export function createLiveApi(role: LiveRole, options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    info: (bookingId: string) => send<LiveInfo>("GET", liveBase("customer", bookingId)),
    token: (bookingId: string, audioOnly = false) =>
      send<LiveToken>("POST", `${liveBase(role, bookingId)}/token`, {
        json: audioOnly ? { audioOnly: true } : {},
      }),
    networkCheck: (bookingId: string, input: NetworkMeasurement) =>
      send<NetworkCheckAnswer>(
        "POST",
        `${liveBase("customer", bookingId)}/network-check`,
        {
          json: input,
        },
      ),
    setRecordingConsent: (bookingId: string, consent: boolean) =>
      send<LiveInfo>("PUT", `${liveBase(role, bookingId)}/recording-consent`, {
        json: { consent },
      }),
    /** Customer only (the pandit never downloads the recording). */
    recording: (bookingId: string) =>
      send<RecordingAnswer>("GET", `${liveBase("customer", bookingId)}/recording`),
  };
}
export type LiveApi = ReturnType<typeof createLiveApi>;
export const customerLiveApi: LiveApi = createLiveApi("customer");
export const panditLiveApi: LiveApi = createLiveApi("pandit");

export function createAdminLiveApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    /** `date` is the IST day (YYYY-MM-DD) of the booking. */
    list: (params: { state?: LiveState; date?: string; cursor?: string | null } = {}) =>
      send<AdminLivePage>("GET", `/admin/live-sessions${query(params)}`),
    get: (bookingId: string) =>
      send<AdminLiveDetail>("GET", `/admin/live-sessions/${enc(bookingId)}`),
    deleteRecording: (bookingId: string, reason: string) =>
      send<AdminLiveDetail>(
        "POST",
        `/admin/live-sessions/${enc(bookingId)}/recording/delete`,
        {
          json: { reason },
        },
      ),
  };
}
export type AdminLiveApi = ReturnType<typeof createAdminLiveApi>;
export const adminLiveApi: AdminLiveApi = createAdminLiveApi();
