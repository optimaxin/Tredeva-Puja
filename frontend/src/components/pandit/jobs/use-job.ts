"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ResourceState } from "@/components/account/use-resource";
import {
  useBookingRoom,
  useRealtimeEvent,
  useRealtimeStatus,
} from "@/components/realtime/realtime-provider";
import {
  panditJobsApi as defaultApi,
  type JobDetail,
  type PanditJobsApi,
} from "@/lib/api/pandit-jobs";
import { isTerminalStatus } from "@/lib/bookings/status";

export const JOB_POLL_MS = 10_000;
export const JOB_POLL_LIVE_MS = 60_000;

export interface JobState {
  state: ResourceState<JobDetail>;
  /** Replaces the job with a fresher copy (the result of an action). */
  apply: (job: JobDetail) => void;
  reload: () => void;
  /** The last background refresh failed (what is shown may be old). */
  stale: boolean;
}

/**
 * One job: read over HTTP, refreshed on every `booking.status` event of its room, and polled
 * (10 s without the socket, 60 s with it) until the booking is terminal.
 */
export function useJob(
  bookingId: string,
  api: Pick<PanditJobsApi, "get"> = defaultApi,
): JobState {
  const [state, setState] = useState<ResourceState<JobDetail>>({ status: "loading" });
  const [stale, setStale] = useState(false);
  const current = useRef<JobDetail | null>(null);
  const live = useRealtimeStatus() === "connected";
  useBookingRoom(bookingId);

  const apply = useCallback((job: JobDetail) => {
    current.current = job;
    setState({ status: "ready", data: job });
    setStale(false);
  }, []);

  const read = useCallback(
    async (background: boolean) => {
      try {
        apply(await api.get(bookingId));
      } catch (error) {
        if (background && current.current) setStale(true);
        else setState({ status: "error", error });
      }
    },
    [api, bookingId, apply],
  );

  useEffect(() => {
    const id = setTimeout(() => void read(false), 0);
    return () => clearTimeout(id);
  }, [read]);

  useRealtimeEvent("booking.status", (e) => {
    if (e.bookingId === bookingId) void read(true);
  });

  useEffect(() => {
    const timer = setInterval(
      () => {
        const job = current.current;
        if (
          document.visibilityState === "visible" &&
          job &&
          !isTerminalStatus(job.status)
        )
          void read(true);
      },
      live ? JOB_POLL_LIVE_MS : JOB_POLL_MS,
    );
    return () => clearInterval(timer);
  }, [live, read]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    void read(false);
  }, [read]);

  return { state, apply, reload, stale };
}
