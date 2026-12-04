import type { ActorRole, BookingStatus } from '../../db/schema/bookings.js';

/**
 * The booking state machine as ONE pure table (docs/PHASE5_CONTRACT.md, decision 4). Nothing else decides which
 * status may follow which: `BookingTransitions.apply` is the only writer of `bookings.status` and consults this.
 *
 *   created -> payment_pending -> confirmed -> pandit_assigned -> pandit_en_route -> pandit_arrived
 *     -> in_progress -> completed -> reviewed
 *   payment_pending -> failed                      (order expired / payment abandoned; no money held)
 *   payment_pending | confirmed | pandit_assigned | pandit_en_route | pandit_arrived -> cancelled
 *   pandit_assigned -> confirmed                   (admin un-assign; Phase 6 re-dispatch)
 *   cancelled | completed -> refunded              (a refund finished in full)
 *
 * A customer cannot cancel once the puja has started (`in_progress` and later): that is the policy's 0 % row,
 * and a quality refund is an admin action on the money, not a status change.
 */
export const BOOKING_EVENTS = [
  'create',
  'request_payment',
  'payment_captured',
  'payment_failed',
  'quote_expired',
  'slot_lost',
  'cancel',
  'assign_pandit',
  'unassign_pandit',
  'pandit_depart',
  'pandit_arrive',
  'start',
  'complete',
  'review',
  'refund_completed',
] as const;
export type BookingEvent = (typeof BOOKING_EVENTS)[number];

export interface TransitionRule {
  /** `null` = the booking does not exist yet (only `create`). */
  readonly from: readonly (BookingStatus | null)[];
  readonly to: BookingStatus;
  readonly roles: readonly ActorRole[];
}

const CANCELLABLE: readonly BookingStatus[] = [
  'payment_pending',
  'confirmed',
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
];

export const TRANSITIONS: Readonly<Record<BookingEvent, TransitionRule>> = {
  create: { from: [null], to: 'created', roles: ['customer', 'admin', 'system'] },
  request_payment: { from: ['created'], to: 'payment_pending', roles: ['customer', 'system'] },
  payment_captured: { from: ['payment_pending'], to: 'confirmed', roles: ['system'] },
  payment_failed: { from: ['payment_pending'], to: 'failed', roles: ['system'] },
  quote_expired: { from: ['payment_pending'], to: 'failed', roles: ['system'] },
  // Money was captured but the last pandit was taken meanwhile: cancelled, and the refund is queued.
  slot_lost: { from: ['payment_pending'], to: 'cancelled', roles: ['system'] },
  cancel: { from: CANCELLABLE, to: 'cancelled', roles: ['customer', 'admin'] },
  assign_pandit: { from: ['confirmed'], to: 'pandit_assigned', roles: ['admin', 'system'] },
  unassign_pandit: { from: ['pandit_assigned'], to: 'confirmed', roles: ['admin', 'system'] },
  pandit_depart: {
    from: ['pandit_assigned'],
    to: 'pandit_en_route',
    roles: ['pandit', 'admin', 'system'],
  },
  pandit_arrive: {
    from: ['pandit_en_route'],
    to: 'pandit_arrived',
    roles: ['pandit', 'admin', 'system'],
  },
  start: { from: ['pandit_arrived'], to: 'in_progress', roles: ['pandit', 'admin', 'system'] },
  complete: { from: ['in_progress'], to: 'completed', roles: ['pandit', 'admin', 'system'] },
  review: { from: ['completed'], to: 'reviewed', roles: ['customer', 'system'] },
  refund_completed: {
    from: ['cancelled', 'completed'],
    to: 'refunded',
    roles: ['admin', 'system'],
  },
};

/** Timestamp / pandit effects an event has on the row (applied in the same UPDATE as the status). */
export interface TransitionEffects {
  stampConfirmedAt?: true;
  stampCompletedAt?: true;
  stampCancelledAt?: true;
  /** Needs `meta.panditId`. */
  setPandit?: true;
  clearPandit?: true;
  /** Quote expiry no longer applies once the booking leaves payment_pending. */
  clearQuoteExpiry?: true;
}

export const EFFECTS: Readonly<Partial<Record<BookingEvent, TransitionEffects>>> = {
  payment_captured: { stampConfirmedAt: true, clearQuoteExpiry: true },
  payment_failed: { clearQuoteExpiry: true },
  quote_expired: { clearQuoteExpiry: true },
  slot_lost: { stampCancelledAt: true, clearQuoteExpiry: true },
  cancel: { stampCancelledAt: true, clearQuoteExpiry: true },
  assign_pandit: { setPandit: true },
  unassign_pandit: { clearPandit: true },
  complete: { stampCompletedAt: true },
};

/** Outbox topics an event enqueues in the same transaction (drained by a worker, never lost). */
export const OUTBOX_TOPICS: Readonly<Partial<Record<BookingEvent, readonly string[]>>> = {
  payment_captured: ['booking.confirmed', 'invoice.generate'],
  cancel: ['booking.cancelled'],
  slot_lost: ['booking.cancelled'],
  assign_pandit: ['booking.pandit_assigned'],
  // Phase 6a: a pandit un-assign starts a new dispatch run; the pandit lifecycle events notify the customer and
  // push `booking.status` to the sockets (also for events fired by the geofence or an admin).
  unassign_pandit: ['booking.pandit_unassigned'],
  pandit_depart: ['booking.status-changed'],
  pandit_arrive: ['booking.status-changed'],
  start: ['booking.status-changed'],
  // Phase 9b: the pandit's earning is created from the outbox (the durable path; the reconcile is the net).
  complete: ['booking.status-changed', 'earning.create'],
};

export type TransitionPlan =
  | { ok: true; to: BookingStatus; effects: TransitionEffects }
  | { ok: false; reason: 'unknown_event' | 'illegal_status' | 'illegal_role' };

export function planTransition(
  from: BookingStatus | null,
  event: BookingEvent,
  role: ActorRole,
): TransitionPlan {
  const rule = TRANSITIONS[event] as TransitionRule | undefined;
  if (!rule) return { ok: false, reason: 'unknown_event' };
  if (!rule.from.includes(from)) return { ok: false, reason: 'illegal_status' };
  if (!rule.roles.includes(role)) return { ok: false, reason: 'illegal_role' };
  return { ok: true, to: rule.to, effects: EFFECTS[event] ?? {} };
}

/** Every (from, to) pair the table allows, as `from>to` strings (for tests and diagrams). */
export function edges(): string[] {
  const out = new Set<string>();
  for (const rule of Object.values(TRANSITIONS)) {
    for (const from of rule.from) out.add(`${from ?? 'start'}>${rule.to}`);
  }
  return [...out].sort();
}

export const TERMINAL_STATUSES: readonly BookingStatus[] = ['reviewed', 'refunded', 'failed'];

/** The events `role` may fire while a booking is in `status`. */
export function legalEvents(status: BookingStatus, role: ActorRole): BookingEvent[] {
  return BOOKING_EVENTS.filter((e) => planTransition(status, e, role).ok);
}

/** Statuses from which a cancel is possible at all (before the role check). */
export const isCancellable = (status: BookingStatus): boolean => CANCELLABLE.includes(status);

/** The two events a brand new booking goes through inside one transaction (see the repository). */
export const CREATION_EVENTS = [
  'create',
  'request_payment',
] as const satisfies readonly BookingEvent[];
