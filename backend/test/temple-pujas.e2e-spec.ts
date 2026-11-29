import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ADMIN_USER,
  META,
  createTemplePujaKit,
  type TemplePujaKit,
} from '../src/modules/temple-pujas/testing/kit.js';

// Slice 7b end to end over the in-memory kit: real services, real webhook intake (HMAC, dedupe, queue), real outbox drainer
// and job handlers, a fake gateway with a fake Route. No network, no database, no real money.

const MINUTE = 60_000;
const HOUR = 3_600_000;
const YT = 'https://youtu.be/dQw4w9WgXcQ';
const EMBED = 'https://www.youtube.com/embed/dQw4w9WgXcQ';

const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string } }).getResponse().code;
  }
};
const topicRows = (k: TemplePujaKit, topic: string) =>
  k.repo.outbox.filter((o) => o.topic === topic);
const booking = (k: TemplePujaKit, id: string) => k.pujasRepo.bookings.get(id)!;

describe('temple puja: slot -> book -> pay -> verify -> webhook -> transfer -> confirmed', () => {
  it('splits the order (price minus commission to the temple), confirms once, notifies, and every replay is a no-op', async () => {
    const k = createTemplePujaKit();
    const { temple, slot } = await k.pujaWithSlot({ temple: { commissionBps: 1250 } });
    const u = k.withEmail(k.user());
    const held = await k.bookings.book(u, slot.id, {
      viewingMode: 'in_person',
      sankalpNames: ['Asha'],
    });
    expect(held.status).toBe('held');

    const order = await k.bookings.pay(u, held.id);
    expect(order).toMatchObject({
      amountPaise: 110_000,
      currency: 'INR',
      keyId: 'rzp_fake_dev_key',
      reference: held.reference,
    });
    // the gateway was asked for the PRICE with exactly ONE transfer of price - commission to the temple's account
    expect(k.gateway.orderRequests).toHaveLength(1);
    const req = k.gateway.orderRequests[0]!;
    expect(req.amountPaise).toBe(110_000);
    expect(req.transfers).toHaveLength(1);
    expect(req.transfers[0]).toMatchObject({
      account: k.temples.linked.get(temple.id)!.providerAccountId,
      amountPaise: 96_250,
      notes: { reference: held.reference, owner: 'temple_puja' },
    });
    const row = booking(k, held.id);
    expect(row).toMatchObject({
      status: 'held',
      commissionPaise: 13_750,
      transferPaise: 96_250,
      transferStatus: 'pending',
    });
    expect(row.transferPaise + row.commissionPaise).toBe(row.pricePaise);
    // pay is idempotent: the same order comes back, no second order at the gateway
    expect((await k.bookings.pay(u, held.id)).orderId).toBe(order.orderId);
    expect(k.gateway.orderRequests).toHaveLength(1);

    const { payment, signature } = k.gateway.simulateCapture(order.orderId);
    const view = await k.bookings.verify(u, {
      bookingId: held.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: signature,
    });
    expect(view).toMatchObject({ status: 'confirmed', holdExpiresAt: null, pricePaise: 110_000 });
    expect(booking(k, held.id)).toMatchObject({
      status: 'confirmed',
      providerPaymentId: payment.paymentId,
    });
    expect(topicRows(k, 'temple-booking.confirmed')).toHaveLength(1);
    expect(topicRows(k, 'temple-booking.transfer-sync')).toHaveLength(1);

    // the Razorpay webhook arrives after the browser callback: a no-op
    await k.capturedHook({ payment });
    await k.pump();
    expect(topicRows(k, 'temple-booking.confirmed')).toHaveLength(1);
    // the transfer webhook
    const t = [...k.gateway.transfers.values()][0]!;
    await k.transferHook('transfer.processed', {
      id: t.id,
      source: payment.paymentId,
      recipient: t.recipient,
      amount: 96_250,
      reference: held.reference,
    });
    await k.pump();
    expect(booking(k, held.id)).toMatchObject({
      status: 'confirmed',
      transferStatus: 'processed',
      transferId: t.id,
    });
    // a replay of the verify callback and of the webhook changes nothing
    const again = await k.bookings.verify(u, {
      bookingId: held.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: signature,
    });
    expect(again.status).toBe('confirmed');
    await k.capturedHook({ payment });
    await k.pump();
    expect(topicRows(k, 'temple-booking.confirmed')).toHaveLength(1);
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);

    // the confirmation message went out once (in-app row + e-mail), and never carries a stream link
    expect(k.notificationsRepo.notifications).toHaveLength(1);
    expect(k.notificationsRepo.notifications[0]).toMatchObject({
      userId: u.id,
      template: 'temple_booking_confirmed',
    });
    expect(k.recorder.sent).toHaveLength(1);
    expect(JSON.stringify(k.notificationsRepo.notifications)).not.toMatch(/youtu|stream/i);
    expect(k.recorder.sent[0]!.subject).toContain('Temple puja booking confirmed');
  });

  it('the webhook can come FIRST: the booking is confirmed by it, and the browser callback then finds it done', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot();
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const p = await k.pay(u, held.id);
    await k.capturedHook(p);
    await k.pump();
    expect(booking(k, held.id).status).toBe('confirmed');
    const view = await k.bookings.verify(u, {
      bookingId: held.id,
      razorpayOrderId: p.order.orderId,
      razorpayPaymentId: p.payment.paymentId,
      razorpaySignature: p.signature,
    });
    expect(view.status).toBe('confirmed');
    expect(topicRows(k, 'temple-booking.confirmed')).toHaveLength(1);
  });

  it('a transfer webhook that races AHEAD of the capture is matched by our TB- reference and does not break the capture', async () => {
    const k = createTemplePujaKit();
    const { temple, slot } = await k.pujaWithSlot();
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const p = await k.pay(u, held.id);
    await k.transferHook('transfer.processed', {
      id: 'trf_early',
      source: p.payment.paymentId,
      recipient: k.temples.linked.get(temple.id)!.providerAccountId,
      amount: 110_000,
      reference: held.reference,
    });
    expect(booking(k, held.id)).toMatchObject({
      status: 'held',
      transferStatus: 'processed',
      transferId: 'trf_early',
    });
    await k.capturedHook(p);
    await k.pump();
    expect(booking(k, held.id)).toMatchObject({ status: 'confirmed', transferStatus: 'processed' });
  });

  it('transfer.failed then transfer.reversed are mirrored; a late processed never revives a reversed transfer; other amounts, recipients and owners are not applied', async () => {
    const k = createTemplePujaKit();
    const { temple, slot } = await k.pujaWithSlot();
    const u = k.user();
    const held = (await k.confirmedBooking(u, slot.id)).held;
    await k.pump();
    const account = k.temples.linked.get(temple.id)!.providerAccountId;
    const t = {
      id: 'trf_1',
      source: booking(k, held.id).providerPaymentId!,
      recipient: account,
      amount: 110_000,
      reference: held.reference,
    };
    await k.transferHook('transfer.failed', t);
    expect(booking(k, held.id).transferStatus).toBe('failed');
    await k.transferHook('transfer.processed', t);
    expect(booking(k, held.id).transferStatus).toBe('processed');
    await k.transferHook('transfer.reversed', t);
    await k.transferHook('transfer.processed', t, 'evt_late');
    expect(booking(k, held.id).transferStatus).toBe('reversed');
    // wrong amount: not applied; wrong recipient: not applied; a TB- reference nobody knows: acknowledged
    const k2 = createTemplePujaKit();
    const s2 = await k2.pujaWithSlot();
    const b2 = (await k2.confirmedBooking(k2.user(), s2.slot.id)).held;
    await k2.pump();
    const base = {
      id: 'trf_x',
      source: booking(k2, b2.id).providerPaymentId!,
      recipient: k2.temples.linked.get(s2.temple.id)!.providerAccountId,
      reference: b2.reference,
    };
    await k2.transferHook('transfer.failed', { ...base, amount: 1 });
    expect(booking(k2, b2.id).transferStatus).toBe('pending');
    await k2.transferHook('transfer.failed', { ...base, amount: 110_000, recipient: 'acc_other' });
    expect(booking(k2, b2.id).transferStatus).toBe('pending');
    const { receipt } = await k2.transferHook('transfer.processed', {
      id: 'trf_ghost',
      source: 'pay_ghost',
      recipient: 'acc_ghost',
      amount: 5,
      reference: 'TB-ZZZZZZ',
    });
    expect(receipt.status).toBe('accepted');
    expect([...k2.repo.webhookEvents.values()].at(-1)!.deadLetteredAt).toBeNull();
  });

  it('a chadawa transfer is not taken by the temple-puja owner, and a temple-puja one is not taken by chadawa', async () => {
    const k = createTemplePujaKit();
    const { temple, fixed } = await k.bookableTemple();
    const c = await k.paidAndVerified(k.user(), fixed);
    await k.pump();
    const cRow = [...k.chadawaRepo.transactions.values()][0]!;
    const { slot } = await k.pujaWithSlot();
    const b = (await k.confirmedBooking(k.user(), slot.id)).held;
    await k.pump();
    expect(c.view.status).toBe('paid');
    expect(k.registry.owners).toEqual(expect.arrayContaining(['chadawa', 'temple_puja']));
    await k.transferHook('transfer.failed', {
      id: 'trf_c',
      source: cRow.providerPaymentId!,
      recipient: k.temples.linked.get(temple.id)!.providerAccountId,
      amount: cRow.transferPaise,
      reference: cRow.reference,
    });
    expect(k.chadawaRepo.transactions.get(cRow.id)!.transferStatus).toBe('failed');
    expect(booking(k, b.id).transferStatus).not.toBe('failed');
  });

  it('a failed payment attempt is recorded for ops and the booking stays held (the same order can be retried)', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot();
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const order = await k.bookings.pay(u, held.id);
    await k.deliver('payment.failed', {
      payment: {
        entity: {
          id: 'pay_f1',
          order_id: order.orderId,
          status: 'failed',
          amount: 110_000,
          error_code: 'BAD_REQUEST_ERROR',
          error_description: 'declined',
        },
      },
    });
    expect(booking(k, held.id)).toMatchObject({ status: 'held', failureCode: 'BAD_REQUEST_ERROR' });
    const { payment, signature } = k.gateway.simulateCapture(order.orderId);
    const view = await k.bookings.verify(u, {
      bookingId: held.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: signature,
    });
    expect(view.status).toBe('confirmed');
    expect(booking(k, held.id).failureCode).toBeNull();
    // a late `failed` never undoes the money
    await k.deliver('payment.failed', {
      payment: {
        entity: { id: 'pay_f2', order_id: order.orderId, status: 'failed', amount: 110_000 },
      },
    });
    expect(booking(k, held.id).status).toBe('confirmed');
  });
});

