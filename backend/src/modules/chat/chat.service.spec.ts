import * as Sentry from '@sentry/node';
import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import { createRealtimeKit, type RealtimeKit } from '../realtime/testing/kit.js';
import { CHAT_RATE } from './chat.service.js';
import { CHAT_CLOSE_JOB, CHAT_PURGE_JOB } from './chat-lifecycle.js';
import { detectContact } from './contact-detector.js';
import type { ChatMessageView } from './dto/schemas.js';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));
vi.mock('./contact-detector.js', async (importOriginal) => {
  const actual = await importOriginal<{ detectContact: typeof detectContact }>();
  return { ...actual, detectContact: vi.fn(actual.detectContact) };
});

const H = 3_600_000;
const PHONE = '9876543210';
let kit: RealtimeKit;

const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;
const send = (
  k: RealtimeKit,
  user: Parameters<RealtimeKit['chat']['send']>[0],
  bookingId: string,
  body: string,
  clientId?: string,
) => k.chat.send(user, bookingId, { body, clientId });

beforeEach(() => {
  kit = createRealtimeKit();
  kit.wire();
  vi.mocked(Sentry.captureException).mockClear();
});

describe('authorization', () => {
  it('lets the customer and the assigned pandit send; both get a clean message unmasked', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    const mine = await send(kit, customer, bookingId, 'Namaste pandit ji', 'c1');
    expect(mine).toMatchObject({
      body: 'Namaste pandit ji',
      mine: true,
      senderRole: 'customer',
      flagged: false,
      masked: false,
    });
    const reply = await send(kit, pandit.user, bookingId, 'Namaste, aa raha hoon', 'p1');
    expect(reply).toMatchObject({ senderRole: 'pandit', mine: true });
  });

  it('answers "not found" to a stranger, another pandit and an admin (admins are not participants)', async () => {
    const { bookingId } = await kit.assigned();
    const other = kit.panditUser().user;
    const stranger = kit.user();
    const admin = { ...kit.user(), roles: ['admin' as const] };
    for (const who of [other, stranger, admin]) {
      await expect(send(kit, who, bookingId, 'hi', 'x')).rejects.toSatisfy(
        (e) => code(e) === 'BOOKING_NOT_FOUND',
      );
      await expect(kit.chat.list(who, bookingId, { limit: 30 })).rejects.toSatisfy(
        (e) => code(e) === 'BOOKING_NOT_FOUND',
      );
    }
    expect(kit.chatRepo.rows).toHaveLength(0);
  });

  it('enforces the route role: the customer on the pandit route (and the reverse) is "job not found"', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    await expect(kit.chat.send(customer, bookingId, { body: 'hi' }, 'pandit')).rejects.toSatisfy(
      (e) => code(e) === 'JOB_NOT_FOUND',
    );
    await expect(
      kit.chat.send(pandit.user, bookingId, { body: 'hi' }, 'customer'),
    ).rejects.toSatisfy((e) => code(e) === 'BOOKING_NOT_FOUND');
    expect((await kit.chat.send(pandit.user, bookingId, { body: 'hi' }, 'pandit')).senderRole).toBe(
      'pandit',
    );
  });

  it('an un-assigned pandit loses access', async () => {
    const { pandit, bookingId } = await kit.assigned();
    await kit.transitions.apply(bookingId, 'unassign_pandit', { userId: null, role: 'system' });
    await expect(send(kit, pandit.user, bookingId, 'hello', 'x')).rejects.toSatisfy(
      (e) => code(e) === 'BOOKING_NOT_FOUND',
    );
  });
});

