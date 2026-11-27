import { createBookingsKit } from '../testing/kit.js';
import { parseWebhookBody } from './webhook-payload.js';
import { RefundEventRegistry } from './refund-event-handler.js';

const ev = (id: string) => ({
  eventId: id,
  provider: 'razorpay' as const,
  eventType: 'payment.captured',
  payload: {},
});

describe('AdminPaymentsService', () => {
  async function seeded() {
    const k = createBookingsKit();
    for (const id of ['e1', 'e2', 'e3', 'e4', 'e5']) {
      await k.repo.insertWebhookEvent(ev(id));
      k.time.now = new Date(k.time.now.getTime() + 1000);
    }
    await k.repo.markWebhookProcessed('e1');
    await k.repo.markWebhookFailed('e2', 'boom', false);
    await k.repo.markWebhookFailed('e3', 'boom', true);
    return k;
  }

  it('filters by pending / failed / dead', async () => {
    const k = await seeded();
    const ids = async (status?: 'pending' | 'failed' | 'dead') =>
      (await k.adminPayments.list({ status, limit: 50 })).items.map((i) => i.eventId).sort();
    expect(await ids('pending')).toEqual(['e4', 'e5']);
    expect(await ids('failed')).toEqual(['e2']);
    expect(await ids('dead')).toEqual(['e3']);
    expect(await ids()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
  });

  it('pages newest first with an opaque cursor and never returns the stored payload', async () => {
    const k = await seeded();
    const first = await k.adminPayments.list({ limit: 2 });
    expect(first.items.map((i) => i.eventId)).toEqual(['e5', 'e4']);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await k.adminPayments.list({ limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((i) => i.eventId)).toEqual(['e3', 'e2']);
    const last = await k.adminPayments.list({ limit: 2, cursor: second.nextCursor! });
    expect(last).toMatchObject({
      items: [{ eventId: 'e1', status: 'processed' }],
      nextCursor: null,
    });
    expect(JSON.stringify(first)).not.toContain('payload');
    expect(first.items[0]).toMatchObject({ status: 'pending', attempts: 0, lastError: null });
  });

  it('rejects a malformed cursor with INVALID_CURSOR', async () => {
    const k = await seeded();
    await expect(k.adminPayments.list({ limit: 5, cursor: '!!!' })).rejects.toMatchObject({
      response: { code: 'INVALID_CURSOR' },
    });
  });
});

describe('parseWebhookBody', () => {
  it('keeps only whitelisted scalar fields of each entity', () => {
    const raw = Buffer.from(
      JSON.stringify({
        event: 'order.paid',
        created_at: 1700000000,
        payload: {
          payment: {
            entity: {
              id: 'pay_1',
              order_id: 'o1',
              email: 'a@b.c',
              card: { last4: '1' },
              amount: 5,
            },
          },
          order: { entity: { id: 'o1', receipt: 'bk', notes: { x: 1 } } },
        },
      }),
    );
    expect(parseWebhookBody(raw)).toEqual({
      event: 'order.paid',
      createdAt: 1700000000,
      payment: { id: 'pay_1', order_id: 'o1', amount: 5 },
      order: { id: 'o1', receipt: 'bk' },
    });
  });

  it('is null for anything that is not an envelope', () => {
    for (const s of ['', 'x', '[]', '{}', '{"event":""}', '{"event":1}']) {
      expect(parseWebhookBody(Buffer.from(s))).toBeNull();
    }
  });
});

describe('RefundEventRegistry', () => {
  it('is a logged no-op without handlers and calls every handler in order when registered', async () => {
    const event = {
      kind: 'processed',
      eventId: 'e',
      providerRefundId: 'r',
      providerPaymentId: null,
      amountPaise: 1,
      refundId: null,
      changed: true,
    } as const;
    await expect(new RefundEventRegistry().dispatch(event)).resolves.toBeUndefined();
    const calls: string[] = [];
    const reg = new RefundEventRegistry([
      { handle: () => (calls.push('a'), Promise.resolve()) },
      { handle: () => (calls.push('b'), Promise.resolve()) },
    ]);
    await reg.dispatch(event);
    expect(calls).toEqual(['a', 'b']);
  });
});