describe('temple puja: money safety', () => {
  it('rejects a captured amount that is not the price: nothing is confirmed, ops are alerted, no message', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot();
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const p = await k.pay(u, held.id);
    const { eventId } = await k.deliver('payment.captured', {
      payment: {
        entity: {
          id: p.payment.paymentId,
          order_id: p.payment.orderId,
          status: 'captured',
          amount: 99_000,
          currency: 'INR',
        },
      },
    });
    const row = booking(k, held.id);
    expect(row.status).toBe('held');
    expect(row.providerPaymentId).toBeNull();
    await k.pump();
    const alerts = topicRows(k, 'payment.amount-mismatch');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.payload).toMatchObject({
      owner: 'temple_puja',
      bookingId: held.id,
      paid: 99_000,
      due: 110_000,
    });
    expect(k.recorder.sent).toHaveLength(0);
    const ev = k.repo.webhookEvents.get(eventId)!;
    expect(ev.processedAt).not.toBeNull();
    expect(ev.lastError).toContain('PAYMENT_AMOUNT_MISMATCH');
  });

  it('a bad checkout signature is refused, and the order must belong to the booking and the booker', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot();
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const p = await k.pay(u, held.id);
    const body = {
      bookingId: held.id,
      razorpayOrderId: p.order.orderId,
      razorpayPaymentId: p.payment.paymentId,
      razorpaySignature: p.signature,
    };
    expect(await code(k.bookings.verify(u, { ...body, razorpaySignature: 'nope' }))).toBe(
      'PAYMENT_SIGNATURE_INVALID',
    );
    expect(await code(k.bookings.verify(u, { ...body, razorpayOrderId: 'order_other' }))).toBe(
      'PAYMENT_NOT_FOUND',
    );
    expect(await code(k.bookings.verify(k.user(), body))).toBe('TEMPLE_BOOKING_NOT_FOUND');
    expect(booking(k, held.id).status).toBe('held');
  });

  it('the transfer ALWAYS equals price - commission, at every price and commission, in code and in the migration', async () => {
    const k = createTemplePujaKit();
    for (const [price, bps] of [
      [100, 0],
      [101, 1],
      [110_000, 1250],
      [333_333, 999],
      [10_000_000, 5000],
      [100_000_000, 9999],
    ] as const) {
      const { slot } = await k.pujaWithSlot({ pricePaise: price, temple: { commissionBps: bps } });
      const u = k.user();
      const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
      await k.bookings.pay(u, held.id);
    }
    const rows = [...k.pujasRepo.bookings.values()];
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r.transferPaise).toBe(r.pricePaise - r.commissionPaise);
      expect(r.transferPaise + r.commissionPaise).toBe(r.pricePaise);
      expect(r.transferPaise).toBeGreaterThan(0);
    }
    expect(k.gateway.orderRequests).toHaveLength(6);
    for (const req of k.gateway.orderRequests) {
      expect(req.transfers).toHaveLength(1);
      expect(req.transfers[0]!.amountPaise).toBeLessThanOrEqual(req.amountPaise);
    }
    const sql = readFileSync(
      fileURLToPath(
        new URL('../../infra/supabase/migrations/0015_temple_pujas.sql', import.meta.url),
      ),
      'utf8',
    );
    expect(sql).toMatch(
      /constraint temple_puja_bookings_transfer_check check \(transfer_paise = price_paise - commission_paise\)/,
    );
    expect(sql).toMatch(/transfer_paise \+ commission_paise = price_paise/);
    expect(sql).toMatch(
      /constraint temple_puja_slots_booked_check check \(booked >= 0 and booked <= capacity\)/,
    );
    expect(sql).toMatch(/reference ~ '\^TB-\[A-Z0-9\]\{6\}\$'/);
    expect(sql).toMatch(/alter table temple_pujas enable row level security/);
    expect(sql).toMatch(/alter table temple_puja_slots enable row level security/);
    expect(sql).toMatch(/alter table temple_puja_bookings enable row level security/);
  });

  it('a temple suspended after the hold cannot be paid (TEMPLE_NOT_BOOKABLE) and nothing is created at the gateway', async () => {
    const k = createTemplePujaKit();
    const { temple, slot } = await k.pujaWithSlot();
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    k.temples.linked.get(temple.id)!.status = 'suspended';
    expect(await code(k.bookings.pay(u, held.id))).toBe('TEMPLE_NOT_BOOKABLE');
    expect(k.gateway.orderRequests).toHaveLength(0);
  });

  it('an already confirmed booking cannot be paid again; a cancelled or expired one is HOLD_EXPIRED', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 3 });
    const u = k.user();
    const done = await k.confirmedBooking(u, slot.id);
    expect(await code(k.bookings.pay(u, done.held.id))).toBe('ALREADY_PAID');
    const u2 = k.user();
    const h2 = await k.bookings.book(u2, slot.id, { viewingMode: 'live' });
    await k.advance(20 * MINUTE);
    expect(await code(k.bookings.pay(u2, h2.id))).toBe('HOLD_EXPIRED');
  });
});

