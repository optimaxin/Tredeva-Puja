import { quoteTimerAt } from './constants.js';
import { newBooking } from './testing/fixtures.js';
import { InMemoryBookingsRepository } from './testing/in-memory.js';
import { BookingTransitions } from './booking-transitions.service.js';
import { PanditOverlapError } from './repositories/bookings.repository.js';
import type { BookingRecord } from './repositories/records.js';

const SYSTEM = { userId: null, role: 'system' } as const;
const CUSTOMER = { userId: '00000000-0000-4000-8000-0000000000c1', role: 'customer' } as const;
const ADMIN = { userId: '00000000-0000-4000-8000-0000000000a1', role: 'admin' } as const;
const NOW = new Date('2026-12-01T00:00:00Z');

async function setup() {
  const repo = new InMemoryBookingsRepository();
  const transitions = new BookingTransitions(repo, () => NOW);
  const created = await repo.createBooking(
    {
      booking: newBooking(),
      actor: { userId: CUSTOMER.userId, role: 'customer' },
      requestId: 'req-1',
      idempotencyKey: null,
      lockKey: 'day',
    },
    () => Promise.resolve(true),
  );
  if (!created.ok) throw new Error('create failed');
  return { repo, transitions, booking: created.booking };
}

const eventsOf = (repo: InMemoryBookingsRepository, b: BookingRecord) =>
  repo.events.filter((e) => e.bookingId === b.id).map((e) => e.event);

