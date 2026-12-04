import { useEffect, useRef } from "react";
import { useConnectionStatus, useRealtimeClient } from "@tredeva/app-kit";
import type { CustomerEvents } from "../lib/types";

export const useCustomerRealtime = () => useRealtimeClient<CustomerEvents>();
export const useLive = () => useConnectionStatus() === "connected";

/** Subscribes to one server event for the lifetime of the component (handler may change freely). */
export function useRealtimeEvent<K extends keyof CustomerEvents & string>(event: K, handler: (payload: CustomerEvents[K]) => void) {
  const client = useCustomerRealtime();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => client.on(event, (p) => ref.current(p)), [client, event]);
}

/** Joins `booking:<id>` while mounted (re-joined by the client after reconnects). */
export function useBookingRoom(bookingId: string | undefined) {
  const client = useCustomerRealtime();
  useEffect(() => (bookingId ? client.joinBooking(bookingId) : undefined), [client, bookingId]);
}
