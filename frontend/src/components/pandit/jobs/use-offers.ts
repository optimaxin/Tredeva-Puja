"use client";

import { useCallback, useEffect, useState } from "react";
import {
  useRealtimeEvent,
  useRealtimeStatus,
} from "@/components/realtime/realtime-provider";
import {
  panditJobsApi as defaultApi,
  type Offer,
  type PanditJobsApi,
} from "@/lib/api/pandit-jobs";
import { addOffer } from "@/lib/pandit/jobs";

/** Live offers are re-read this often while the socket is down (they only live 60 s). */
export const OFFERS_POLL_MS = 8000;
/** ... and this often as a safety net while it is up. */
export const OFFERS_POLL_LIVE_MS = 45_000;

export interface OffersState {
  offers: Offer[];
  loading: boolean;
  error: unknown;
  /** The newest offer that arrived live (for the screen-reader announcement). */
  announced: Offer | null;
  remove: (offerId: string) => void;
  reload: () => void;
}

/** Live offers: the list over HTTP, `offer.new` / `offer.expired` over the socket, polling as the fallback. */
export function useOffers(api: Pick<PanditJobsApi, "offers"> = defaultApi): OffersState {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [announced, setAnnounced] = useState<Offer | null>(null);
  const live = useRealtimeStatus() === "connected";

  const read = useCallback(
    (background: boolean) =>
      api.offers().then(
        (items) => {
          setOffers(items.filter((o) => o.status === "offered"));
          setError(null);
          setLoading(false);
        },
        (e: unknown) => {
          // A failed background refresh keeps what is on screen.
          if (!background) setError(e);
          setLoading(false);
        },
      ),
    [api],
  );

  useEffect(() => {
    void read(false);
  }, [read]);
  useEffect(() => {
    const timer = setInterval(
      () => {
        if (document.visibilityState === "visible") void read(true);
      },
      live ? OFFERS_POLL_LIVE_MS : OFFERS_POLL_MS,
    );
    return () => clearInterval(timer);
  }, [live, read]);

  useRealtimeEvent("offer.new", (offer) => {
    setOffers((all) => addOffer(all, offer));
    setAnnounced(offer);
  });
  useRealtimeEvent("offer.expired", ({ offerId }) =>
    setOffers((all) => all.filter((o) => o.id !== offerId)),
  );

  const remove = useCallback(
    (offerId: string) => setOffers((all) => all.filter((o) => o.id !== offerId)),
    [],
  );
  const reload = useCallback(() => {
    setLoading(true);
    void read(false);
  }, [read]);

  return { offers, loading, error, announced, remove, reload };
}