describe('open / close window (fake clock)', () => {
  it('is closed before a pandit is assigned', async () => {
    const { u, detail } = await kit.booked();
    await expect(send(kit, u, detail.id, 'hello', 'x')).rejects.toSatisfy(
      (e) => code(e) === 'CHAT_CLOSED',
    );
  });

  it('is open while the job is live and for 2 h after completion, then CHAT_CLOSED', async () => {
    const { customer, pandit, bookingId } = await kit.assigned('completed');
    kit.advance(2 * H - 1000);
    await send(kit, customer, bookingId, 'thank you', 'a');
    await send(kit, pandit.user, bookingId, 'welcome', 'b');
    const listed = await kit.chat.list(customer, bookingId, { limit: 30 });
    expect(listed.open).toBe(true);
    expect(listed.closesAt).not.toBeNull();
    kit.advance(1000);
    await expect(send(kit, customer, bookingId, 'one more', 'c')).rejects.toSatisfy(
      (e) => code(e) === 'CHAT_CLOSED',
    );
    const after = await kit.chat.list(customer, bookingId, { limit: 30 });
    expect(after.open).toBe(false);
    expect(after.items).toHaveLength(2); // history stays readable (read-only)
  });

  it('is closed for a cancelled booking', async () => {
    const { customer, bookingId } = await kit.assigned();
    await kit.transitions.apply(
      bookingId,
      'cancel',
      { userId: customer.id, role: 'customer' },
      { reason: 'plans changed' },
    );
    await expect(send(kit, customer, bookingId, 'hello', 'x')).rejects.toSatisfy(
      (e) => code(e) === 'CHAT_CLOSED',
    );
  });
});

describe('rate limit', () => {
  it('allows 20 messages a minute per user, then CHAT_RATE_LIMITED, and recovers in the next window', async () => {
    expect(CHAT_RATE).toEqual({ max: 20, windowMs: 60_000 });
    const { customer, pandit, bookingId } = await kit.assigned();
    for (let i = 0; i < 20; i++) await send(kit, customer, bookingId, `m${i}`, `c${i}`);
    await expect(send(kit, customer, bookingId, 'one too many', 'c20')).rejects.toSatisfy(
      (e) => code(e) === 'CHAT_RATE_LIMITED',
    );
    // the limit is per user: the pandit is unaffected
    await send(kit, pandit.user, bookingId, 'still fine', 'p0');
    kit.advance(60_001);
    await send(kit, customer, bookingId, 'back again', 'c21');
    expect(kit.chatRepo.rows).toHaveLength(22);
  });

  it('does not store or broadcast a rate limited message', async () => {
    const { customer, bookingId } = await kit.assigned();
    for (let i = 0; i < 20; i++) await send(kit, customer, bookingId, `m${i}`, `c${i}`);
    const before = kit.gateway.emits.length;
    await send(kit, customer, bookingId, 'x', 'late').catch(() => undefined);
    expect(kit.gateway.emits.length).toBe(before);
    expect(kit.chatRepo.rows).toHaveLength(20);
  });
});

describe('persistence, fan-out and dedupe', () => {
  it('stores an encrypted body (no plaintext at rest) and fans out to both user rooms', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    const msg = await send(kit, customer, bookingId, 'Please bring the samagri', 'c1');
    const row = kit.chatRepo.rows[0]!;
    expect(row.bodyEnc).not.toBeNull();
    expect(row.bodyEnc).not.toContain('samagri');
    expect(row.maskedBody).toBeNull();
    expect(kit.crypto.decrypt(PII_FIELDS.chatMessageBody, row.bodyEnc!)).toBe(
      'Please bring the samagri',
    );
    const emits = kit.gateway.of('chat.message');
    expect(emits.map((e) => e.rooms[0]).sort()).toEqual(
      [`user:${customer.id}`, `user:${pandit.user.id}`].sort(),
    );
    expect(emits.every((e) => (e.payload as ChatMessageView).id === msg.id)).toBe(true);
  });

  it('dedupes a retry by clientId: same message back, one row, one fan-out', async () => {
    const { customer, bookingId } = await kit.assigned();
    const first = await send(kit, customer, bookingId, 'hello', 'same');
    const emitted = kit.gateway.emits.length;
    const again = await send(kit, customer, bookingId, 'hello', 'same');
    expect(again.id).toBe(first.id);
    expect(kit.chatRepo.rows).toHaveLength(1);
    expect(kit.gateway.emits.length).toBe(emitted);
    expect(kit.notifier.chat).toHaveLength(1);
    // a retry of a flagged message must not create a second trust flag
    await send(kit, customer, bookingId, `call ${PHONE}`, 'flagged-1');
    await send(kit, customer, bookingId, `call ${PHONE}`, 'flagged-1');
    expect(kit.trustRepo.flags).toHaveLength(1);
  });

  it('lists the newest page oldest first, with a cursor for older messages', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    for (let i = 0; i < 5; i++) {
      await send(kit, i % 2 ? pandit.user : customer, bookingId, `msg ${i}`, `id${i}`);
      kit.advance(1000);
    }
    const page1 = await kit.chat.list(customer, bookingId, { limit: 2 });
    expect(page1.items.map((m) => m.body)).toEqual(['msg 3', 'msg 4']);
    expect(page1.items.map((m) => m.mine)).toEqual([false, true]);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await kit.chat.list(customer, bookingId, { limit: 2, cursor: page1.nextCursor! });
    expect(page2.items.map((m) => m.body)).toEqual(['msg 1', 'msg 2']);
  });
});

