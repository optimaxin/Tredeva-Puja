import * as Notifications from "expo-notifications";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { isApiError } from "@tredeva/shared";
import { useAuth } from "@tredeva/app-kit";
import { panditApi, type JobDetail, type Offer, type RejectReason } from "../api";
import { alertOffer, liveOffers, unseenOffers } from "../lib/offers";
import { startOfferAlert, stopOfferAlert } from "../native/alert";

const POLL_MS = 15_000;

interface OffersValue {
  offers: Offer[];
  /** The offer currently shown on the full-screen alert, if any. */
  alerting: Offer | null;
  refresh: () => Promise<void>;
  dismissAlert: () => void;
  /** Re-opens the alert for a listed offer (no sound). */
  showAlert: (offer: Offer) => void;
  accept: (offer: Offer) => Promise<JobDetail>;
  decline: (offer: Offer, reason: RejectReason) => Promise<void>;
  error: string | null;
}

const Ctx = createContext<OffersValue | null>(null);

/**
 * Live offers for the signed-in pandit. Source of truth is GET /pandit/jobs/offers, fetched every 15 s while the app
 * is open and immediately when a push arrives (a socket subscription is a later improvement). Each new offer fires the
 * alarm + full-screen alert exactly once; the offer's own expiry keeps it from ringing after it is gone.
 */
export function OffersProvider({ children }: { children: ReactNode }) {
  const { status, me, send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const enabled = status === "authenticated" && !me?.mustChangePassword;
  const [offers, setOffers] = useState<Offer[]>([]);
  const [alerting, setAlerting] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await api.offers();
      const live = liveOffers(res.items, Date.now());
      setOffers(live);
      setError(null);
      const fresh = unseenOffers(live, seen.current);
      if (fresh.length > 0) {
        for (const o of fresh) seen.current.add(o.id);
        setAlerting(alertOffer(live.filter((o) => fresh.some((f) => f.id === o.id))));
        void startOfferAlert();
      }
    } catch (e) {
      setError(isApiError(e) ? e.code : "NETWORK_ERROR");
    }
  }, [api, enabled]);

  useEffect(() => {
    if (!enabled) {
      setOffers([]);
      setAlerting(null);
      stopOfferAlert();
      return;
    }
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, POLL_MS);
    const appSub = AppState.addEventListener("change", (s) => s === "active" && void refresh());
    const pushSub = Notifications.addNotificationReceivedListener(() => void refresh());
    const tapSub = Notifications.addNotificationResponseReceivedListener(() => void refresh());
    return () => {
      clearInterval(timer);
      appSub.remove();
      pushSub.remove();
      tapSub.remove();
    };
  }, [enabled, refresh]);

  // The alert offer may expire while on screen: close it then.
  useEffect(() => {
    if (!alerting) return;
    const ms = Date.parse(alerting.expiresAt) - Date.now();
    const id = setTimeout(() => {
      setAlerting(null);
      stopOfferAlert();
      void refresh();
    }, Math.max(0, ms) + 500);
    return () => clearTimeout(id);
  }, [alerting, refresh]);

  const dismissAlert = useCallback(() => {
    setAlerting(null);
    stopOfferAlert();
  }, []);

  const showAlert = useCallback((offer: Offer) => setAlerting(offer), []);

  const accept = useCallback(
    async (offer: Offer) => {
      stopOfferAlert();
      try {
        const job = await api.accept(offer.id);
        setAlerting(null);
        void refresh();
        return job;
      } catch (e) {
        void refresh();
        throw e;
      }
    },
    [api, refresh],
  );

  const decline = useCallback(
    async (offer: Offer, reason: RejectReason) => {
      stopOfferAlert();
      try {
        await api.reject(offer.id, reason);
      } finally {
        setAlerting(null);
        void refresh();
      }
    },
    [api, refresh],
  );

  const value = useMemo(() => ({ offers, alerting, refresh, dismissAlert, showAlert, accept, decline, error }), [offers, alerting, refresh, dismissAlert, showAlert, accept, decline, error]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOffers(): OffersValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOffers outside OffersProvider");
  return v;
}
