import { useEffect, useRef } from "react";
import { useConnectionStatus, useRealtimeClient } from "@tredeva/app-kit";
import type { AppNotification, ChatMessage, Offer } from "../api";

/** Server -> client events this app listens for (payloads from frontend/src/lib/realtime/events.ts). */
export interface PanditEvents extends Record<string, unknown> {
  "offer.new": Offer;
  "offer.expired": { offerId: string };
  "booking.status": { bookingId: string; status: string; at: string };
  "chat.message": ChatMessage;
  "chat.closed": { bookingId: string };
  "call.incoming": { bookingId: string; from: "customer" | "pandit" };
  "notification.new": AppNotification;
}

/** Subscribes to one socket event for the lifetime of the component (handler may change freely). */
export function useRealtimeEvent<K extends keyof PanditEvents & string>(event: K, handler: (payload: PanditEvents[K]) => void) {
  const client = useRealtimeClient<PanditEvents>();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => client.on(event, (p) => ref.current(p)), [client, event]);
}

/** Joins `booking:<id>` while mounted (refcounted in the client; re-joined after reconnects). */
export function useBookingRoom(bookingId: string | undefined) {
  const client = useRealtimeClient<PanditEvents>();
  useEffect(() => (bookingId ? client.joinBooking(bookingId) : undefined), [client, bookingId]);
}

export const useIsLive = (): boolean => useConnectionStatus() === "connected";
export { useRealtimeClient };