describe('offline recipient notification', () => {
  it('nudges an offline recipient once per 10 minutes and never an online one', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, 'one', 'a');
    await send(kit, customer, bookingId, 'two', 'b');
    expect(kit.notifier.chat).toHaveLength(1);
    expect(kit.notifier.chat[0]).toMatchObject({
      userId: pandit.user.id,
      data: { bookingId, fromRole: 'customer' },
    });
    kit.advance(10 * 60_000 + 1);
    await send(kit, customer, bookingId, 'three', 'c');
    expect(kit.notifier.chat).toHaveLength(2);
    kit.gateway.online.add(customer.id);
    await send(kit, pandit.user, bookingId, 'reply', 'd');
    expect(kit.notifier.chat).toHaveLength(2);
  });

  it('never puts the message body into the notification data', async () => {
    const { customer, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, 'secret body text', 'a');
    expect(JSON.stringify(kit.notifier.chat)).not.toContain('secret');
  });

  it('a failing notifier does not fail the send', async () => {
    const { customer, bookingId } = await kit.assigned();
    kit.notifier.failWith = new Error('push down');
    expect((await send(kit, customer, bookingId, 'hello', 'a')).body).toBe('hello');
  });
});

describe('door code shared in chat', () => {
  it('is flagged, hidden from the pandit, and the customer is told why', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    const sent = await send(kit, customer, bookingId, 'otp is 4990', 'otp1');
    expect(sent).toMatchObject({ body: 'otp is 4990', flagged: true, mine: true });
    expect(sent.notice?.message).toContain('door code');
    const row = kit.chatRepo.rows[0]!;
    expect(row.flagged).toBe(true);
    expect(row.maskedBody).toBe('••••');
    expect(row.maskedBody).not.toContain('4990');
    const toRecipient = kit.gateway
      .of('chat.message')
      .find((e) => e.rooms[0] === `user:${pandit.user.id}`)!.payload as ChatMessageView;
    expect(toRecipient.body).toBe('••••');
    expect(toRecipient.masked).toBe(true);
  });
});

describe('the booking door code typed on its own', () => {
  it('is flagged and hidden from the pandit even with no "otp" next to it', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    const otpEnc = kit.crypto.encrypt(PII_FIELDS.bookingDoorOtp, '4990');
    Object.assign(kit.chat, { dispatch: { findOtp: () => Promise.resolve({ otpEnc }) } });
    const sent = await send(kit, customer, bookingId, '4990', 'bare1');
    expect(sent).toMatchObject({ body: '4990', flagged: true, mine: true });
    expect(sent.notice?.message).toContain('door code');
    const toRecipient = kit.gateway
      .of('chat.message')
      .find((e) => e.rooms[0] === `user:${pandit.user.id}`)!.payload as ChatMessageView;
    expect(toRecipient.body).toBe('••••');
  });

  it('still delivers when the door code cannot be looked up', async () => {
    const { customer, bookingId } = await kit.assigned();
    Object.assign(kit.chat, {
      dispatch: {
        findOtp: () => Promise.reject(new Error('db down')),
      },
    });
    const sent = await send(kit, customer, bookingId, '4990', 'bare2');
    expect(sent).toMatchObject({ body: '4990', flagged: false });
  });
});