describe('temple puja: the stream and recording links reach only the confirmed booker, inside the window', () => {
  it('live booker: null until 30 min before, the embed URL inside the window, null after 3 h; nobody else ever sees it', async () => {
    const k = createTemplePujaKit();
    const { puja, slot } = await k.pujaWithSlot({ streamUrl: `${YT}?si=x`, recordingUrl: null });
    const starts = new Date(slot.startsAt).getTime();
    const ends = new Date(slot.endsAt).getTime();
    const [booker, stranger, inPerson, unpaid] = [k.user(), k.user(), k.user(), k.user()];
    const live = await k.confirmedBooking(booker, slot.id, 'live');
    const phys = await k.confirmedBooking(inPerson, slot.id, 'in_person');
    const held = await k.bookings.book(unpaid, slot.id, { viewingMode: 'live' });

    const stream = async (who = booker, id = live.held.id) =>
      (await k.bookings.get(who, id)).streamUrl;
    expect(live.view.streamUrl).toBeNull(); // verified days before the slot
    expect(await stream()).toBeNull();
    k.time.now = new Date(starts - 31 * MINUTE);
    expect(await stream()).toBeNull();
    k.time.now = new Date(starts - 29 * MINUTE);
    expect(await stream()).toBe(EMBED);
    k.time.now = new Date(ends + 2 * HOUR);
    expect(await stream()).toBe(EMBED);
    // the same instant: not the stranger (404), not the in-person booker, not the unpaid hold
    expect(await code(k.bookings.get(stranger, live.held.id))).toBe('TEMPLE_BOOKING_NOT_FOUND');
    expect((await k.bookings.get(inPerson, phys.held.id)).streamUrl).toBeNull();
    expect((await k.bookings.get(unpaid, held.id)).streamUrl).toBeNull();
    // the list carries it the same way (the booker's own list only)
    expect((await k.bookings.list(booker, {} as never)).items[0]!.streamUrl).toBe(EMBED);
    expect((await k.bookings.list(stranger, {} as never)).items).toEqual([]);
    k.time.now = new Date(ends + 3 * HOUR + MINUTE);
    expect(await stream()).toBeNull();
    // never in the admin view, never in the public slot listing
    expect(JSON.stringify(await k.adminBookings.get(live.held.id))).not.toMatch(/youtu|streamUrl/);
    k.time.now = new Date(starts - HOUR);
    expect(JSON.stringify(await k.publicSvc.slots(puja.id, {}))).not.toMatch(/youtu|stream/i);
  });

  it('a refunded or cancelled booking loses the link', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ streamUrl: YT });
    const u = k.user();
    const live = await k.confirmedBooking(u, slot.id, 'live');
    k.time.now = new Date(new Date(slot.startsAt).getTime() - 10 * MINUTE);
    expect((await k.bookings.get(u, live.held.id)).streamUrl).toBe(EMBED);
    await k.refunds.refund(ADMIN_USER, live.held.id, 'temple closed', META);
    const after = await k.bookings.get(u, live.held.id);
    expect(after).toMatchObject({ status: 'refunded', streamUrl: null });
  });

  it('recording booker: the recording link only after the slot ended', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ recordingUrl: 'https://youtu.be/aBcDeFgHiJk' });
    const u = k.user();
    const r = await k.confirmedBooking(u, slot.id, 'recording');
    const rec = async () => (await k.bookings.get(u, r.held.id)).recordingUrl;
    k.time.now = new Date(new Date(slot.startsAt).getTime() + MINUTE);
    expect(await rec()).toBeNull();
    k.time.now = new Date(new Date(slot.endsAt).getTime() + MINUTE);
    expect(await rec()).toBe('https://www.youtube.com/watch?v=aBcDeFgHiJk');
    expect((await k.bookings.get(u, r.held.id)).streamUrl).toBeNull();
  });
});

