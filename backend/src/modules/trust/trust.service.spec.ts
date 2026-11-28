import * as Sentry from '@sentry/node';
import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { META } from '../bookings/testing/kit.js';
import { createRealtimeKit, type RealtimeKit } from '../realtime/testing/kit.js';
import { HIGH_SEVERITY_AT } from './trust.service.js';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

let kit: RealtimeKit;
let booking: BookingRecord;
let sender: string;
let seq = 0;

const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;
const NIL = '00000000-0000-4000-8000-000000000000';

/** Stores a chat message (so a flag can point at it) and records the flag, like ChatService does. */
async function flagged(userId = sender, text = 'call 9876543210', categories = ['phone']) {
  const { message } = await kit.chatRepo.insert({
    bookingId: booking.id,
    senderId: userId,
    senderRole: 'customer',
    bodyEnc: kit.crypto.encrypt(PII_FIELDS.chatMessageBody, text),
    maskedBody: 'call ••••',
    flagged: true,
    clientId: `c${++seq}`,
    createdAt: kit.clock(),
  });
  const flag = await kit.trust.recordContactFlag({
    booking,
    userId,
    senderRole: 'customer',
    messageId: message.id,
    categories,
  });
  return { message, flag };
}

beforeEach(async () => {
  kit = createRealtimeKit();
  const a = await kit.assigned();
  booking = (await kit.repo.findById(a.bookingId))!;
  sender = a.customer.id;
  vi.mocked(Sentry.captureException).mockClear();
});

describe('recordContactFlag', () => {
  it('creates a normal flag carrying categories and the sender role, never raw text', async () => {
    const { flag } = await flagged(sender, 'my number is 9876543210', ['phone']);
    expect(flag).toMatchObject({
      kind: 'contact_sharing',
      severity: 'normal',
      status: 'open',
      userId: sender,
      bookingId: booking.id,
    });
    expect(flag.evidence).toEqual({ categories: ['phone'], senderRole: 'customer' });
    expect(JSON.stringify(flag)).not.toContain('9876543210');
  });

  it(`turns high at flag number ${HIGH_SEVERITY_AT}, raises the earlier open flags and notifies once`, async () => {
    expect(HIGH_SEVERITY_AT).toBe(3);
    const f1 = (await flagged()).flag;
    const f2 = (await flagged()).flag;
    expect([f1.severity, f2.severity]).toEqual(['normal', 'normal']);
    expect(kit.notifier.trustHigh).toHaveLength(0);
    const f3 = (await flagged()).flag;
    expect(f3.severity).toBe('high');
    expect((await kit.trustRepo.find(f1.id))?.severity).toBe('high');
    expect(kit.notifier.trustHigh).toEqual([
      { bookingId: booking.id, code: booking.code, flagId: f3.id },
    ]);
    expect((await flagged()).flag.severity).toBe('high');
    expect(kit.notifier.trustHigh).toHaveLength(1);
  });

  it('counts per user and per booking', async () => {
    const other = kit.user();
    await flagged();
    await flagged();
    await flagged(other.id);
    await flagged(other.id);
    expect(kit.trustRepo.flags.every((f) => f.severity === 'normal')).toBe(true);
    expect(kit.notifier.trustHigh).toHaveLength(0);
  });

  it('a retry for the same message returns the existing flag and does not notify again', async () => {
    await flagged();
    await flagged();
    const third = await flagged();
    expect(kit.notifier.trustHigh).toHaveLength(1);
    const again = await kit.trust.recordContactFlag({
      booking,
      userId: sender,
      senderRole: 'customer',
      messageId: third.message.id,
      categories: ['phone'],
    });
    expect(again.id).toBe(third.flag.id);
    expect(kit.trustRepo.flags).toHaveLength(3);
    expect(kit.notifier.trustHigh).toHaveLength(1);
  });

  it('survives a failing admin notification (logged to Sentry)', async () => {
    kit.notifier.failWith = new Error('mail down');
    await flagged();
    await flagged();
    await expect(flagged()).resolves.toMatchObject({ flag: { severity: 'high' } });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });
});