describe('contact sharing: masking per recipient', () => {
  it('shows the sender the original (with a notice) and the recipient the masked text; keeps the original encrypted', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    const body = `call me on ${PHONE} please`;
    const sent = await send(kit, customer, bookingId, body, 'f1');
    expect(sent).toMatchObject({ body, flagged: true, masked: false, mine: true });
    expect(sent.notice?.code).toBe('CONTACT_SHARING_NOT_ALLOWED');

    const row = kit.chatRepo.rows[0]!;
    expect(row.flagged).toBe(true);
    expect(row.maskedBody).toContain('••••');
    expect(row.maskedBody).not.toContain(PHONE);
    expect(kit.crypto.decrypt(PII_FIELDS.chatMessageBody, row.bodyEnc!)).toBe(body);

    const toSender = kit.gateway
      .of('chat.message')
      .find((e) => e.rooms[0] === `user:${customer.id}`)!.payload as ChatMessageView;
    const toRecipient = kit.gateway
      .of('chat.message')
      .find((e) => e.rooms[0] === `user:${pandit.user.id}`)!.payload as ChatMessageView;
    expect(toSender.body).toBe(body);
    expect(toSender.notice).toBeDefined();
    expect(toRecipient).toMatchObject({ flagged: true, masked: true, mine: false });
    expect(toRecipient.body).toContain('••••');
    expect(JSON.stringify(toRecipient)).not.toContain(PHONE);
    expect(toRecipient.notice).toBeUndefined();

    // history reads follow the same rule
    const asRecipient = await kit.chat.list(pandit.user, bookingId, { limit: 30 }, 'pandit');
    expect(asRecipient.items[0]).toMatchObject({ masked: true, mine: false });
    expect(asRecipient.items[0]!.body).not.toContain(PHONE);
    const asSender = await kit.chat.list(customer, bookingId, { limit: 30 }, 'customer');
    expect(asSender.items[0]).toMatchObject({ body, masked: false, mine: true });
  });

  it('delivers a clean message identically to both parties', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, 'Rs 1500 for 2 hours', 'a');
    const bodies = kit.gateway.of('chat.message').map((e) => (e.payload as ChatMessageView).body);
    expect(bodies).toEqual(['Rs 1500 for 2 hours', 'Rs 1500 for 2 hours']);
    expect(kit.trustRepo.flags).toHaveLength(0);
    expect(pandit.user.id).toBeTruthy();
  });
});

describe('trust flags from chat', () => {
  it('creates a flag with matched categories only (no raw text) for the sender', async () => {
    const { customer, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, `whatsapp me on ${PHONE}`, 'f1');
    expect(kit.trustRepo.flags).toHaveLength(1);
    const flag = kit.trustRepo.flags[0]!;
    expect(flag).toMatchObject({
      bookingId,
      userId: customer.id,
      kind: 'contact_sharing',
      severity: 'normal',
      status: 'open',
    });
    expect(flag.messageId).toBe(kit.chatRepo.rows[0]!.id);
    expect((flag.evidence as { categories: string[] }).categories).toEqual(
      expect.arrayContaining(['phone']),
    );
    expect(JSON.stringify(flag.evidence)).not.toContain(PHONE);
    expect(JSON.stringify(flag.evidence)).not.toContain('whatsapp me');
  });

  it('escalates to high at the third flag by one user in a booking, once, with an admin notification', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, `call ${PHONE}`, 'f1');
    await send(kit, customer, bookingId, 'whatsapp pe aao', 'f2');
    expect(kit.trustRepo.flags.map((f) => f.severity)).toEqual(['normal', 'normal']);
    expect(kit.notifier.trustHigh).toHaveLength(0);

    // the other party's flags are counted separately
    await send(kit, pandit.user, bookingId, 'mera number likh lo', 'p1');
    expect(kit.notifier.trustHigh).toHaveLength(0);

    await send(kit, customer, bookingId, 'number de do', 'f3');
    const mine = kit.trustRepo.flags.filter((f) => f.userId === customer.id);
    expect(mine.map((f) => f.severity)).toEqual(['high', 'high', 'high']); // earlier open flags are raised too
    expect(kit.trustRepo.flags.find((f) => f.userId === pandit.user.id)?.severity).toBe('normal');
    expect(kit.notifier.trustHigh).toHaveLength(1);
    expect(kit.notifier.trustHigh[0]).toMatchObject({ bookingId, flagId: mine[2]!.id });

    await send(kit, customer, bookingId, 'insta pe milo', 'f4');
    expect(kit.trustRepo.flags.filter((f) => f.userId === customer.id).at(-1)?.severity).toBe(
      'high',
    );
    expect(kit.notifier.trustHigh).toHaveLength(1); // not re-notified
  });

  it('a failing admin notification does not fail the third flagged send', async () => {
    const { customer, bookingId } = await kit.assigned();
    kit.notifier.failWith = new Error('mail down');
    for (const [i, b] of ['call 9876543210', 'whatsapp', 'number de do'].entries()) {
      await expect(send(kit, customer, bookingId, b, `f${i}`)).resolves.toMatchObject({
        flagged: true,
      });
    }
    expect(kit.trustRepo.flags.at(-1)?.severity).toBe('high');
  });

  it('a failing trust repository never blocks delivery, and is reported', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    vi.spyOn(kit.trustRepo, 'createFlag').mockRejectedValue(new Error('db down'));
    const sent = await send(kit, customer, bookingId, `call ${PHONE}`, 'f1');
    expect(sent.flagged).toBe(true);
    expect(
      kit.gateway.of('chat.message').some((e) => e.rooms[0] === `user:${pandit.user.id}`),
    ).toBe(true);
    expect(Sentry.captureException).toHaveBeenCalled();
  });
});

