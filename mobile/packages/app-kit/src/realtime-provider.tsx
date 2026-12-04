import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "./auth";
import { readAppConfig } from "./config";
import { getFirebaseAuth } from "./firebase";
import { createRealtimeClient, type ConnectionStatus, type RealtimeClient } from "./realtime";

const config = readAppConfig();
const RealtimeContext = createContext<RealtimeClient<any> | null>(null);

/** Connects the socket while the user is signed in, and tears it down on sign-out. */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const client = useMemo(() => {
    const auth = config.firebase ? getFirebaseAuth(config.firebase) : null;
    return createRealtimeClient<any>({
      url: config.apiUrl,
      getToken: async (force) => (auth?.currentUser ? auth.currentUser.getIdToken(force) : null),
    });
  }, []);

  useEffect(() => {
    if (status === "authenticated") client.connect();
    else client.disconnect();
    return () => client.disconnect();
  }, [status, client]);

  return <RealtimeContext.Provider value={client}>{children}</RealtimeContext.Provider>;
}

/** The shared realtime client. Event payload types are asserted by the caller (see each app's typed wrapper). */
export function useRealtimeClient<E extends Record<string, unknown> = Record<string, unknown>>(): RealtimeClient<E> {
  const v = useContext(RealtimeContext);
  if (!v) throw new Error("useRealtimeClient outside RealtimeProvider");
  return v as RealtimeClient<E>;
}

export function useConnectionStatus(): ConnectionStatus {
  const client = useRealtimeClient();
  return useSyncExternalStore(client.subscribeStatus, client.status, client.status);
}
