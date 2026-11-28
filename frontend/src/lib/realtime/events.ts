/**
 * Socket.IO event contract (docs/PHASE6_CONTRACT.md "Socket.IO events"; payload details checked
 * against the 6a/6b backend). The client sends ONLY `booking.join`, `booking.leave`,
 * `tracking.ping` and `chat.send`; the server drops anything else.
 */
import type { BookingStatus } from "@/lib/api/bookings";
import type { ChatMessage } from "@/lib/api/conversation";
import type { AppNotification } from "@/lib/api/notifications";
import type { Offer } from "@/lib/api/pandit-jobs";

export type EtaSource = "haversine" | "aws" | (string & {});

/** Server -> client. */
export interface ServerEvents {
  /** To the pandit's `user:` room. */
  "offer.new": Offer;
  "offer.expired": { offerId: string };
  /** To `booking:<id>` and both users' rooms. */
  "booking.status": { bookingId: string; status: BookingStatus; at: string };
  /** `ts` is an ISO string (backend `tracking.service.ts`). */
  "tracking.location": { bookingId: string; lat: number; lng: number; ts: string };
  "tracking.eta": {
    bookingId: string;
    etaMinutes: number;
    distanceKm: number;
    source: EtaSource;
  };
  "tracking.stale": { bookingId: string };
  /** Per-recipient masking; the sender's copy may carry `notice`. */
  "chat.message": ChatMessage;
  "chat.closed": { bookingId: string };
  "call.incoming": { bookingId: string; from: "customer" | "pandit" };
  "notification.new": AppNotification;
}
export type ServerEventName = keyof ServerEvents;

/** Client -> server payloads. */
export interface TrackingPing {
  bookingId: string;
  lat: number;
  lng: number;
  /** Metres; the server rejects values over 500. */
  accuracy?: number;
  /** Device clock, epoch milliseconds (the server rejects a skew over 60 s). */
  ts: number;
}

export interface SocketAckError {
  error: { code: string; message: string; details?: unknown };
}
export type SocketAck<T extends object = object> = ({ ok: true } & T) | SocketAckError;

export type ConnectionStatus = "idle" | "connecting" | "connected" | "reconnecting";