describe('detector failure is fail-open and fail-loud', () => {
  it('delivers the message unflagged when the detector throws, and reports to Sentry', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    vi.mocked(detectContact).mockImplementationOnce(() => {
      throw new Error('regex exploded');
    });
    const sent = await send(kit, customer, bookingId, `call ${PHONE}`, 'f1');
    expect(sent).toMatchObject({ flagged: false, body: `call ${PHONE}` });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(kit.trustRepo.flags).toHaveLength(0);
    const toRecipient = kit.gateway
      .of('chat.message')
      .find((e) => e.rooms[0] === `user:${pandit.user.id}`);
    expect(toRecipient).toBeDefined(); // delivered
  });
});

describe('lifecycle: close and purge timing (fake clock)', () => {
  it('closeIfDue announces chat.closed only once the 2 h window is over', async () => {
    const { bookingId } = await kit.assigned('completed');
    expect(await kit.chat.closeIfDue(bookingId)).toBe(false);
    kit.advance(2 * H - 1);
    expect(await kit.chat.closeIfDue(bookingId)).toBe(false);
    expect(kit.gateway.of('chat.closed')).toHaveLength(0);
    kit.advance(1);
    expect(await kit.chat.closeIfDue(bookingId)).toBe(true);
    const closed = kit.gateway.of('chat.closed');
    expect(closed).toHaveLength(1);
    expect(closed[0]!.payload).toEqual({ bookingId });
    expect(closed[0]!.rooms).toContain(`booking:${bookingId}`);
  });

  it('closeIfDue is false for an unknown booking and for a live one', async () => {
    const { bookingId } = await kit.assigned();
    expect(await kit.chat.closeIfDue(bookingId)).toBe(false);
    expect(await kit.chat.closeIfDue('00000000-0000-4000-8000-000000000000')).toBe(false);
  });

  it('purges bodies exactly 24 h after completion; rows stay, bodies and masked text are gone', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, `call ${PHONE}`, 'f1');
    await send(kit, pandit.user, bookingId, 'ok ji', 'p1');
    expect(await kit.chat.purgeIfDue(bookingId)).toBe(0); // live job: never
    await kit.transitions.apply(bookingId, 'pandit_depart', {
      userId: pandit.user.id,
      role: 'pandit',
    });
    await kit.transitions.apply(bookingId, 'pandit_arrive', {
      userId: pandit.user.id,
      role: 'pandit',
    });
    await kit.transitions.apply(bookingId, 'start', { userId: pandit.user.id, role: 'pandit' });
    await kit.transitions.apply(bookingId, 'complete', { userId: pandit.user.id, role: 'pandit' });
    kit.advance(24 * H - 1);
    expect(await kit.chat.purgeIfDue(bookingId)).toBe(0);
    expect(kit.chatRepo.rows.every((r) => r.bodyEnc !== null)).toBe(true);
    kit.advance(1);
    expect(await kit.chat.purgeIfDue(bookingId)).toBe(2);
    expect(kit.chatRepo.rows).toHaveLength(2);
    for (const r of kit.chatRepo.rows) {
      expect(r).toMatchObject({ bodyEnc: null, maskedBody: null });
      expect(r.purgedAt).not.toBeNull();
    }
    expect(kit.chatRepo.rows[0]!.flagged).toBe(true); // audit counts survive
    const listed = await kit.chat.list(customer, bookingId, { limit: 30 });
    expect(listed.items.every((m) => m.purged && m.body === null)).toBe(true);
    expect(await kit.chat.purgeIfDue(bookingId)).toBe(0); // idempotent
  });

  it('sweepPurge catches a booking whose timer was lost', async () => {
    const { customer, bookingId } = await kit.assigned('completed');
    kit.advance(H); // still inside the window, so the message can be sent
    await send(kit, customer, bookingId, 'thanks', 'a');
    expect(await kit.chat.sweepPurge()).toBe(0);
    kit.advance(24 * H);
    expect(await kit.chat.sweepPurge()).toBe(1);
  });

  it('an un-assign purges the bodies but the trust flag survives', async () => {
    const { customer, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, `call ${PHONE}`, 'f1');
    await kit.transitions.apply(bookingId, 'unassign_pandit', { userId: null, role: 'system' });
    await kit.observers.idle();
    expect(kit.chatRepo.rows[0]!.purgedAt).not.toBeNull();
    expect(kit.trustRepo.flags).toHaveLength(1);
  });
});

