import type { BookingRecord } from './repositories/records.js';

/** Phase 6b parts of `BookingDetail` (chat window, call window, live tracking): provided by the realtime modules. */
export const BOOKING_DETAIL_EXTRAS = Symbol('BOOKING_DETAIL_EXTRAS');

export interface BookingDetailExtrasView {
  chatOpen: boolean;
  callAvailable: boolean;
  tracking: {
    enabled: boolean;
    lastPoint: { lat: number; lng: number; ts: string } | null;
    etaMinutes: number | null;
  } | null;
}

export interface BookingDetailExtras {
  extras(b: BookingRecord): Promise<BookingDetailExtrasView>;
}

/** Closed / empty: what a booking shows when no realtime module is wired (unit kits). */
export const NO_DETAIL_EXTRAS: BookingDetailExtrasView = {
  chatOpen: false,
  callAvailable: false,
  tracking: null,
};
