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

/** Phase 9e: the samagri kit of a booking's puja type, provided (globally) by SamagriModule; optional like the extras above. */
export const BOOKING_SAMAGRI_VIEW = Symbol('BOOKING_SAMAGRI_VIEW');

export interface BookingSamagriKitView {
  name: string;
  nameEn: string;
  nameHi: string;
  items: { nameEn: string; nameHi: string; qty: number; unit: string }[];
  /** `pending` until the pandit has scanned a unit for this booking, then `collected`. */
  status: 'pending' | 'collected';
}

export interface BookingSamagriView {
  kitFor(b: BookingRecord): Promise<BookingSamagriKitView | null>;
}