describe('ChatLifecycle (transition observer)', () => {
  it('schedules chat.close at +2 h and chat.purge at +24 h of completion as delayed, id-deduped jobs', async () => {
    const { bookingId } = await kit.assigned('completed');
    const close = kit.jobs.jobs.find((j) => j.name === CHAT_CLOSE_JOB)!;
    const purge = kit.jobs.jobs.find((j) => j.name === CHAT_PURGE_JOB)!;
    expect(close.opts).toEqual({ jobId: `chat-close:${bookingId}`, delayMs: 2 * H });
    expect(purge.opts).toEqual({ jobId: `chat-purge:${bookingId}`, delayMs: 24 * H });
    expect(close.data).toEqual({ bookingId });
  });

  it('an un-assign closes the conversation, tells the pandit and purges at once', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    await send(kit, customer, bookingId, 'hello', 'a');
    await kit.transitions.apply(bookingId, 'unassign_pandit', { userId: null, role: 'system' });
    await kit.observers.idle();
    const closed = kit.gateway.of('chat.closed');
    expect(closed).toHaveLength(1);
    expect(closed[0]!.rooms).toContain(`user:${pandit.user.id}`);
    expect(kit.chatRepo.rows[0]!.purgedAt).not.toBeNull();
  });

  it('cancelling a live booking closes the chat and schedules the purge 24 h out', async () => {
    const { customer, bookingId } = await kit.assigned();
    await kit.transitions.apply(
      bookingId,
      'cancel',
      { userId: customer.id, role: 'customer' },
      { reason: 'x' },
    );
    await kit.observers.idle();
    expect(kit.gateway.of('chat.closed')).toHaveLength(1);
    expect(kit.jobs.jobs.find((j) => j.name === CHAT_PURGE_JOB)?.opts.delayMs).toBe(24 * H);
  });

  it('a cancelled booking before assignment schedules nothing', async () => {
    const { u, detail } = await kit.booked();
    await kit.pay(u, detail.id);
    await kit.transitions.apply(
      detail.id,
      'cancel',
      { userId: u.id, role: 'customer' },
      { reason: 'x' },
    );
    await kit.observers.idle();
    expect(kit.jobs.jobs).toHaveLength(0);
  });
});
