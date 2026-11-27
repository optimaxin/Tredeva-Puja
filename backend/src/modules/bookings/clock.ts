/** Injectable "now" so tests can control time (lead times, quote expiry, refund windows). */
export const BOOKING_CLOCK = Symbol('BOOKING_CLOCK');
export type Clock = () => Date;
export const systemClock: Clock = () => new Date();
