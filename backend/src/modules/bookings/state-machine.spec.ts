import { ACTOR_ROLES, BOOKING_STATUSES, type BookingStatus } from '../../db/schema/bookings.js';
import {
  BOOKING_EVENTS,
  TERMINAL_STATUSES,
  TRANSITIONS,
  edges,
  isCancellable,
  legalEvents,
  planTransition,
  type BookingEvent,
} from './state-machine.js';

/**
 * The diagram, written out independently of the table: event -> [from statuses, to, allowed roles].
 * If someone edits TRANSITIONS without updating this (and the contract), the tests fail.
 */
const DIAGRAM: Record<BookingEvent, [(BookingStatus | null)[], BookingStatus, string[]]> = {
  create: [[null], 'created', ['customer', 'admin', 'system']],
  request_payment: [['created'], 'payment_pending', ['customer', 'system']],
  payment_captured: [['payment_pending'], 'confirmed', ['system']],
  payment_failed: [['payment_pending'], 'failed', ['system']],
  quote_expired: [['payment_pending'], 'failed', ['system']],
  slot_lost: [['payment_pending'], 'cancelled', ['system']],
  cancel: [
    ['payment_pending', 'confirmed', 'pandit_assigned', 'pandit_en_route', 'pandit_arrived'],
    'cancelled',
    ['customer', 'admin'],
  ],
  assign_pandit: [['confirmed'], 'pandit_assigned', ['admin', 'system']],
  unassign_pandit: [['pandit_assigned'], 'confirmed', ['admin', 'system']],
  pandit_depart: [['pandit_assigned'], 'pandit_en_route', ['pandit', 'admin', 'system']],
  pandit_arrive: [['pandit_en_route'], 'pandit_arrived', ['pandit', 'admin', 'system']],
  start: [['pandit_arrived'], 'in_progress', ['pandit', 'admin', 'system']],
  complete: [['in_progress'], 'completed', ['pandit', 'admin', 'system']],
  review: [['completed'], 'reviewed', ['customer', 'system']],
  refund_completed: [['cancelled', 'completed'], 'refunded', ['admin', 'system']],
};

describe('booking state machine', () => {
  it('covers every event exactly once and only uses known statuses and roles', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...BOOKING_EVENTS].sort());
    expect(Object.keys(DIAGRAM).sort()).toEqual([...BOOKING_EVENTS].sort());
    for (const rule of Object.values(TRANSITIONS)) {
      expect(BOOKING_STATUSES).toContain(rule.to);
      for (const f of rule.from) if (f !== null) expect(BOOKING_STATUSES).toContain(f);
      for (const r of rule.roles) expect(ACTOR_ROLES).toContain(r);
    }
  });

  describe('every (status x event x role) is legal exactly when the diagram says so', () => {
    const statuses: (BookingStatus | null)[] = [null, ...BOOKING_STATUSES];
    for (const status of statuses) {
      for (const event of BOOKING_EVENTS) {
        for (const role of ACTOR_ROLES) {
          const [froms, to, roles] = DIAGRAM[event];
          const legal = froms.includes(status) && roles.includes(role);
          it(`${status ?? 'start'} + ${event} as ${role} -> ${legal ? to : 'refused'}`, () => {
            const plan = planTransition(status, event, role);
            expect(plan.ok).toBe(legal);
            if (plan.ok) expect(plan.to).toBe(to);
            else {
              expect(plan.reason).toBe(froms.includes(status) ? 'illegal_role' : 'illegal_status');
            }
          });
        }
      }
    }
  });

  it('an unknown event is refused', () => {
    expect(planTransition('created', 'nope' as BookingEvent, 'system')).toEqual({
      ok: false,
      reason: 'unknown_event',
    });
  });

  it('no path reaches a status that is not in the diagram, and every status is reachable', () => {
    const reached = new Set<BookingStatus>();
    const queue: (BookingStatus | null)[] = [null];
    const seen = new Set<string>();
    while (queue.length) {
      const from = queue.shift()!;
      for (const event of BOOKING_EVENTS) {
        for (const role of ACTOR_ROLES) {
          const plan = planTransition(from, event, role);
          if (!plan.ok) continue;
          expect(BOOKING_STATUSES).toContain(plan.to);
          reached.add(plan.to);
          if (!seen.has(plan.to)) {
            seen.add(plan.to);
            queue.push(plan.to);
          }
        }
      }
    }
    expect([...reached].sort()).toEqual([...BOOKING_STATUSES].sort());
  });

  it('terminal statuses have no way out', () => {
    for (const status of TERMINAL_STATUSES) {
      for (const role of ACTOR_ROLES) expect(legalEvents(status, role)).toEqual([]);
    }
  });

  it('the edge list is exactly the documented diagram', () => {
    expect(edges()).toEqual(
      [
        'start>created',
        'created>payment_pending',
        'payment_pending>confirmed',
        'payment_pending>failed',
        'payment_pending>cancelled',
        'confirmed>cancelled',
        'pandit_assigned>cancelled',
        'pandit_en_route>cancelled',
        'pandit_arrived>cancelled',
        'confirmed>pandit_assigned',
        'pandit_assigned>confirmed',
        'pandit_assigned>pandit_en_route',
        'pandit_en_route>pandit_arrived',
        'pandit_arrived>in_progress',
        'in_progress>completed',
        'completed>reviewed',
        'cancelled>refunded',
        'completed>refunded',
      ].sort(),
    );
  });

  it('nobody can cancel once the puja has started, and customers cannot move a booking along', () => {
    for (const s of [
      'in_progress',
      'completed',
      'reviewed',
      'cancelled',
      'refunded',
      'failed',
    ] as const) {
      expect(isCancellable(s)).toBe(false);
      expect(planTransition(s, 'cancel', 'customer').ok).toBe(false);
      expect(planTransition(s, 'cancel', 'admin').ok).toBe(false);
    }
    expect(legalEvents('confirmed', 'customer')).toEqual(['cancel']);
    expect(legalEvents('payment_pending', 'customer')).toEqual(['cancel']);
    expect(planTransition('payment_pending', 'payment_captured', 'customer').ok).toBe(false);
    expect(planTransition('payment_pending', 'payment_captured', 'admin').ok).toBe(false);
  });

  it('carries the timestamp and pandit effects of the events that need them', () => {
    expect(planTransition('payment_pending', 'payment_captured', 'system')).toMatchObject({
      effects: { stampConfirmedAt: true },
    });
    expect(planTransition('confirmed', 'assign_pandit', 'admin')).toMatchObject({
      effects: { setPandit: true },
    });
    expect(planTransition('pandit_assigned', 'unassign_pandit', 'admin')).toMatchObject({
      effects: { clearPandit: true },
    });
    expect(planTransition('confirmed', 'cancel', 'customer')).toMatchObject({
      effects: { stampCancelledAt: true },
    });
    expect(planTransition('in_progress', 'complete', 'pandit')).toMatchObject({
      effects: { stampCompletedAt: true },
    });
  });
});