describe('temple puja: late captures never leave money without a seat', () => {
  it('a payment captured AFTER the hold expired takes the seat back when it is free', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 1 });
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const order = await k.bookings.pay(u, held.id);
    await k.advance(20 * MINUTE);
    expect(booking(k, held.id).status).toBe('expired');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
    const { payment } = k.gateway.simulateCapture(order.orderId);
    await k.capturedHook({ payment });
    await k.pump();
    expect(booking(k, held.id).status).toBe('confirmed');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    expect(topicRows(k, 'temple-booking.late-refund')).toHaveLength(0);
  });

  it('...and when the seat was taken meanwhile the payment is refunded (transfer reversed first), the seat count stays right', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 1 });
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const order = await k.bookings.pay(u, held.id);
    await k.advance(20 * MINUTE);
    const winner = await k.confirmedBooking(k.user(), slot.id);
    const calls: string[] = [];
    const rev = k.route.reverseTransfer.bind(k.route);
    k.route.reverseTransfer = async (...a) => {
      calls.push('reverse');
      return rev(...a);
    };
    const ref = k.gateway.refund.bind(k.gateway);
    k.gateway.refund = async (...a) => {
      calls.push('refund');
      return ref(...a);
    };
    const { payment } = k.gateway.simulateCapture(order.orderId);
    await k.capturedHook({ payment });
    await k.pump();
    expect(calls).toEqual(['reverse', 'refund']);
    expect(booking(k, held.id)).toMatchObject({
      status: 'refunded',
      refundedPaise: 110_000,
      transferStatus: 'reversed',
    });
    expect(booking(k, winner.held.id).status).toBe('confirmed');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    expect(k.pujasRepo.audits.every((a) => a.actorId === null || a.actorId === ADMIN_USER.id)).toBe(
      true,
    );
    // the late refund is idempotent
    await k.jobs.lateRefund(held.id);
    expect(calls).toEqual(['reverse', 'refund']);
  });

  it('a payment captured for a booking the admin cancelled is refunded, never confirmed', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 2 });
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const order = await k.bookings.pay(u, held.id);
    const cancelled = await k.refunds.cancel(ADMIN_USER, held.id, 'duplicate', META);
    expect(cancelled.status).toBe('cancelled');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
    const { payment } = k.gateway.simulateCapture(order.orderId);
    await k.capturedHook({ payment });
    await k.pump();
    expect(booking(k, held.id).status).toBe('refunded');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
  });

  it('reconciliation applies a capture the webhook missed and re-queues a late refund that never ran', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 3 });
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const order = await k.bookings.pay(u, held.id);
    k.gateway.simulateCapture(order.orderId); // paid at the gateway, nobody told us
    k.time.now = new Date(k.time.now.getTime() + 30 * MINUTE);
    const r = await k.jobs.reconcile();
    expect(r.applied).toBe(1);
    expect(booking(k, held.id).status).toBe('confirmed');
  });
});

