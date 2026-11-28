"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  createRealtimeClient,
  type RealtimeClient,
  type RealtimeClientOptions,
} from "@/lib/realtime/client";
import type {
  ConnectionStatus,
  ServerEventName,
  ServerEvents,
} from "@/lib/realtime/events";
import { useSession } from "@/lib/session";

const RealtimeContext = createContext<RealtimeClient | null>(null);

/**
 * One socket per signed-in user for the whole app (never for anonymous visitors). It connects
 * when the session is authenticated and disconnects on sign-out. Pass `client` to inject a fake in
 * tests; `options` reaches `createRealtimeClient`.
 */
export function RealtimeProvider({
  children,
  client: injected,
  options,
}: {
  children: ReactNode;
  client?: RealtimeClient;
  options?: RealtimeClientOptions;
}) {
  const { status, me } = useSession();
  const userId = status === "authenticated" ? (me?.id ?? null) : null;
  const [initialOptions] = useState(options);
  const client = useMemo(
    () => (userId === null ? null : (injected ?? createRealtimeClient(initialOptions))),
    [userId, injected, initialOptions],
  );

  useEffect(() => {
    if (!client) return;
    client.connect();
    return () => client.disconnect();
  }, [client]);

  return <RealtimeContext.Provider value={client}>{children}</RealtimeContext.Provider>;
}

/** The client, or null when signed out / outside a provider (components must then rely on HTTP). */
export const useRealtimeClient = (): RealtimeClient | null => useContext(RealtimeContext);

const noop = () => () => undefined;
const idle = (): ConnectionStatus => "idle";

/** The socket's connection state. `idle` without a client. Anything but `connected` means: poll. */
export function useRealtimeStatus(): ConnectionStatus {
  const client = useRealtimeClient();
  return useSyncExternalStore(
    client ? client.subscribeStatus : noop,
    client ? client.status : idle,
    idle,
  );
}

/** Subscribes to one server event for the life of the component (the handler may change freely). */
export function useRealtimeEvent<E extends ServerEventName>(
  event: E,
  handler: (payload: ServerEvents[E]) => void,
): void {
  const client = useRealtimeClient();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    if (!client) return;
    return client.on(event, (payload) => latest.current(payload));
  }, [client, event]);
}

/** Joins `booking:<id>` while mounted (and `bookingId` is set). */
export function useBookingRoom(bookingId: string | null): void {
  const client = useRealtimeClient();
  useEffect(() => {
    if (!client || !bookingId) return;
    return client.joinBooking(bookingId);
  }, [client, bookingId]);
}