describe('list', () => {
  it('lists newest first with the booking code, filters by status and paginates with a cursor', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      ids.push((await flagged()).flag.id);
      kit.advance(1000);
    }
    await kit.trust.resolve(kit.user(), ids[0]!, { status: 'dismissed' }, META);
    const open = await kit.trust.list({ status: 'open', limit: 20 });
    expect(open.items.map((f) => f.id)).toEqual([ids[3], ids[2], ids[1]]);
    expect(open.items[0]!.bookingCode).toBe(booking.code);

    const p1 = await kit.trust.list({ limit: 3 });
    expect(p1.items).toHaveLength(3);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await kit.trust.list({ limit: 3, cursor: p1.nextCursor! });
    expect(p2.items.map((f) => f.id)).toEqual([ids[0]]);
    expect(p2.nextCursor).toBeNull();
  });
});

describe('detail (decrypted original, audited as a read)', () => {
  it('returns the original text and writes the audit row first', async () => {
    const { flag, message } = await flagged(sender, 'call me on 9876543210');
    const admin = kit.user({ roles: ['admin'] });
    const detail = await kit.trust.detail(admin, flag.id, META);
    expect(detail.message).toMatchObject({
      id: message.id,
      body: 'call me on 9876543210',
      purged: false,
      senderRole: 'customer',
    });
    const audits = kit.identity.store.audit.filter((a) => a.action === 'trust.flag.read_original');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: admin.id,
      targetType: 'trust_flag',
      targetId: flag.id,
      requestId: META.requestId,
    });
    expect(JSON.stringify(audits[0])).not.toContain('9876543210'); // the audit never holds the text
  });

  it('refuses to reveal the text when the audit row cannot be written', async () => {
    const { flag } = await flagged();
    kit.identity.store.auditFault = new Error('audit down');
    await expect(kit.trust.detail(kit.user({ roles: ['admin'] }), flag.id, META)).rejects.toThrow(
      'audit down',
    );
  });

  it('has no body once the message was purged, and 404 FLAG_NOT_FOUND for an unknown id', async () => {
    const { flag } = await flagged();
    await kit.chatRepo.purgeBooking(booking.id, kit.clock());
    const detail = await kit.trust.detail(kit.user({ roles: ['admin'] }), flag.id, META);
    expect(detail.message).toMatchObject({ body: null, purged: true });
    await expect(kit.trust.detail(kit.user({ roles: ['admin'] }), NIL, META)).rejects.toSatisfy(
      (e) => code(e) === 'FLAG_NOT_FOUND',
    );
  });
});

describe('resolve', () => {
  it('marks the flag reviewed with reviewer, time and note, and audits it without the note text', async () => {
    const { flag } = await flagged();
    const admin = kit.user({ roles: ['admin'] });
    kit.advance(5000);
    const out = await kit.trust.resolve(
      admin,
      flag.id,
      { status: 'reviewed', note: 'warned the customer' },
      META,
    );
    expect(out).toMatchObject({
      status: 'reviewed',
      reviewedBy: admin.id,
      reviewNote: 'warned the customer',
    });
    expect(out.reviewedAt).toBe(kit.clock().toISOString());
    expect(kit.trustRepo.audits).toHaveLength(1);
    expect(kit.trustRepo.audits[0]).toMatchObject({
      action: 'trust.flag.resolve',
      targetId: flag.id,
    });
    expect(kit.trustRepo.audits[0]!.after).toMatchObject({ status: 'reviewed', hasNote: true });
    expect(JSON.stringify(kit.trustRepo.audits[0])).not.toContain('warned the customer');
  });

  it('dismisses without a note', async () => {
    const { flag } = await flagged();
    const out = await kit.trust.resolve(
      kit.user({ roles: ['admin'] }),
      flag.id,
      { status: 'dismissed' },
      META,
    );
    expect(out).toMatchObject({ status: 'dismissed', reviewNote: null });
  });

  it('is all or nothing: a failing audit leaves the flag open', async () => {
    const { flag } = await flagged();
    kit.trustRepo.auditFault = new Error('audit down');
    await expect(
      kit.trust.resolve(kit.user({ roles: ['admin'] }), flag.id, { status: 'reviewed' }, META),
    ).rejects.toThrow('audit down');
    expect((await kit.trustRepo.find(flag.id))?.status).toBe('open');
  });

  it('404 FLAG_NOT_FOUND for an unknown flag', async () => {
    await expect(
      kit.trust.resolve(kit.user({ roles: ['admin'] }), NIL, { status: 'reviewed' }, META),
    ).rejects.toSatisfy((e) => code(e) === 'FLAG_NOT_FOUND');
  });
});