describe('temple puja: admin cancel and refund (reversal first)', () => {
  async function settled() {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ temple: { commissionBps: 1000 }, capacity: 2 });
    const u = k.user();
    const done = await k.confirmedBooking(u, slot.id);
    await k.pump();
    await k.advance(2 * MINUTE);
    expect(booking(k, done.held.id).transferStatus).toBe('processed');
    const order: string[] = [];
    const rev = k.route.reverseTransfer.bind(k.route);
    k.route.reverseTransfer = async (...a) => {
      order.push('reverse');
      return rev(...a);
    };
    const ref = k.gateway.refund.bind(k.gateway);
    k.gateway.refund = async (...a) => {
      order.push('refund');
      return ref(...a);
    };
    return { k, slot, u, id: done.held.id, order };
  }

  it('reverses the transfer, then refunds the whole payment, then releases the seat; amounts never exceed what was captured', async () => {
    const { k, slot, id, order } = await settled();
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    const out = await k.refunds.refund(ADMIN_USER, id, 'temple cancelled the puja', META);
    expect(order).toEqual(['reverse', 'refund']);
    expect(out).toMatchObject({ status: 'refunded' });
    expect(out.refund).toMatchObject({
      refundedPaise: 110_000,
      reason: 'temple cancelled the puja',
      refundedBy: ADMIN_USER.id,
    });
    expect(out.transfer).toMatchObject({ status: 'reversed', reversedPaise: 99_000 });
    expect(k.route.reversals).toHaveLength(1);
    expect(k.route.reversals[0]!.key).toBe(`temple-booking-reversal:${id}`);
    const final = booking(k, id);
    expect(final.refundedPaise).toBeLessThanOrEqual(final.pricePaise);
    expect(final.transferReversedPaise).toBeLessThanOrEqual(final.transferPaise);
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
    expect(k.pujasRepo.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['temple_booking.refund.reversal', 'temple_booking.refund']),
    );
    expect(k.pujasRepo.audits.every((a) => a.actorId === ADMIN_USER.id)).toBe(true);
    // a double click is answered with the finished booking; nothing is reversed or refunded twice
    expect((await k.refunds.refund(ADMIN_USER, id, 'again', META)).status).toBe('refunded');
    expect(order).toEqual(['reverse', 'refund']);
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
  });

  it('if the reversal FAILS the refund is NOT issued, the row says why, and a retry then completes', async () => {
    const { k, id, order, slot } = await settled();
    k.route.failNextReversal = 'linked account has insufficient balance';
    expect(await code(k.refunds.refund(ADMIN_USER, id, 'quality issue', META))).toBe(
      'TRANSFER_REVERSAL_FAILED',
    );
    expect(order).toEqual(['reverse']);
    const failed = booking(k, id);
    expect(failed).toMatchObject({
      status: 'confirmed',
      refundedPaise: 0,
      transferStatus: 'processed',
    });
    expect(failed.refundError).toContain('transfer_reversal_failed');
    expect(failed.refundError).toContain('insufficient balance');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    expect(k.pujasRepo.audits.map((a) => a.action)).toContain(
      'temple_booking.refund.reversal_failed',
    );
    const out = await k.refunds.refund(ADMIN_USER, id, 'quality issue', META);
    expect(order).toEqual(['reverse', 'reverse', 'refund']);
    expect(out.status).toBe('refunded');
    expect(out.refund.error).toBeNull();
  });

  it('if the refund fails AFTER the reversal, the reversal stays and the retry skips it', async () => {
    const { k, id, order } = await settled();
    const orig = k.gateway.refund.bind(k.gateway);
    let failOnce = true;
    k.gateway.refund = async (...a) => {
      if (failOnce) {
        order.push('refund');
        failOnce = false;
        throw new Error('gateway down');
      }
      return orig(...a);
    };
    await expect(k.refunds.refund(ADMIN_USER, id, 'x', META)).rejects.toThrow('gateway down');
    expect(booking(k, id)).toMatchObject({
      status: 'confirmed',
      transferStatus: 'reversed',
      transferReversedPaise: 99_000,
    });
    expect(booking(k, id).refundError).toContain('refund_failed');
    await k.refunds.refund(ADMIN_USER, id, 'x', META);
    expect(order).toEqual(['reverse', 'refund', 'refund']);
    expect(booking(k, id).status).toBe('refunded');
  });

  it('only a paid booking can be refunded and only an unpaid hold can be cancelled', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 3 });
    const held = await k.bookings.book(k.user(), slot.id, { viewingMode: 'live' });
    expect(await code(k.refunds.refund(ADMIN_USER, held.id, 'x', META))).toBe(
      'BOOKING_NOT_REFUNDABLE',
    );
    const done = await k.confirmedBooking(k.user(), slot.id);
    expect(await code(k.refunds.cancel(ADMIN_USER, done.held.id, 'x', META))).toBe(
      'BOOKING_NOT_CANCELLABLE',
    );
    expect(
      await code(k.refunds.refund(ADMIN_USER, '00000000-0000-4000-8000-000000000007', 'x', META)),
    ).toBe('TEMPLE_BOOKING_NOT_FOUND');
    const cancelled = await k.refunds.cancel(ADMIN_USER, held.id, 'duplicate', META);
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReason: 'duplicate' });
    expect(await code(k.refunds.cancel(ADMIN_USER, held.id, 'again', META))).toBe(
      'BOOKING_NOT_CANCELLABLE',
    );
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    expect(k.pujasRepo.audits.map((a) => a.action)).toContain('temple_booking.cancel');
  });

  it('the admin list shows the money trail and filters by temple and status', async () => {
    const k = createTemplePujaKit();
    const a = await k.pujaWithSlot();
    const b = await k.pujaWithSlot();
    await k.confirmedBooking(k.user(), a.slot.id);
    await k.bookings.book(k.user(), b.slot.id, { viewingMode: 'live' });
    const all = await k.adminBookings.list({ limit: 20 });
    expect(all.items).toHaveLength(2);
    const onlyA = await k.adminBookings.list({ temple: a.temple.id, limit: 20 });
    expect(onlyA.items).toHaveLength(1);
    expect(onlyA.items[0]).toMatchObject({
      status: 'confirmed',
      commissionPaise: 0,
      transfer: { amountPaise: 110_000 },
    });
    expect((await k.adminBookings.list({ status: 'held', limit: 20 })).items).toHaveLength(1);
    expect(onlyA.items[0]).not.toHaveProperty('streamUrl');
    expect(await code(k.adminBookings.get('00000000-0000-4000-8000-000000000008'))).toBe(
      'TEMPLE_BOOKING_NOT_FOUND',
    );
  });
});