describe('BookingTransitions', () => {
  it('a new booking starts in payment_pending with create + request_payment events and a quote timer', async () => {
    const { repo, booking } = await setup();
    expect(booking.status).toBe('payment_pending');
    expect(eventsOf(repo, booking)).toEqual(['create', 'request_payment']);
    expect(repo.events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      [null, 'created'],
      ['created', 'payment_pending'],
    ]);
    const timers = await repo.listOutbox({ topic: 'booking.expire-quote' });
    expect(timers).toHaveLength(1);
    // The timer fires after the user-facing expiry plus the grace period (a customer may be mid-payment).
    expect(timers[0]?.availableAt).toEqual(quoteTimerAt(booking.quoteExpiresAt!));
    expect(booking.quoteExpiresAt).toEqual(new Date(NOW.getTime() + 15 * 60_000));
  });

  it('moves along the table, stamping timestamps, writing the event and enqueuing side effects', async () => {
    const { repo, transitions, booking } = await setup();
    const r = await transitions.apply(booking.id, 'payment_captured', SYSTEM, {
      idempotencyKey: 'pc-1',
      requestId: 'req-9',
      extra: { paymentId: 'p1' },
    });
    expect(r).toMatchObject({ from: 'payment_pending', replayed: false });
    expect(r.booking).toMatchObject({
      status: 'confirmed',
      confirmedAt: NOW,
      quoteExpiresAt: null,
    });
    const last = repo.events.at(-1)!;
    expect(last).toMatchObject({
      event: 'payment_captured',
      fromStatus: 'payment_pending',
      toStatus: 'confirmed',
      actorRole: 'system',
      actorUserId: null,
      idempotencyKey: 'pc-1',
      requestId: 'req-9',
      meta: { paymentId: 'p1' },
    });
    expect((await repo.listOutbox()).map((o) => o.topic).sort()).toEqual([
      'booking.confirmed',
      'booking.expire-quote',
      'invoice.generate',
    ]);
  });

  it('refuses an illegal status or role with INVALID_TRANSITION and writes nothing', async () => {
    const { repo, transitions, booking } = await setup();
    const before = repo.events.length;
    await expect(transitions.apply(booking.id, 'complete', SYSTEM)).rejects.toMatchObject({
      response: { code: 'INVALID_TRANSITION', details: { reason: 'illegal_status' } },
    });
    await expect(transitions.apply(booking.id, 'payment_captured', CUSTOMER)).rejects.toMatchObject(
      {
        response: { code: 'INVALID_TRANSITION', details: { reason: 'illegal_role' } },
      },
    );
    expect(repo.events.length).toBe(before);
    expect(repo.bookings.get(booking.id)?.status).toBe('payment_pending');
  });

  it('reports an unknown booking', async () => {
    const { transitions } = await setup();
    await expect(
      transitions.apply('00000000-0000-4000-8000-00000000dead', 'cancel', CUSTOMER),
    ).rejects.toThrow(/not found/);
  });

  it('replaying an event with the same idempotency key is a no-op returning the current booking', async () => {
    const { repo, transitions, booking } = await setup();
    await transitions.apply(booking.id, 'cancel', CUSTOMER, { idempotencyKey: 'k1', reason: 'x' });
    const events = repo.events.length;
    const outbox = repo.outbox.length;
    const again = await transitions.apply(booking.id, 'cancel', CUSTOMER, {
      idempotencyKey: 'k1',
      reason: 'x',
    });
    expect(again).toMatchObject({ replayed: true, booking: { status: 'cancelled' } });
    expect(repo.events.length).toBe(events);
    expect(repo.outbox.length).toBe(outbox);
  });

  it('two simultaneous cancels leave exactly one winner and one cancel event', async () => {
    const { repo, transitions, booking } = await setup();
    const results = await Promise.allSettled([
      transitions.apply(booking.id, 'cancel', CUSTOMER, { idempotencyKey: 'a', reason: 'one' }),
      transitions.apply(booking.id, 'cancel', ADMIN, { idempotencyKey: 'b', reason: 'two' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as { response: { code: string } }).response.code).toBe(
      'INVALID_TRANSITION',
    );
    expect(eventsOf(repo, booking).filter((e) => e === 'cancel')).toHaveLength(1);
    expect(repo.bookings.get(booking.id)?.status).toBe('cancelled');
  });

  it('a cancel racing the payment serialises: either pay then cancel, or cancel and the payment is refused', async () => {
    const { repo, transitions, booking } = await setup();
    const results = await Promise.allSettled([
      transitions.apply(booking.id, 'payment_captured', SYSTEM, { idempotencyKey: 'pay' }),
      transitions.apply(booking.id, 'cancel', CUSTOMER, { idempotencyKey: 'cancel' }),
    ]);
    const logged = repo.events.filter((e) => e.bookingId === booking.id).slice(2);
    // Whatever the interleaving, the log is a legal path ending in the stored status.
    expect([['payment_captured', 'cancel'], ['cancel']]).toContainEqual(logged.map((e) => e.event));
    expect(logged.at(-1)?.toStatus).toBe(repo.bookings.get(booking.id)?.status);
    expect(repo.bookings.get(booking.id)?.status).toBe('cancelled');
    const refused = results.filter((r) => r.status === 'rejected');
    expect(refused).toHaveLength(logged.length === 2 ? 0 : 1);
  });

  it('cancel records who cancelled and why; unassign clears the pandit', async () => {
    const { repo, transitions, booking } = await setup();
    await transitions.apply(booking.id, 'payment_captured', SYSTEM);
    await transitions.apply(booking.id, 'assign_pandit', ADMIN, { panditId: 'pandit-1' });
    expect(repo.bookings.get(booking.id)?.panditId).toBe('pandit-1');
    expect(repo.events.at(-1)?.meta).toEqual({ panditId: 'pandit-1' });
    await transitions.apply(booking.id, 'unassign_pandit', ADMIN);
    expect(repo.bookings.get(booking.id)?.panditId).toBeNull();
    expect(repo.events.at(-1)?.meta).toEqual({ panditId: 'pandit-1' });
    await transitions.apply(booking.id, 'cancel', ADMIN, { reason: 'duplicate booking' });
    expect(repo.bookings.get(booking.id)).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'admin',
      cancelReason: 'duplicate booking',
      cancelledAt: NOW,
    });
  });

  it('assign needs a pandit id', async () => {
    const { transitions, booking } = await setup();
    await transitions.apply(booking.id, 'payment_captured', SYSTEM);
    await expect(transitions.apply(booking.id, 'assign_pandit', ADMIN)).rejects.toThrow(/panditId/);
  });

  it('computes side effects from the locked row and rolls everything back when one write fails', async () => {
    const { repo, transitions, booking } = await setup();
    await transitions.apply(booking.id, 'payment_captured', SYSTEM);
    const seen: string[] = [];
    repo.auditFault = new Error('audit down');
    await expect(
      transitions.apply(booking.id, 'cancel', ADMIN, {
        sideEffects: (before) => {
          seen.push(before.status);
          return [{ topic: 'refund.process', payload: { bookingId: before.id } }];
        },
        audit: (b, a) => ({
          action: 'bookings.cancel',
          targetType: 'booking',
          targetId: b.id,
          requestId: null,
          ip: null,
          before: { status: b.status },
          after: { status: a.status },
        }),
      }),
    ).rejects.toThrow('audit down');
    expect(seen).toEqual(['confirmed']);
    expect(repo.bookings.get(booking.id)?.status).toBe('confirmed');
    expect(eventsOf(repo, booking).at(-1)).toBe('payment_captured');
    expect((await repo.listOutbox({ topic: 'refund.process' })).length).toBe(0);
  });

  it('assigning a pandit who is already busy is refused and leaves the booking untouched', async () => {
    const { repo, transitions, booking } = await setup();
    const second = await repo.createBooking(
      {
        booking: newBooking({
          scheduledFor: new Date(booking.scheduledFor.getTime() + 30 * 60_000),
        }),
        actor: { userId: CUSTOMER.userId, role: 'customer' },
        requestId: null,
        idempotencyKey: null,
        lockKey: 'day',
      },
      () => Promise.resolve(true),
    );
    if (!second.ok) throw new Error('second');
    for (const b of [booking, second.booking]) {
      await transitions.apply(b.id, 'payment_captured', SYSTEM);
    }
    await transitions.apply(booking.id, 'assign_pandit', ADMIN, { panditId: 'p1' });
    const events = repo.events.length;
    await expect(
      transitions.apply(second.booking.id, 'assign_pandit', ADMIN, { panditId: 'p1' }),
    ).rejects.toBeInstanceOf(PanditOverlapError);
    expect(repo.events.length).toBe(events);
    expect(repo.bookings.get(second.booking.id)?.status).toBe('confirmed');
    expect(repo.bookings.get(second.booking.id)?.panditId).toBeNull();
  });

  it('a duplicate booking code is reported, not inserted', async () => {
    const { repo, booking } = await setup();
    const dup = await repo.createBooking(
      {
        booking: newBooking({ code: booking.code }),
        actor: { userId: null, role: 'customer' },
        requestId: null,
        idempotencyKey: null,
        lockKey: 'day',
      },
      () => Promise.resolve(true),
    );
    expect(dup).toEqual({ ok: false, reason: 'code_taken' });
    expect(repo.bookings.size).toBe(1);
  });
});