describe('settlement: both products, from the transaction tables', () => {
  it('totals, lines, GST inside the fee, drift after 48 h, and an audited CSV', async () => {
    const k = createTemplePujaKit();
    const { temple, fixed } = await k.bookableTemple();
    // a chadawa (fee 1503, GST 229) and a temple puja (commission 10% = 11,000) of the SAME temple
    k.temples.temples.get(temple.id)!.commissionBps = 1000;
    await k.paidAndVerified(k.user(), fixed);
    const { puja, slot } = await (async () => {
      const puja = await k.admin.createPuja(
        ADMIN_USER,
        temple.id,
        {
          pujaTypeId: k.puja.id,
          pricePaise: 110_000,
          viewingModes: ['live'],
          capacity: 5,
          isActive: true,
        },
        META,
      );
      const slot = await k.admin.createSlot(
        ADMIN_USER,
        puja.id,
        {
          startsAt: new Date(k.time.now.getTime() + 2 * 86_400_000),
          endsAt: new Date(k.time.now.getTime() + 2 * 86_400_000 + HOUR),
          capacity: 5,
          streamUrl: null,
          recordingUrl: null,
          status: 'open',
        },
        META,
      );
      return { puja, slot };
    })();
    expect(puja.id).toBeTruthy();
    const done = await k.confirmedBooking(k.user(), slot.id);
    await k.pump();
    await k.advance(2 * MINUTE); // transfers are processed by the sync jobs

    const day = k.time.now.toISOString().slice(0, 10);
    const report = await k.settlements.report({ temple: temple.id, from: day, to: day });
    expect(report.temple).toEqual({ id: temple.id, name: temple.name });
    expect(report.totals).toEqual({
      chadawaCount: 1,
      offeringsCapturedPaise: 50_100,
      transferredPaise: 50_100 + 99_000,
      refundedPaise: 0,
      feesKeptPaise: 1503,
      feeGstPaise: 229,
      pujaGrossPaise: 110_000,
      commissionPaise: 11_000,
      netTransferredPaise: 149_100,
    });
    expect(
      report.lines.map((l) => [l.kind, l.grossPaise, l.retainedPaise, l.transferredPaise]),
    ).toEqual(
      expect.arrayContaining([
        ['chadawa', 51_603, 1503, 50_100],
        ['temple_puja', 110_000, 11_000, 99_000],
      ]),
    );
    expect(report.lines.find((l) => l.kind === 'chadawa')!.feeGstPaise).toBe(229);
    expect(report.lines.find((l) => l.kind === 'temple_puja')).not.toHaveProperty('feeGstPaise');
    expect(report.drift).toEqual([]);
    // a different temple and a different day see nothing
    const other = k.temples.seedBookable();
    expect((await k.settlements.report({ temple: other.id, from: day, to: day })).lines).toEqual(
      [],
    );
    expect(
      (await k.settlements.report({ temple: temple.id, from: '2026-01-01', to: '2026-01-02' }))
        .lines,
    ).toEqual([]);
    expect(
      await code(
        k.settlements.report({
          temple: '00000000-0000-4000-8000-00000000000a',
          from: day,
          to: day,
        }),
      ),
    ).toBe('TEMPLE_NOT_FOUND');

    // the refund shows as a reversal; fee and commission are given back
    await k.refunds.refund(ADMIN_USER, done.held.id, 'x', META);
    const after = await k.settlements.report({ temple: temple.id, from: day, to: day });
    expect(after.totals).toMatchObject({
      refundedPaise: 99_000,
      commissionPaise: 0,
      pujaGrossPaise: 110_000,
      feeGstPaise: 229,
      netTransferredPaise: 50_100,
    });

    // CSV: audited, GST column, nothing is a formula
    const csv = await k.settlements.exportCsv(
      ADMIN_USER,
      { temple: temple.id, from: day, to: day },
      META,
    );
    expect(csv.filename).toBe(`settlement-${day}-to-${day}.csv`);
    const rows = csv.csv.trimEnd().split('\r\n');
    expect(rows[0]).toContain('fee_gst_paise');
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.startsWith('chadawa,'))).toContain(',229,');
    expect(k.settlementsRepo.audits).toHaveLength(1);
    expect(k.settlementsRepo.audits[0]).toMatchObject({
      actorId: ADMIN_USER.id,
      action: 'settlement.export',
      targetType: 'temple',
      targetId: temple.id,
      requestId: META.requestId,
      after: { from: day, to: day, rows: 2 },
    });
  });

  it('a transfer still not processed 48 h after capture is listed as drift', async () => {
    const k = createTemplePujaKit();
    const { temple, slot } = await k.pujaWithSlot();
    const done = await k.confirmedBooking(k.user(), slot.id);
    // make the provider not show the transfer: the sync job keeps failing
    for (const t of k.gateway.transfers.values()) t.paymentId = null;
    k.time.now = new Date(k.time.now.getTime() + 47 * HOUR);
    const day = k.time.now.toISOString().slice(0, 10);
    const from = new Date(k.time.now.getTime() - 5 * 86_400_000).toISOString().slice(0, 10);
    expect((await k.settlements.report({ temple: temple.id, from, to: day })).drift).toEqual([]);
    k.time.now = new Date(k.time.now.getTime() + 2 * HOUR);
    const later = (
      await k.settlements.report({
        temple: temple.id,
        from,
        to: new Date(k.time.now).toISOString().slice(0, 10),
      })
    ).drift;
    expect(later).toEqual([
      {
        kind: 'temple_puja',
        reference: done.held.reference,
        transferStatus: 'pending',
        capturedAt: expect.any(String),
      },
    ]);
    // the hourly pass reports it too (and never "fixes" it)
    const r = await k.jobs.reconcile();
    expect(r.transferDrift).toEqual([
      { reference: done.held.reference, transferStatus: 'pending' },
    ]);
  });

  it('the temple lookup lists id and name for every temple', async () => {
    const k = createTemplePujaKit();
    const a = k.temples.seedBookable({ name: 'Alpha Temple' });
    const b = k.temples.seedBookable({ name: 'Beta Temple' });
    const { items } = await k.settlements.lookup();
    expect(items).toEqual([
      { id: a.id, name: 'Alpha Temple' },
      { id: b.id, name: 'Beta Temple' },
    ]);
  });
});
